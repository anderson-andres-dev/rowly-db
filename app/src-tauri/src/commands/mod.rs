//! Los comandos de Tauri, por dominio. Cada uno adapta argumentos y llama al
//! servicio que ya existe (guard, catalogo, drivers): no se duplican.

pub mod agent;
pub mod artifacts;
pub mod catalog;
pub mod connection;
pub mod console;
pub mod files;
pub mod object_source;
pub mod query;
pub mod report;
pub mod results;
pub mod spaces;
pub mod table;
