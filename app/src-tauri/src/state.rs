//! El estado que comparten los comandos: las conexiones abiertas de cada
//! ventana, cada una con la sesion de cada consola que ejecuto en ella y
//! con su catalogo compartido (`Arc<SchemaCatalog>`, armado una vez cada vez
//! que cambian los schemas) y las consultas en curso que se pueden cancelar.

use crate::engine_context::{ConnectionEngineContext, SessionMode};
use crate::services::agent_privacy::Destination;
use crate::services::catalog;
use khipu_driver_core::{
    DbConnector, Message, QueryCancel, QueryExecutionOptions, QueryExecutionResult, SchemaObjects,
    TlsStatus,
};
use khipu_engine::Dialect;
use khipu_engine::catalog::SchemaCatalog;
use khipu_engine::execution_guard::GuardOptions;
use khipu_ssh_tunnel::Tunnel;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

/// The connector from the most recent successful `connect` and every schema
/// introspected through it, kept alive so `execute_query` and the database
/// explorer have something to work against.
pub(crate) struct ActiveConnection {
    pub(crate) connector: Arc<dyn DbConnector>,
    /// El tunel SSH por el que va, abierto mientras alguien lo use.
    pub(crate) tunnel: Option<Arc<Tunnel>>,
    pub(crate) dialect: Dialect,
    /// The profile is marked as production: every write asks for
    /// confirmation (`DestructiveStatement::WriteInProduction`).
    pub(crate) production: bool,
    /// Que base es: con otra, lo de la anterior no vale.
    pub(crate) destination: Destination,
    /// Motor, servidor, modo de sesion, linea y generacion, armados una vez
    /// al conectar (engine_context.rs). Solo `schema_epoch` cambia despues.
    pub(crate) context: ConnectionEngineContext,
    /// El modo de las conexiones del pool, leido al conectar. Los cambios
    /// del grid se aplican ahi, en su propia transaccion, y sus literales se
    /// escriben con este modo, no con el de la consola.
    pub(crate) pool_mode: SessionMode,
    /// Las sesiones de consola abiertas en esta conexion, por consola.
    pub(crate) sessions: HashMap<String, ConsoleSession>,
    /// El perfil guardado, si lo hay: una ventana tiene una conexion por
    /// perfil.
    pub(crate) profile: Option<String>,
    pub(crate) tls: TlsStatus,
    pub(crate) default_schema: String,
    pub(crate) available_schemas: Vec<String>,
    pub(crate) database: Option<String>,
    pub(crate) available_databases: Vec<String>,
    /// Schemas currently shown in the explorer. Always includes
    /// `default_schema`; the others come and go via `set_visible_schemas`.
    pub(crate) schemas: BTreeMap<String, SchemaObjects>,
    /// `schemas` as the engine's catalog, built once each time they change
    /// (`set_schemas`). `analyze_sql` runs after every typing pause: it used
    /// to clone every table and column on each call, with the connections
    /// lock held (so a query started meanwhile had to wait).
    pub(crate) catalog: Arc<SchemaCatalog>,
}

/// El modo de la sesion de la consola: ¿lleva NO_BACKSLASH_ESCAPES? Solo en
/// los motores con `sql_mode_query` (MySQL, MariaDB). Cambia como se parten
/// las cadenas, y con ello lo que el guard y el analisis ven. `None`: no se
/// pudo leer (la conexion se perdio).
pub(crate) async fn read_session_mode(
    connector: &dyn DbConnector,
    dialect: Dialect,
    session: Option<u64>,
) -> Option<SessionMode> {
    let Some(query) = dialect.definition().sql_mode_query else {
        return Some(SessionMode::default());
    };
    let mode = |mode: Option<&str>| SessionMode {
        no_backslash_escapes: mode
            .is_some_and(|mode| mode.to_ascii_uppercase().contains("NO_BACKSLASH_ESCAPES")),
    };
    // Al conectar: el de una sesion nueva, sin abrir ninguna.
    let Some(session) = session else {
        let value = connector.read_setting(query).await.ok()?;
        return Some(mode(value.as_deref()));
    };
    // Una fila, sin preguntar antes que devuelve: quien ejecuto espera a esto.
    let options = QueryExecutionOptions::rows(1)
        .in_session(session)
        .limited_read(true);
    match connector.execute_query(query, options).await {
        QueryExecutionResult::ResultSet { rows, .. } => Some(mode(
            rows.first()
                .and_then(|row| row.first())
                .and_then(|mode| mode.as_deref()),
        )),
        _ => None,
    }
}

/// Una sentencia que puede cambiar el `sql_mode` de la sesion: la que lo
/// nombra (`SET [SESSION] sql_mode`, `SET @@sql_mode`, un comentario
/// ejecutable de un volcado) o un `EXECUTE` de una sentencia preparada. De
/// mas no importa: solo hace que el modo se vuelva a leer del servidor. Una
/// rutina no cambia el de quien la llama: MySQL lo restaura al salir.
pub(crate) fn may_change_session_mode(sql: &str, dialect: Dialect) -> bool {
    if dialect.definition().sql_mode_query.is_none() {
        return false;
    }
    let lower = sql.to_ascii_lowercase();
    lower.contains("sql_mode") || lower.contains("execute")
}

/// Lo que cambio de la sesion de la consola despues de una sentencia.
#[derive(Debug, Default)]
pub(crate) struct ConsoleChange {
    /// El contexto con el modo nuevo (y otra generacion), si cambio.
    pub(crate) context: Option<ConnectionEngineContext>,
    /// La conexion de la consola se perdio (o se cerro) y la siguiente
    /// empieza limpia: sin `SET`, variables, tablas temporales ni la
    /// transaccion que tuviera.
    pub(crate) reset: bool,
}

/// Despues de una sentencia de la consola: si pudo cambiar el modo, o si la
/// conexion de su sesion cambio, se vuelve a leer el modo del servidor. Un
/// modo distinto da a esa consola otra generacion; las demas siguen igual.
pub(crate) async fn follow_console(
    window: &str,
    state: &AppState,
    connector: &Arc<dyn DbConnector>,
    dialect: Dialect,
    sql: &str,
    console: &str,
) -> ConsoleChange {
    let session = state
        .connections
        .lock()
        .expect("connections mutex poisoned")
        .running_on(window, connector)
        .and_then(|active| active.sessions.get(console).copied());
    let Some(session) = session else {
        return ConsoleChange::default();
    };
    if connector.console_epoch(session.id) == session.epoch
        && !may_change_session_mode(sql, dialect)
    {
        return ConsoleChange::default();
    }
    let mode = read_session_mode(&**connector, dialect, Some(session.id)).await;
    let epoch = connector.console_epoch(session.id);

    let mut guard = state
        .connections
        .lock()
        .expect("connections mutex poisoned");
    let Some(active) = guard.running_on(window, connector) else {
        return ConsoleChange::default();
    };
    let Some(current) = active
        .sessions
        .get_mut(console)
        .filter(|current| current.id == session.id)
    else {
        return ConsoleChange::default();
    };
    let (changed, reset) = record_console(current, epoch, mode, &state.generations);
    ConsoleChange {
        context: changed.then(|| active.context_of(console)),
        reset,
    }
}

/// Lo que se leyo de la sesion (`epoch` y el modo, si se pudo) sobre lo que
/// se sabia de ella: si el modo cambio y si la sesion se perdio.
fn record_console(
    session: &mut ConsoleSession,
    epoch: u64,
    mode: Option<SessionMode>,
    generations: &AtomicU64,
) -> (bool, bool) {
    let reset = khipu_driver_core::session_lost(session.epoch, epoch);
    session.epoch = epoch;
    let changed = match mode {
        Some(mode) if mode != session.mode => {
            session.mode = mode;
            session.generation = generations.fetch_add(1, Ordering::Relaxed) + 1;
            true
        }
        _ => false,
    };
    (changed, reset)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Cancelar y ejecutar son dos comandos: el primero puede adelantarse.
    #[test]
    fn a_cancel_that_arrives_first_is_not_lost() {
        let state = AppState::default();
        crate::services::agent_query::tests::connect(&state, 1);
        let connector = Arc::clone(
            &state
                .connections
                .lock()
                .unwrap()
                .of_window("main")
                .next()
                .unwrap()
                .connector,
        );
        let requested = |window: &str, id: &str| {
            let (cancel, _running) = RunningQuery::track(&state, window, &connector, Some(id));
            cancel.is_requested()
        };
        assert!(state.cancelling("main", "e1").is_none());
        assert!(!requested("main", "e2"));
        assert!(!requested("otra", "e1"));
        assert!(requested("main", "e1"));
        assert!(!requested("main", "e1"));
        for n in 0..100 {
            state.cancelling("main", &format!("vieja{n}"));
        }
        assert_eq!(
            state.cancelled_early.lock().unwrap().len(),
            MAX_EARLY_CANCELS
        );
    }

    #[test]
    fn only_statements_that_can_change_the_mode_read_it_again() {
        for sql in [
            "SET SESSION sql_mode = 'NO_BACKSLASH_ESCAPES'",
            "set @@SQL_MODE = ''",
            "/*!40101 SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */",
            "EXECUTE cambiar_modo",
        ] {
            assert!(may_change_session_mode(sql, Dialect::MySql), "{sql}");
            assert!(may_change_session_mode(sql, Dialect::MariaDb), "{sql}");
        }
        assert!(!may_change_session_mode("SELECT 1", Dialect::MySql));
        assert!(!may_change_session_mode("SET @x = 1", Dialect::MySql));
        // PostgreSQL no tiene sql_mode: su regla es la del motor.
        assert!(!may_change_session_mode(
            "SET standard_conforming_strings = off",
            Dialect::Postgres
        ));
    }

    /// Recargar llega a la misma base y sus resultados siguen valiendo; otra
    /// base del mismo servidor es otra conexion. Lo demas de la ventana no se
    /// toca.
    #[test]
    fn reloading_keeps_the_connection_and_another_database_is_another() {
        let state = AppState::default();
        let reconnect = |generation, database: &str| {
            crate::services::agent_query::tests::connect(&state, generation);
            let mut connections = state.connections.lock().unwrap();
            let next = connections.of_window("main").next().unwrap();
            next.database = Some(database.into());
            let template = next.context.clone();
            let mut opened = ActiveConnection {
                connector: Arc::clone(&next.connector),
                tunnel: None,
                dialect: next.dialect,
                production: next.production,
                destination: next.destination.clone(),
                context: template,
                pool_mode: next.pool_mode,
                sessions: Default::default(),
                profile: next.profile.clone(),
                tls: TlsStatus::default(),
                default_schema: next.default_schema.clone(),
                available_schemas: Vec::new(),
                database: next.database.clone(),
                available_databases: Vec::new(),
                schemas: BTreeMap::new(),
                catalog: build_catalog(&BTreeMap::new()),
            };
            opened.context.connection = generation;
            connections.open("previous", opened, false);
            let opened = connections.of_window("previous").next().unwrap();
            (opened.context.connection, opened.context.generation)
        };
        assert_eq!(reconnect(1, "shop"), (1, 1));
        assert_eq!(reconnect(2, "shop"), (1, 2));
        assert_eq!(reconnect(3, "billing"), (3, 3));
        assert_eq!(reconnect(4, "shop"), (4, 4));

        let mut connections = state.connections.lock().unwrap();
        let mut find = |window, wanted| {
            connection_of(&mut connections, window, wanted).map(|active| active.context.connection)
        };
        assert_eq!(find("previous", Wanted::Connection(Some(4))), Ok(4));
        assert_eq!(
            find("previous", Wanted::Connection(Some(1))),
            Err(Unavailable::Changed)
        );
        assert_eq!(
            find("previous", Wanted::Connection(None)),
            Err(Unavailable::NotConnected)
        );
        assert_eq!(
            find("previous", Wanted::Generation(3)),
            Err(Unavailable::Changed)
        );
        assert_eq!(
            find("otra", Wanted::Connection(Some(4))),
            Err(Unavailable::NotConnected)
        );
    }

    /// El agente es del perfil con que se abrio la ventana: cerrarlo no lo
    /// pasa a otra conexion.
    #[test]
    fn the_agent_names_its_connection_when_there_are_several() {
        use crate::services::agent_query::tests::{add, connect};
        let state = AppState::default();
        connect(&state, 1);
        add(&state, 2, "p2");
        let mut connections = state.connections.lock().unwrap();
        let target = |connections: &Connections, profile: Option<&str>| {
            connections
                .target("main", profile)
                .map(|active| active.context.connection)
        };
        assert_eq!(target(&connections, None), Err(NoTarget::Unnamed));
        assert_eq!(target(&connections, Some("p2")), Ok(2));
        connections.close("main", 2);
        assert_eq!(target(&connections, Some("p2")), Err(NoTarget::Closed));
        assert_eq!(target(&connections, None), Ok(1));
        connections.set_shared("main", true);
        assert_eq!(target(&connections, None), Err(NoTarget::Unnamed));
    }

    #[test]
    fn a_new_mode_belongs_to_one_console_and_a_new_connection_is_a_reset() {
        let state = AppState::default();
        crate::services::agent_query::tests::connect(&state, 1);
        let mut connections = state.connections.lock().unwrap();
        let active = connections.of_window("main").next().unwrap();
        let generations = AtomicU64::new(1);
        active.session("a", &generations);
        active.session("b", &generations);
        let no_backslash = SessionMode {
            no_backslash_escapes: true,
        };
        let mut record = |console: &str, epoch, mode| {
            let session = active.sessions.get_mut(console).unwrap();
            record_console(session, epoch, mode, &generations)
        };

        // La primera sentencia la abre: no se perdio ninguna sesion.
        assert_eq!(record("a", 1, Some(SessionMode::default())), (false, false));
        // SET sql_mode: otra generacion, solo para esa consola.
        assert_eq!(record("a", 1, Some(no_backslash)), (true, false));
        // La conexion se perdio y se abrio otra, con el modo del servidor.
        assert_eq!(record("a", 3, Some(SessionMode::default())), (true, true));
        // No se pudo leer el modo: se conserva el conocido.
        assert_eq!(record("a", 5, None), (false, true));
        assert_eq!(record("a", 5, Some(no_backslash)), (true, false));

        assert!(active.guard_options(Some("a")).no_backslash_escapes);
        assert!(!active.guard_options(Some("b")).no_backslash_escapes);
        assert!(!active.guard_options(None).no_backslash_escapes);
        let context = active.context_of("a");
        assert_ne!(context.generation, active.context.generation);
        assert_eq!(context.connection, 1);
        assert_eq!(active.mode_at(context.generation), Some(no_backslash));
        assert_eq!(active.context_of("b").generation, 1);
    }
}

pub(crate) fn build_catalog(schemas: &BTreeMap<String, SchemaObjects>) -> Arc<SchemaCatalog> {
    Arc::new(catalog::tables_to_catalog(
        schemas
            .values()
            .flat_map(|objects| objects.tables.iter().cloned()),
    ))
}

impl ActiveConnection {
    /// Recargar es volver a conectar: si se llego a la misma base, los
    /// resultados y las consolas de `previous` siguen valiendo.
    pub(crate) fn continue_from(&mut self, previous: &Self) {
        if self.destination == previous.destination
            && self.database == previous.database
            && self.default_schema == previous.default_schema
        {
            self.context.connection = previous.context.connection;
        }
    }

    /// La regla de la barra invertida en los literales que genera el grid:
    /// la de las conexiones del pool, donde se aplican (`pool_mode`).
    pub(crate) fn grid_backslash_escapes(&self) -> bool {
        self.dialect.backslash_escapes() && !self.pool_mode.no_backslash_escapes
    }

    /// La sesion de `console`, que se crea con el modo del servidor. El
    /// conector la abre al ejecutar la primera sentencia.
    pub(crate) fn session(&mut self, console: &str, ids: &AtomicU64) -> u64 {
        let (mode, generation) = (self.pool_mode, self.context.generation);
        self.sessions
            .entry(console.to_string())
            .or_insert_with(|| ConsoleSession {
                id: ids.fetch_add(1, Ordering::Relaxed) + 1,
                epoch: 0,
                mode,
                generation,
            })
            .id
    }

    /// Suelta la sesion de `console`; el servidor revierte lo que quedara.
    pub(crate) fn close_session(&mut self, console: &str) {
        if let Some(session) = self.sessions.remove(console) {
            self.connector.close_console(session.id);
        }
    }

    fn mode_of(&self, console: Option<&str>) -> SessionMode {
        console
            .and_then(|console| self.sessions.get(console))
            .map_or(self.pool_mode, |session| session.mode)
    }

    /// Las opciones del guard para lo que corre en la sesion de `console`.
    pub(crate) fn guard_options(&self, console: Option<&str>) -> GuardOptions {
        GuardOptions {
            no_backslash_escapes: self.mode_of(console).no_backslash_escapes,
        }
    }

    /// El contexto tal como lo ve `console`: con el modo de su sesion.
    pub(crate) fn context_of(&self, console: &str) -> ConnectionEngineContext {
        let mut context = self.context.clone();
        if let Some(session) = self.sessions.get(console) {
            context.session_mode = session.mode;
            context.generation = session.generation;
        }
        context
    }

    /// El contexto de la generacion pedida, si es de esta conexion.
    pub(crate) fn context_at(&self, generation: u64) -> Option<ConnectionEngineContext> {
        self.mode_at(generation).map(|mode| {
            let mut context = self.context.clone();
            context.generation = generation;
            context.session_mode = mode;
            context
        })
    }

    /// El modo de la generacion pedida: la de la conexion o la de una de sus
    /// sesiones; `None` si no es de esta conexion.
    pub(crate) fn mode_at(&self, generation: u64) -> Option<SessionMode> {
        if self.context.generation == generation {
            return Some(self.context.session_mode);
        }
        self.sessions
            .values()
            .find(|session| session.generation == generation)
            .map(|session| session.mode)
    }

    /// Las de una conexion nueva del pool, que no hereda los `SET` de la
    /// consola.
    pub(crate) fn pool_options(&self) -> GuardOptions {
        GuardOptions {
            no_backslash_escapes: self.pool_mode.no_backslash_escapes,
        }
    }

    /// The only way to change `schemas`: keeps `catalog` in step, and moves
    /// `schema_epoch` so what was analyzed against the old ones is let go.
    pub(crate) fn set_schemas(
        &mut self,
        update: impl FnOnce(&mut BTreeMap<String, SchemaObjects>),
    ) {
        update(&mut self.schemas);
        self.catalog = build_catalog(&self.schemas);
        self.context.schema_epoch += 1;
    }

    pub(crate) fn explorer(&self) -> DatabaseExplorer {
        // El schema por defecto primero, el resto en orden alfabetico.
        let mut schemas: Vec<SchemaObjects> = Vec::with_capacity(self.schemas.len());
        if let Some(default) = self.schemas.get(&self.default_schema) {
            schemas.push(default.clone());
        }
        schemas.extend(
            self.schemas
                .values()
                .filter(|objects| objects.schema != self.default_schema)
                .cloned(),
        );

        DatabaseExplorer {
            context: self.context.clone(),
            tls: self.tls.clone(),
            default_schema: self.default_schema.clone(),
            available_schemas: self.available_schemas.clone(),
            database: self.database.clone(),
            available_databases: self.available_databases.clone(),
            schemas,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DatabaseExplorer {
    context: ConnectionEngineContext,
    tls: TlsStatus,
    default_schema: String,
    available_schemas: Vec<String>,
    database: Option<String>,
    available_databases: Vec<String>,
    schemas: Vec<SchemaObjects>,
}

/// La sesion de una consola en una conexion.
#[derive(Debug, Clone, Copy)]
pub(crate) struct ConsoleSession {
    /// Con que la conoce el conector.
    pub(crate) id: u64,
    /// `DbConnector::console_epoch` la ultima vez que se leyo su modo: si
    /// cambio, la sesion se perdio y se abrio otra.
    pub(crate) epoch: u64,
    pub(crate) mode: SessionMode,
    /// La de la conexion, hasta que un `SET` cambia el modo.
    pub(crate) generation: u64,
}

#[derive(Default)]
struct WindowConnections {
    open: Vec<ActiveConnection>,
    /// Su espacio reune mas de una conexion, abiertas o no: el agente tiene
    /// que nombrar la de cada operacion.
    shared: bool,
}

/// Por que no hay una conexion para lo que pide el agente.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NoTarget {
    NotConnected,
    /// No nombro ninguna y hay mas de una.
    Unnamed,
    /// La que nombro no esta abierta en la ventana.
    Closed,
}

/// The connections open in each window, keyed by the window label. Each one
/// is a root of the explorer and the target of some consoles; connecting a
/// profile that is already open replaces only that one. A window's entry is
/// dropped when the window is destroyed (see `run`).
#[derive(Default)]
pub(crate) struct Connections(HashMap<String, WindowConnections>);

impl Connections {
    /// Abre `connection` en `window`. `fresh`: la ventana empieza de cero,
    /// como al conectar desde la pantalla de conexiones.
    pub(crate) fn open(&mut self, window: &str, mut connection: ActiveConnection, fresh: bool) {
        if fresh {
            self.0.remove(window);
        }
        let entry = self.0.entry(window.to_string()).or_default();
        match entry
            .open
            .iter_mut()
            .find(|previous| previous.profile == connection.profile)
        {
            Some(previous) => {
                connection.continue_from(previous);
                *previous = connection;
            }
            None => entry.open.push(connection),
        }
    }

    pub(crate) fn close(&mut self, window: &str, connection: u64) {
        if let Some(entry) = self.0.get_mut(window) {
            entry
                .open
                .retain(|active| active.context.connection != connection);
        }
    }

    pub(crate) fn close_window(&mut self, window: &str) {
        self.0.remove(window);
    }

    /// Los tuneles abiertos en todas las ventanas, con el perfil que los usa.
    pub(crate) fn tunnels(&self) -> Vec<(Option<String>, Arc<Tunnel>)> {
        self.0
            .values()
            .flat_map(|entry| &entry.open)
            .filter_map(|active| {
                let tunnel = active.tunnel.as_ref()?;
                Some((active.profile.clone(), Arc::clone(tunnel)))
            })
            .collect()
    }

    pub(crate) fn of_window(
        &mut self,
        window: &str,
    ) -> impl Iterator<Item = &mut ActiveConnection> {
        self.0
            .get_mut(window)
            .into_iter()
            .flat_map(|entry| entry.open.iter_mut())
    }

    /// La conexion de `window` que usa `connector`.
    pub(crate) fn running_on(
        &mut self,
        window: &str,
        connector: &Arc<dyn DbConnector>,
    ) -> Option<&mut ActiveConnection> {
        self.of_window(window)
            .find(|active| Arc::ptr_eq(&active.connector, connector))
    }

    pub(crate) fn set_shared(&mut self, window: &str, shared: bool) {
        self.0.entry(window.to_string()).or_default().shared = shared;
    }

    /// La que el agente nombra. Sin nombre, solo si no hay otra posible.
    pub(crate) fn target(
        &self,
        window: &str,
        profile: Option<&str>,
    ) -> Result<&ActiveConnection, NoTarget> {
        let entry = self
            .0
            .get(window)
            .filter(|entry| !entry.open.is_empty())
            .ok_or(NoTarget::NotConnected)?;
        match profile {
            Some(profile) => entry
                .open
                .iter()
                .find(|active| active.profile.as_deref() == Some(profile))
                .ok_or(NoTarget::Closed),
            None if entry.shared || entry.open.len() > 1 => Err(NoTarget::Unnamed),
            None => Ok(&entry.open[0]),
        }
    }

    /// Las generaciones abiertas en la ventana.
    pub(crate) fn generations(&self, window: &str) -> Vec<u64> {
        self.0.get(window).map_or_else(Vec::new, |entry| {
            entry
                .open
                .iter()
                .map(|active| active.context.generation)
                .collect()
        })
    }
}

#[derive(Default)]
pub(crate) struct AppState {
    pub(crate) connections: Mutex<Connections>,
    /// The last generation given to a connection (`ConnectionEngineContext`),
    /// across every window: a reconnection never reuses one.
    pub(crate) generations: AtomicU64,
    /// Queries running now that `cancel_query` can interrupt, by the
    /// execution id the frontend gave them.
    pub(crate) running: Mutex<HashMap<String, Running>>,
    /// Lo que se pidio cancelar antes de estar en `running` (ventana e id): se
    /// cancela al entrar. Se toma siempre con `running` tomado.
    cancelled_early: Mutex<VecDeque<(String, String)>>,
    /// Las terminales integradas abiertas, cada una de su ventana
    /// (terminal.rs).
    pub(crate) terminals: crate::terminal::Registry,
    /// Las sesiones de agente abiertas (services/agent_bridge.rs).
    pub(crate) agents: crate::services::agent_bridge::AgentBroker,
}

impl AppState {
    /// La consulta que `window` pide cancelar, si ya corre. Si no, queda
    /// anotada: su comando puede estar aun preparandola.
    pub(crate) fn cancelling(&self, window: &str, id: &str) -> Option<Running> {
        let running = self.running.lock().expect("running queries mutex poisoned");
        if let Some(found) = running.get(id) {
            return (found.window == window).then(|| found.clone());
        }
        let mut early = self
            .cancelled_early
            .lock()
            .expect("early cancels mutex poisoned");
        // Tambien quedan las que ya habian terminado, que no vuelven a entrar.
        if early.len() == MAX_EARLY_CANCELS {
            early.pop_front();
        }
        early.push_back((window.into(), id.into()));
        None
    }
}

const MAX_EARLY_CANCELS: usize = 32;

/// Una consulta en curso, con el conector donde corre: la ventana puede estar
/// ya en otra base, y cancelar ahi mataria una sesion ajena.
#[derive(Clone)]
pub(crate) struct Running {
    pub(crate) window: String,
    pub(crate) connector: Arc<dyn DbConnector>,
    pub(crate) cancel: Arc<QueryCancel>,
}

/// Removes a running query from `AppState::running` when it ends, however
/// it ends.
pub(crate) struct RunningQuery<'a> {
    state: &'a AppState,
    id: String,
}

impl<'a> RunningQuery<'a> {
    /// Con id, `cancel_query` la encuentra mientras viva lo devuelto.
    pub(crate) fn track(
        state: &'a AppState,
        window: &str,
        connector: &Arc<dyn DbConnector>,
        id: Option<&str>,
    ) -> (Arc<QueryCancel>, Option<Self>) {
        let cancel = Arc::new(QueryCancel::default());
        let running = id.map(|id| {
            let running = Running {
                window: window.into(),
                connector: Arc::clone(connector),
                cancel: Arc::clone(&cancel),
            };
            Self::start(state, id, running)
        });
        (cancel, running)
    }

    pub(crate) fn start(state: &'a AppState, id: &str, running: Running) -> Self {
        let mut all = state
            .running
            .lock()
            .expect("running queries mutex poisoned");
        let mut early = state
            .cancelled_early
            .lock()
            .expect("early cancels mutex poisoned");
        if let Some(at) = early
            .iter()
            .position(|(window, asked)| *window == running.window && asked == id)
        {
            early.remove(at);
            running.cancel.request();
        }
        all.insert(id.into(), running);
        Self {
            state,
            id: id.into(),
        }
    }
}

impl Drop for RunningQuery<'_> {
    fn drop(&mut self) {
        self.state
            .running
            .lock()
            .expect("running queries mutex poisoned")
            .remove(&self.id);
    }
}

/// La conexion para la que se pidio algo. La ventana sola no basta: entre que
/// se pide y se hace, puede estar en otra base.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Wanted {
    /// `ConnectionEngineContext::connection`: lo que pide el usuario. `None`:
    /// la ventana no tenia ninguna.
    Connection(Option<u64>),
    /// Mas estricto: tampoco vale si cambio el modo de la sesion o se recargo.
    Generation(u64),
}

/// Por que no se puede usar la conexion pedida.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Unavailable {
    NotConnected,
    /// La ventana esta en otra.
    Changed,
}

impl From<Unavailable> for Message {
    fn from(reason: Unavailable) -> Self {
        Message::key(match reason {
            Unavailable::NotConnected => "noActiveConnection",
            Unavailable::Changed => "query.connectionChanged",
        })
    }
}

/// El unico camino a la conexion de una ventana: la pedida, o ninguna.
pub(crate) fn connection_of<'a>(
    connections: &'a mut Connections,
    window: &str,
    wanted: Wanted,
) -> Result<&'a mut ActiveConnection, Unavailable> {
    if wanted == Wanted::Connection(None) {
        return Err(Unavailable::NotConnected);
    }
    let mut open = connections.of_window(window).peekable();
    if open.peek().is_none() {
        return Err(Unavailable::NotConnected);
    }
    open.find(|active| match wanted {
        Wanted::Connection(connection) => Some(active.context.connection) == connection,
        Wanted::Generation(generation) => active.mode_at(generation).is_some(),
    })
    .ok_or(Unavailable::Changed)
}

/// Runs `f` against the wanted connection while holding the lock. Only
/// for synchronous work (analysis, SQL generation): the catalog is read in
/// place instead of cloned.
pub(crate) fn with_connection<T>(
    window: &tauri::Window,
    state: &tauri::State<'_, AppState>,
    wanted: Wanted,
    f: impl FnOnce(&mut ActiveConnection) -> Result<T, Message>,
) -> Result<T, Message> {
    let mut guard = state
        .connections
        .lock()
        .expect("connections mutex poisoned");
    f(connection_of(&mut guard, window.label(), wanted)?)
}
