//! El codigo de una rutina, un trigger o una vista: leerlo, revisar un cambio y
//! aplicarlo sin perder la version anterior. Que se ejecuta lo decide el
//! motor (`khipu_engine::object_source`); aqui se ejecuta y se mira como
//! quedo el objeto.

use khipu_driver_core::{
    DbConnector, Message, QueryExecutionOptions, QueryExecutionResult, ScriptError,
};
use khipu_engine::Dialect;
use khipu_engine::object_source::{
    ObjectKind, ObjectRef, ObjectSource, SourceProblem, is_denied, lost_its_column,
    needs_recreating, position_in_draft, read_source, source_plan, source_queries, unseen,
};
use serde::Serialize;

/// Lo que hay que mostrar antes de aplicar.
#[derive(Debug, Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Review {
    /// `source`: el objeto sobre el que se aplicaria.
    Ready {
        source: Box<ObjectSource>,
        statements: Vec<String>,
    },
    /// El codigo cambio en el servidor desde que se abrio.
    Stale {
        source: Box<ObjectSource>,
    },
    /// El nombre o los parametros no son los del objeto.
    Signature {
        expected: String,
    },
    Invalid {
        message: Message,
    },
}

/// Como quedo el objeto despues de un fallo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Left {
    /// No se llego a tocar.
    Intact,
    /// Se borro y se volvio a crear como estaba.
    Restored,
    /// Ya no existe: el codigo solo queda en la pestaña.
    Lost,
    /// El servidor dejo de responder y no se sabe.
    Unknown,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Outcome {
    /// `source`: como quedo, si se pudo volver a leer. `warning`: lo que no
    /// se pudo volver a poner.
    Applied {
        source: Option<Box<ObjectSource>>,
        warning: Option<Message>,
    },
    /// Cambio entre la revision y la confirmacion: hay que revisarlo otra vez.
    Stale { source: Box<ObjectSource> },
    Failed {
        message: Message,
        position: Option<u64>,
        left: Left,
        /// Es una vista que solo cambia si se recrea.
        recreate: bool,
    },
}

/// El objeto como esta en el servidor ahora mismo. `None`: no esta.
async fn find(
    connector: &dyn DbConnector,
    dialect: Dialect,
    backslash_escapes: bool,
    object: &ObjectRef,
) -> Result<Option<ObjectSource>, Message> {
    // El codigo de una tabla es el del diseñador.
    if object.kind == ObjectKind::Table {
        return Ok(None);
    }
    let mut results = Vec::new();
    for query in source_queries(dialect, object, backslash_escapes) {
        match connector
            .execute_query(&query.sql, QueryExecutionOptions::rows(10_000))
            .await
        {
            QueryExecutionResult::ResultSet { rows, .. } => results.push(Some(rows)),
            QueryExecutionResult::Error { .. } if query.optional => results.push(None),
            QueryExecutionResult::Error { code, .. } if is_denied(code.as_deref()) => {
                let privilege = object.kind.privilege().map(str::to_string);
                return Ok(Some(unseen(object.clone(), privilege)));
            }
            // "No existe", de una rutina, de una vista y de un trigger.
            QueryExecutionResult::Error {
                code: Some(code), ..
            } if matches!(code.as_str(), "1305" | "1146" | "1360") => return Ok(None),
            QueryExecutionResult::Error { message, .. } => return Err(message),
            QueryExecutionResult::Command { .. } => results.push(None),
        }
    }
    Ok(read_source(dialect, object, &results, backslash_escapes))
}

pub(crate) async fn load(
    connector: &dyn DbConnector,
    dialect: Dialect,
    backslash_escapes: bool,
    object: &ObjectRef,
) -> Result<ObjectSource, Message> {
    find(connector, dialect, backslash_escapes, object)
        .await?
        .ok_or_else(|| Message::key("source.gone").with("name", &object.name))
}

fn problem(problem: SourceProblem) -> Review {
    match problem {
        SourceProblem::Signature { expected } => Review::Signature { expected },
        SourceProblem::Incomplete => Review::Invalid {
            message: Message::key("source.incomplete"),
        },
        SourceProblem::DataUseUndeclared => Review::Invalid {
            message: Message::key("source.dataUse"),
        },
    }
}

/// `original`: el objeto como se abrio.
pub(crate) async fn review(
    connector: &dyn DbConnector,
    dialect: Dialect,
    backslash_escapes: bool,
    original: &ObjectSource,
    draft: &str,
    recreate: bool,
) -> Result<Review, Message> {
    let mut now = load(connector, dialect, backslash_escapes, &original.object).await?;
    if now.source != original.source {
        return Ok(Review::Stale {
            source: Box::new(now),
        });
    }
    if recreate {
        now = now.recreating(dialect);
    }
    Ok(match source_plan(dialect, &now, draft) {
        Ok(plan) => Review::Ready {
            source: Box::new(now),
            statements: plan.statements,
        },
        Err(found) => problem(found),
    })
}

/// Aplica `draft`. `reviewed`: el objeto de la revision (`Review::Ready`); lo
/// que se ejecuta es lo que se reviso, o no se ejecuta nada.
pub(crate) async fn apply(
    connector: &dyn DbConnector,
    dialect: Dialect,
    backslash_escapes: bool,
    reviewed: &ObjectSource,
    draft: &str,
) -> Result<Outcome, Message> {
    let mut now = load(connector, dialect, backslash_escapes, &reviewed.object).await?;
    if reviewed.recreated {
        now = now.recreating(dialect);
    }
    if now != *reviewed {
        return Ok(Outcome::Stale {
            source: Box::new(now),
        });
    }
    let mut plan = match source_plan(dialect, &now, draft) {
        Ok(plan) => plan,
        Err(found) => {
            return Err(match problem(found) {
                Review::Invalid { message } => message,
                _ => Message::key("source.incomplete"),
            });
        }
    };
    let (inserted, recreated) = (plan.inserted, &now);
    let failed = |error: ScriptError, left| Outcome::Failed {
        recreate: needs_recreating(recreated, error.code.as_deref()),
        position: error
            .position
            .map(|position| position_in_draft(inserted, draft, position)),
        message: error.explained(dialect.definition().denied_errors),
        left,
    };

    if let Some(rehearsal) = &plan.rehearsal
        && let Err(error) = connector.execute_script(&rehearsal.statements).await
        && error.code.as_deref() != Some(rehearsal.expected)
    {
        return Ok(failed(error, Left::Intact));
    }

    let mut left_out = Vec::new();
    let result = loop {
        match connector.execute_script(&plan.statements).await {
            // El indice o el comentario de una columna que ya no esta se va
            // con ella. La transaccion no dejo nada: se repite sin el.
            Err(error)
                if lost_its_column(&now, error.code.as_deref())
                    && error.statement_index > Some(plan.create_at) =>
            {
                left_out.push(
                    plan.statements
                        .remove(error.statement_index.unwrap_or_default()),
                );
            }
            result => break result,
        }
    };
    let warning = match result {
        Ok(()) if left_out.is_empty() => None,
        Ok(()) => Some(Message::key("source.leftOut").with("lost", left_out.join("; "))),
        // Ya esta creado; falto volver a poner algo de lo que tenia.
        Err(error) if !plan.undo.is_empty() && error.statement_index > Some(plan.create_at) => {
            let from = error.statement_index.unwrap_or_default() + 1;
            put_back(connector, &plan.statements[from..]).await;
            Some(Message::key("source.grantsLost").with("error", error.message))
        }
        Err(error) => {
            let touched = !plan.undo.is_empty() && error.statement_index == Some(plan.create_at);
            let answered = error.code.is_some() || error.statement_index.is_none();
            if touched {
                let _ = connector.execute_script(&plan.undo).await;
            } else if answered {
                return Ok(failed(error, Left::Intact));
            }
            // Lo que cuenta es como quedo, no lo que se intento.
            let left = match find(connector, dialect, backslash_escapes, &now.object).await {
                Ok(Some(found)) if found.source == now.source && touched => Left::Restored,
                Ok(Some(found)) if found.source == now.source => Left::Intact,
                Ok(Some(found)) if !answered => {
                    return Ok(Outcome::Applied {
                        source: Some(Box::new(found)),
                        warning: None,
                    });
                }
                Ok(Some(_)) | Err(_) => Left::Unknown,
                Ok(None) => Left::Lost,
            };
            return Ok(failed(error, left));
        }
    };
    let source = load(connector, dialect, backslash_escapes, &now.object)
        .await
        .ok()
        .map(Box::new);
    Ok(Outcome::Applied { source, warning })
}

/// Cada uno por su cuenta: que falle un permiso no quita los demas.
async fn put_back(connector: &dyn DbConnector, statements: &[String]) {
    for statement in statements {
        let _ = connector
            .execute_script(std::slice::from_ref(statement))
            .await;
    }
}
