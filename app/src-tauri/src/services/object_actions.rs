//! Renombrar, duplicar, vaciar y eliminar desde el explorador. Que se
//! ejecuta lo decide el motor (`khipu_engine::object_actions`).

use khipu_driver_core::{DbConnector, Message, QueryExecutionOptions, QueryExecutionResult};
use khipu_engine::Dialect;
use khipu_engine::object_actions::{
    ActionPlan, ActionProblem, ObjectAction, action_plan, action_queries,
};
use khipu_engine::object_source::ObjectRef;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ActionOutcome {
    /// `warning`: lo que no se pudo volver a poner.
    Applied { warning: Option<Message> },
    /// Lo que se haria ya no es lo que se reviso.
    Changed { plan: Box<ActionPlan> },
    /// `unsure`: el servidor no contesto y pudo llegar a hacerse.
    Failed { message: Message, unsure: bool },
}

/// Lo que haria `action` ahora mismo. No cambia nada.
pub(crate) async fn review(
    connector: &dyn DbConnector,
    dialect: Dialect,
    backslash_escapes: bool,
    object: &ObjectRef,
    action: &ObjectAction,
) -> Result<ActionPlan, Message> {
    let mut facts = Vec::new();
    for (fact, query) in action_queries(dialect, object, action, backslash_escapes) {
        let rows = match connector
            .execute_query(&query.sql, QueryExecutionOptions::rows(10_000))
            .await
        {
            QueryExecutionResult::ResultSet { rows, .. } => Some(rows),
            QueryExecutionResult::Error { message, .. } if !query.optional => return Err(message),
            _ => None,
        };
        facts.push((fact, rows));
    }
    action_plan(dialect, object, action, &facts, backslash_escapes).map_err(|problem| match problem
    {
        ActionProblem::Gone => Message::key("source.gone").with("name", &object.name),
        ActionProblem::Unsupported => Message::key("action.unsupported"),
        ActionProblem::NameTooLong { longest } => {
            Message::key("action.nameTooLong").with("longest", longest.to_string())
        }
    })
}

/// Ejecuta lo revisado (`statements`), o nada.
pub(crate) async fn apply(
    connector: &dyn DbConnector,
    dialect: Dialect,
    backslash_escapes: bool,
    object: &ObjectRef,
    action: &ObjectAction,
    statements: &[String],
) -> Result<ActionOutcome, Message> {
    let plan = review(connector, dialect, backslash_escapes, object, action).await?;
    if plan.statements != statements {
        return Ok(ActionOutcome::Changed {
            plan: Box::new(plan),
        });
    }
    let Err(error) = connector.execute_script(&plan.statements).await else {
        return Ok(ActionOutcome::Applied { warning: None });
    };
    let at = error.statement_index;
    // Ya esta hecho; falto pasar algun permiso. Los demas, cada uno por su
    // cuenta.
    if let Some(at) = at
        && at >= plan.done_after
    {
        for statement in &plan.statements[at + 1..] {
            let _ = connector
                .execute_script(std::slice::from_ref(statement))
                .await;
        }
        return Ok(ActionOutcome::Applied {
            warning: Some(Message::key("source.grantsLost").with("error", error.message)),
        });
    }
    // Solo si la primera paso: lo que se quita es lo que se acaba de crear.
    if at > Some(0) && !plan.undo.is_empty() {
        let _ = connector.execute_script(&plan.undo).await;
    }
    Ok(ActionOutcome::Failed {
        unsure: error.code.is_none() && at.is_some(),
        message: error.explained(dialect.definition().denied_errors),
    })
}
