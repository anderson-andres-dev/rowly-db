//! Las herramientas que ve el agente: nombre, esquema, validacion de la
//! entrada y quien la atiende. Son acciones del dominio, no comandos Tauri.

use crate::services::agent_bridge::{AgentError, Host, ask_window};
use crate::services::agent_query::{self, RunQuery};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// Lo que lee el modelo al conectarse. Las primeras lineas deben bastar
/// (Codex recomienda 512 caracteres; Claude Code corta en 4096).
pub(crate) const INSTRUCTIONS: &str = "You operate Rowly DB, a desktop SQL client, for the user \
typing in its terminal. Act only through these tools: results appear in Rowly DB tabs, not in your \
reply. Answer in the user's language, in one short line. If a tool returns candidates, ask which \
one; never guess.";

/// Una accion de interfaz es inmediata: mas que esto es una ventana colgada.
const WINDOW_TIMEOUT: Duration = Duration::from_secs(10);

pub(crate) struct Tool {
    pub(crate) name: &'static str,
    description: &'static str,
    schema: fn() -> Value,
    check: fn(Value) -> Result<Value, AgentError>,
    read_only: bool,
}

impl Tool {
    pub(crate) fn describe(&self) -> rmcp::model::Tool {
        let Value::Object(schema) = (self.schema)() else {
            unreachable!("un esquema de herramienta es un objeto");
        };
        rmcp::model::Tool::new(self.name, self.description, schema)
            .with_annotations(rmcp::model::ToolAnnotations::new().read_only(self.read_only))
    }
}

fn parse<T: DeserializeOwned>(args: Value) -> Result<T, AgentError> {
    serde_json::from_value(args)
        .map_err(|error| AgentError::new("invalid_arguments", error.to_string(), true))
}

/// Lee la entrada con su tipo (rechaza lo que sobra) y la devuelve igual para
/// la ventana.
fn typed<T: DeserializeOwned + Serialize>(args: Value) -> Result<Value, AgentError> {
    serde_json::to_value(parse::<T>(args)?)
        .map_err(|error| AgentError::new("invalid_arguments", error.to_string(), true))
}

fn object(properties: Value, required: &[&str]) -> Value {
    json!({ "type": "object", "properties": properties, "required": required, "additionalProperties": false })
}

/// Declara la entrada de una herramienta: lo que sobra se rechaza.
macro_rules! input {
    ($name:ident { $($field:ident $(as $wire:literal)? : $type:ty),* $(,)? }) => {
        #[derive(Deserialize, Serialize)]
        #[serde(deny_unknown_fields)]
        struct $name {
            $($(#[serde(rename = $wire)])? $field: $type,)*
        }
    };
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Table {
    #[serde(skip_serializing_if = "Option::is_none")]
    schema: Option<String>,
    table: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct NewConsole {
    #[serde(skip_serializing_if = "Option::is_none")]
    sql: Option<String>,
}

input!(Nothing {});
input!(Tab { tab_id as "tabId": String });
input!(EditorSql { tab_id as "tabId": String, sql: String });

fn text(description: &str) -> Value {
    json!({ "type": "string", "description": description })
}

fn table_schema() -> Value {
    object(
        json!({ "schema": { "type": "string" }, "table": { "type": "string" } }),
        &["table"],
    )
}

pub(crate) const RUN_QUERY: &str = "run_query";

/// Los valores de `:nombre`, cada uno con su tipo (`proposed_sql::TypedValue`).
fn params_schema() -> Value {
    json!({
        "type": "object",
        "description": "Values for :name placeholders. A user's value always goes here, never inside the SQL.",
        "additionalProperties": object(
            json!({
                "type": { "enum": ["text", "integer", "decimal", "boolean", "date", "time", "dateTime", "null"] },
                "value": { "description": "Dates as 2026-01-31, date-times as 2026-01-31T10:00:00, decimals as text." }
            }),
            &["type"],
        ),
    })
}

pub(crate) const TOOLS: &[Tool] = &[
    Tool {
        name: "get_workspace_context",
        description: "What this window has open: the connection (engine, database, environment), the \
visible schemas with their table names, the tabs with their ids, and the SQL of the active console. \
Never rows. Read it before acting on \"this\" or on something you have not seen.",
        schema: || object(json!({}), &[]),
        check: typed::<Nothing>,
        read_only: true,
    },
    Tool {
        name: "describe_table",
        description: "Columns, types, keys and foreign keys of a table or view. Read it before writing \
SQL: a column name is not evidence of its meaning or uniqueness.",
        schema: table_schema,
        check: typed::<Table>,
        read_only: true,
    },
    Tool {
        name: "open_table",
        description: "Opens a table or view in a Rowly DB tab, or focuses the tab that already shows it. \
Returns the tab id, never rows. Without a schema, a name that exists in several schemas returns the \
candidates and opens nothing.",
        schema: table_schema,
        check: typed::<Table>,
        read_only: true,
    },
    Tool {
        name: RUN_QUERY,
        description: "Runs one SQL statement and shows its result in a Rowly DB tab. You get columns, \
types and counts; rows only with includeRows, and only if the user allows it. Ask for rows only when \
you must read them; for totals, aggregate in SQL. A statement that modifies anything waits for the \
user to confirm it in Rowly DB: say what it will do before calling. If the user declines, stop. Each \
call has its own database session: BEGIN, SET, USE and temporary tables do not last.",
        schema: || {
            object(
                json!({
                    "sql": { "type": "string", "description": "One statement, with schema-qualified tables." },
                    "params": params_schema(),
                    "includeRows": { "type": "boolean" }
                }),
                &["sql"],
            )
        },
        check: typed::<RunQuery>,
        read_only: false,
    },
    Tool {
        name: "create_console",
        description: "Creates a SQL console, optionally with SQL written in it. It does not run it.",
        schema: || object(json!({ "sql": { "type": "string" } }), &[]),
        check: typed::<NewConsole>,
        read_only: false,
    },
    Tool {
        name: "set_editor_sql",
        description: "Replaces the SQL of an open console. It does not run it, and the user can undo it. \
Prefer create_console unless the user asked to change that text.",
        schema: || {
            object(
                json!({ "tabId": text("Id from get_workspace_context"), "sql": { "type": "string" } }),
                &["tabId", "sql"],
            )
        },
        check: typed::<EditorSql>,
        read_only: false,
    },
    Tool {
        name: "focus_tab",
        description: "Brings an open tab to the front: a console, a file or a table.",
        schema: || {
            object(
                json!({ "tabId": text("Id from get_workspace_context") }),
                &["tabId"],
            )
        },
        check: typed::<Tab>,
        read_only: true,
    },
    Tool {
        name: "show_terminal",
        description: "Shows the terminal panel where the user talks to you.",
        schema: || object(json!({}), &[]),
        check: typed::<Nothing>,
        read_only: true,
    },
];

pub(crate) async fn call(
    tool: &Tool,
    host: &dyn Host,
    session: u64,
    args: Value,
    cancel: &CancellationToken,
) -> Result<Value, AgentError> {
    let args = (tool.check)(args)?;
    if tool.name == RUN_QUERY {
        let args = parse(args)?;
        return agent_query::run_query(host, session, args, cancel).await;
    }
    ask_window(
        host.app(),
        session,
        None,
        tool.name,
        args,
        WINDOW_TIMEOUT,
        cancel,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_tool_describes_a_closed_object() {
        for tool in TOOLS {
            let schema = (tool.schema)();
            assert_eq!(schema["type"], "object", "{}", tool.name);
            assert_eq!(schema["additionalProperties"], false, "{}", tool.name);
            // Claude Code corta la descripcion de una herramienta.
            assert!(tool.description.len() < 4096, "{}", tool.name);
            tool.describe();
        }
        assert!(INSTRUCTIONS.len() < 4096);
    }
}
