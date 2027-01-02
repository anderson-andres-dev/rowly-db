//! El catalogo de la conexion: el explorador (de el salen las tablas para
//! completar), los schemas visibles y la definicion de una tabla.

use crate::drivers::with_current;
use crate::state::{AppState, DatabaseExplorer, Wanted, connection_of, with_connection};
use khipu_driver_core::{DriverError, Message, NamedObject, SchemaObjects};
use std::collections::BTreeMap;
use std::sync::Arc;

/// El explorador de `connection`, con la identidad que llevan los demas
/// pedidos (`context.connection`).
#[tauri::command(async)]
pub fn database_explorer(
    connection: Option<u64>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Option<DatabaseExplorer> {
    with_connection(&window, &state, Wanted::Connection(connection), |active| {
        Ok(active.explorer())
    })
    .ok()
}

pub(crate) fn schemas_to_load(
    wanted: &[String],
    existing: &BTreeMap<String, SchemaObjects>,
    refresh: bool,
) -> Vec<String> {
    wanted
        .iter()
        .filter(|name| refresh || !existing.contains_key(*name))
        .cloned()
        .collect()
}

/// Muestra `names` mas el schema por defecto. Introspecta los nuevos, o
/// todos si se pide refresh, y descarta los demas. Ignora nombres que el
/// servidor no liste. Si un schema falla, conserva su aviso en `warnings`; si
/// al refrescar tampoco responde la lista de schemas, falla el pedido y queda
/// lo que habia.
#[tauri::command]
pub async fn set_visible_schemas(
    connection: Option<u64>,
    names: Vec<String>,
    refresh: Option<bool>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<DatabaseExplorer, Message> {
    let (connector, generation, mut wanted, mut to_load, default_schema) = {
        let mut guard = state
            .connections
            .lock()
            .expect("connections mutex poisoned");
        let active = connection_of(&mut guard, window.label(), Wanted::Connection(connection))?;

        let mut wanted: Vec<String> = names
            .into_iter()
            .filter(|name| active.available_schemas.contains(name))
            .collect();
        if !wanted.contains(&active.default_schema) {
            wanted.push(active.default_schema.clone());
        }
        let to_load = schemas_to_load(&wanted, &active.schemas, refresh.unwrap_or(false));
        (
            Arc::clone(&active.connector),
            active.context.generation,
            wanted,
            to_load,
            active.default_schema.clone(),
        )
    };

    let (available, databases, unreachable) = if refresh.unwrap_or(false) {
        let (schemas, databases) =
            tokio::join!(connector.list_schemas(), connector.list_databases());
        // Ya no hay servidor: leer cada schema seria esperar lo mismo otra vez.
        if let Err(error @ DriverError::Connection { .. }) = &schemas {
            return Err(Message::key("introspect.schema").with("error", error));
        }
        let unreachable = schemas.is_err();
        // Como al conectar: sin permiso para listarlas, solo la actual.
        (
            schemas.ok(),
            Some(databases.unwrap_or_default()),
            unreachable,
        )
    } else {
        (None, None, false)
    };
    if let Some(names) = &available {
        wanted.retain(|name| name == &default_schema || names.contains(name));
        to_load.retain(|name| wanted.contains(name));
    }

    let mut loaded = Vec::with_capacity(to_load.len());
    for name in to_load {
        let objects = match connector.introspect_schema(&name).await {
            Ok(objects) => objects,
            Err(error) if unreachable => {
                return Err(Message::key("introspect.schema").with("error", error));
            }
            Err(error) => {
                let mut objects = SchemaObjects::new(&name);
                objects
                    .warnings
                    .push(Message::key("introspect.schema").with("error", error));
                objects
            }
        };
        loaded.push(objects);
    }

    let mut guard = state
        .connections
        .lock()
        .expect("connections mutex poisoned");
    // Si mientras tanto se cerro o se cambio de base, no hay donde ponerlo.
    let active = guard
        .running_on(window.label(), &connector)
        .ok_or_else(|| Message::key("connectionChanged"))?;
    // Si mientras se introspectaba se conecto a otra base (otra generacion,
    // aunque sea el mismo perfil), lo cargado es de la conexion anterior y no
    // se mezcla con la nueva.
    if active.context.generation != generation {
        return Err(Message::key("connectionChanged"));
    }
    if let Some(names) = available {
        active.available_schemas = names;
    }
    if let Some(names) = databases {
        active.available_databases = with_current(names, active.database.as_ref());
    }
    active.set_schemas(|schemas| {
        schemas.retain(|name, _| wanted.contains(name));
        for objects in loaded {
            schemas.insert(objects.schema.clone(), objects);
        }
    });
    Ok(active.explorer())
}

/// Los nombres de todos los schemas, para buscar un objeto tambien en los que
/// el explorador no muestra.
#[tauri::command]
pub async fn object_names(
    connection: Option<u64>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<NamedObject>, Message> {
    let connector = with_connection(&window, &state, Wanted::Connection(connection), |active| {
        Ok(Arc::clone(&active.connector))
    })?;
    connector
        .list_names()
        .await
        .map_err(|error| Message::key("introspect.schema").with("error", error))
}

#[tauri::command]
pub async fn table_definition(
    connection: Option<u64>,
    schema: String,
    table: String,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<String, Message> {
    let connector = with_connection(&window, &state, Wanted::Connection(connection), |active| {
        Ok(Arc::clone(&active.connector))
    })?;

    connector
        .table_definition(&schema, &table)
        .await
        .map_err(|e| Message::from(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_refresh_reloads_visible_schemas() {
        let wanted = vec!["core".to_string(), "other".to_string()];
        let existing = BTreeMap::from([("core".to_string(), SchemaObjects::new("core"))]);
        assert_eq!(schemas_to_load(&wanted, &existing, false), vec!["other"]);
        assert_eq!(schemas_to_load(&wanted, &existing, true), wanted);
    }
}
