//! Lo que hacen los comandos, sin Tauri: convertir el catalogo del driver,
//! guardar los textos de las consolas y los archivos .sql, exportar y editar
//! resultados. Los comandos (commands/) adaptan argumentos y llaman aqui.

pub(crate) mod agent_audit;
pub(crate) mod agent_bridge;
pub(crate) mod agent_files;
pub(crate) mod agent_launch;
pub(crate) mod agent_privacy;
pub(crate) mod agent_query;
pub(crate) mod agent_tools;
pub(crate) mod agent_usage;
pub(crate) mod artifacts;
pub(crate) mod catalog;
pub(crate) mod console_texts;
pub(crate) mod export;
pub(crate) mod object_actions;
pub(crate) mod object_source;
pub(crate) mod query_execution;
pub(crate) mod report_query;
pub(crate) mod result_editing;
pub(crate) mod spaces;
pub(crate) mod sql_files;
pub(crate) mod table_design;
pub(crate) mod tunnel;
