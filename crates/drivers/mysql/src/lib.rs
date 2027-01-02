mod introspect;
mod tls;
mod version;

use async_trait::async_trait;
use futures_util::TryStreamExt;
use khipu_driver_core::{
    ConnectionConfig, ConnectionErrorKind, ConsoleConnection, ConsoleSessions, DbConnector,
    DriverError, IsolatedAccess, Message, NamedObject, QueryCancel, QueryColumn,
    QueryExecutionOptions, QueryExecutionResult, QueryRow, QueryValue, RowSink,
    SCRIPT_LOCK_TIMEOUT_SECONDS, SchemaObjects, ScriptError, ServerIdentity, SpareSession,
    StatementShape, StreamStop, TlsMode, TlsStatus, TransactionError, TransactionStatement,
    probe_tcp, row_bytes, sent_result, statement_shape, transaction_batches, unless_refused,
};
use sqlx::mysql::{
    MySqlConnectOptions, MySqlConnection, MySqlDatabaseError, MySqlPoolOptions, MySqlRow,
};
use sqlx::pool::PoolConnection;
use sqlx::{Column, ConnectOptions, Connection, Either, Executor, MySql, MySqlPool, Row, TypeInfo};
use std::future::Future;
use std::pin::Pin;
use std::time::{Duration, Instant};

/// La conexion de la consola con su id en el servidor.
struct Console {
    server_id: u64,
    connection: MySqlConnection,
}

pub struct MySqlConnector {
    pool: MySqlPool,
    /// Where the console runs (see `ConsoleConnection`): a connection taken
    /// out of the pool, so it opens with the same options and session.
    consoles: ConsoleSessions<Console>,
    spare: SpareSession<Console>,
    version: version::ServerVersion,
    /// What introspection reads, decided once on connect from the engine's
    /// active lines: a support pack installed later applies from the next
    /// connection, never halfway through this one.
    capabilities: version::Capabilities,
    tls: TlsStatus,
    /// The profile's database, as the server names it; `None` without one.
    selected: Option<String>,
}

/// How long a pooled connection can sit idle and still be taken without
/// checking it first.
const PING_AFTER_IDLE: Duration = Duration::from_secs(1);

/// How long the spare session gets to deliver a cancel before another one is
/// opened for it.
const CANCEL_WITH_SPARE: Duration = Duration::from_secs(2);

/// How long the pool waits for a connection before giving up. sqlx's default
/// (30 s) leaves the app hanging too long on a host that doesn't answer.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// The session is left as the server configures it, like any other MySQL
/// client: sqlx by default forces `utf8mb4_unicode_ci`, which breaks `=`
/// between a `utf8mb4_0900_ai_ci` column and a literal (error 1267), sets
/// the time zone to UTC (NOW() and TIMESTAMP values shifted) and adds
/// PIPES_AS_CONCAT to sql_mode. `SET NAMES utf8mb4` without COLLATE keeps
/// the UTF-8 the driver needs, with the server's default collation (see
/// SESSION_DEFAULTS).
fn session_options(options: MySqlConnectOptions) -> MySqlConnectOptions {
    options
        .set_names(false)
        .timezone(None)
        .pipes_as_concat(false)
        .no_engine_substitution(false)
}

/// Run on every new connection. sqlx also always asks for CLIENT_IGNORE_SPACE
/// in the handshake, which adds IGNORE_SPACE to the session's sql_mode
/// (function names become reserved words): it is taken out again unless the
/// server's own sql_mode has it. The rest of the session sql_mode (including
/// what init_connect set) is left alone.
const SESSION_DEFAULTS: &str = "SET NAMES utf8mb4, sql_mode = IF( \
    FIND_IN_SET('IGNORE_SPACE', @@global.sql_mode), \
    @@session.sql_mode, \
    TRIM(BOTH ',' FROM REPLACE(CONCAT(',', @@session.sql_mode, ','), ',IGNORE_SPACE,', ',')))";

/// The name of the socket `ConnectionConfig::socket` expects.
pub fn socket_name(_port: u16) -> String {
    "mysql.sock".into()
}

async fn open_pool(config: &ConnectionConfig, mode: TlsMode) -> Result<MySqlPool, sqlx::Error> {
    let mut options = MySqlConnectOptions::new()
        .host(&config.host)
        .port(config.port)
        .username(&config.username)
        .password(&config.password);
    // Sin base, la conexion queda en el servidor y el explorador ofrece
    // todas sus bases como schemas (#105; ver current_schema).
    if !config.database.trim().is_empty() {
        options = options.database(config.database.trim());
    }
    if let Some(socket) = &config.socket {
        options = options.socket(socket);
    }
    let options = session_options(options);
    MySqlPoolOptions::new()
        .acquire_timeout(CONNECT_TIMEOUT)
        // Un ping antes de cada uso es un viaje mas al servidor en cada
        // lectura: solo si llevaba un rato sin usarse (pudo cortarse).
        .test_before_acquire(false)
        .before_acquire(|conn, meta| {
            Box::pin(async move {
                if meta.idle_for > PING_AFTER_IDLE {
                    conn.ping().await?;
                }
                Ok(true)
            })
        })
        .after_connect(|conn, _meta| {
            Box::pin(async move {
                Executor::execute(&mut *conn, SESSION_DEFAULTS).await?;
                Ok(())
            })
        })
        .connect_with(tls::apply(
            options,
            mode,
            config.ca_certificate_path.as_deref(),
        ))
        .await
}

/// Schemas every MySQL/MariaDB server has, skipped when picking a default
/// schema for a profile that doesn't name one.
const SYSTEM_SCHEMAS: [&str; 4] = ["information_schema", "mysql", "performance_schema", "sys"];

fn text_column(row: &MySqlRow, index: usize) -> Result<String, DriverError> {
    let bytes: Vec<u8> = row
        .try_get(index)
        .map_err(|error| DriverError::Query(error.to_string()))?;
    String::from_utf8(bytes).map_err(|error| DriverError::Query(error.to_string()))
}

/// Converts a raw cell (read as the bytes the text protocol returns) into a
/// `QueryValue`: `None` is a real `NULL`; UTF-8 bytes become the text as-is;
/// non-UTF-8 bytes (e.g. BLOB) become a stable `0x`-prefixed hex string, so
/// the grid always has something displayable without losing data.
fn mysql_cell_to_query_value(row: &MySqlRow, index: usize) -> Result<QueryValue, sqlx::Error> {
    let raw: Option<Vec<u8>> = row.try_get_unchecked(index)?;
    let vector = row.column(index).type_info().name() == "VECTOR";
    Ok(raw.map(|bytes| {
        if vector {
            if let Some(text) = vector_text(&bytes) {
                return text;
            }
        }
        match String::from_utf8(bytes) {
            Ok(text) => text,
            Err(error) => format!("0x{}", hex_encode(error.as_bytes())),
        }
    }))
}

/// A MySQL 9 `VECTOR` arrives as its float32 values, little-endian. It is
/// shown as `[1,2.5,3]`, the text `STRING_TO_VECTOR` reads back. The
/// published sqlx 0.8.6 rejects the column type (0xf2) before a row gets
/// here: this applies once a published release reads it (SQL_ENGINE §9).
fn vector_text(bytes: &[u8]) -> Option<String> {
    if bytes.len() % 4 != 0 {
        return None;
    }
    let values: Vec<String> = bytes
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]).to_string())
        .collect();
    Some(format!("[{}]", values.join(",")))
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// A single, unprepared statement executed via MySQL's simple query protocol
/// (`take_arguments` returning `None` is what tells sqlx not to prepare it),
/// which returns every value as text — the same generic-decode approach
/// `mysql_cell_to_query_value` relies on.
///
/// `sqlx::raw_sql` provides exactly this, but its `Execute` impl is generic
/// over every `Database`, and proving that holds inside a boxed
/// `dyn Future + Send` (as returned by `DbConnector::execute_query`) fails to
/// type-check ("implementation of `Executor` is not general enough" —
/// launchbadge/sqlx#3591, fixed upstream in sqlx 0.9 by a breaking change we
/// aren't pulling in yet). Implementing `Execute` ourselves, concretely for
/// `MySql` only, avoids the generic-over-`DB` impl that trips up that check.
struct RawStatement<'q>(&'q str);

impl<'q> sqlx::Execute<'q, sqlx::MySql> for RawStatement<'q> {
    fn sql(&self) -> &'q str {
        self.0
    }

    fn statement(&self) -> Option<&<sqlx::MySql as sqlx::Database>::Statement<'q>> {
        None
    }

    fn take_arguments(
        &mut self,
    ) -> Result<Option<<sqlx::MySql as sqlx::Database>::Arguments<'q>>, sqlx::error::BoxDynError>
    {
        Ok(None)
    }

    fn persistent(&self) -> bool {
        false
    }
}

/// MySQL error 1295, ER_UNSUPPORTED_PS: "This command is not supported in
/// the prepared statement protocol yet".
const ER_UNSUPPORTED_PS: u16 = 1295;

fn is_unsupported_in_prepared_protocol(error: &sqlx::Error) -> bool {
    matches!(error, sqlx::Error::Database(database_error)
        if database_error
            .try_downcast_ref::<MySqlDatabaseError>()
            .is_some_and(|mysql_error| mysql_error.number() == ER_UNSUPPORTED_PS))
}

fn mysql_error_to_result(error: sqlx::Error) -> QueryExecutionResult {
    if let sqlx::Error::Database(database_error) = &error {
        if let Some(mysql_error) = database_error.try_downcast_ref::<MySqlDatabaseError>() {
            return QueryExecutionResult::Error {
                message: mysql_error.message().into(),
                code: Some(mysql_error.number().to_string()),
                position: None,
            };
        }
    }

    QueryExecutionResult::Error {
        message: match error {
            sqlx::Error::PoolTimedOut | sqlx::Error::Io(_) => Message::key("query.unreachable"),
            other => other.to_string().into(),
        },
        code: None,
        position: None,
    }
}

#[async_trait]
impl DbConnector for MySqlConnector {
    async fn connect(config: &ConnectionConfig) -> Result<Self, DriverError> {
        // En Automatico, un fallo de negociacion TLS (no de login ni de red:
        // ver tls::is_tls_failure) se reintenta sin cifrar. El pool entero
        // queda con esas opciones, asi que las conexiones que abra despues
        // no vuelven a intentar TLS.
        // Por un tunel ya se comprobo que alguien responde.
        if config.socket.is_none() {
            probe_tcp(&config.host, config.port, CONNECT_TIMEOUT).await?;
        }
        let (pool, fell_back) = match open_pool(config, config.tls_mode).await {
            Ok(pool) => (pool, false),
            Err(error) if config.tls_mode == TlsMode::Auto && tls::is_tls_failure(&error) => {
                match open_pool(config, TlsMode::Disabled).await {
                    Ok(pool) => (pool, true),
                    Err(_) => return Err(tls::connection_error(error, config.tls_mode)),
                }
            }
            Err(error) => return Err(tls::connection_error(error, config.tls_mode)),
        };
        // Todo en la misma conexion, sin soltarla (volver al pool es un ping, y
        // mientras tanto se abriria otra) y sin preparar, que es otro viaje.
        let failed =
            |e: sqlx::Error| DriverError::connection(ConnectionErrorKind::Other, e.to_string());
        let mut conn = pool.acquire().await.map_err(failed)?;
        let row = Executor::fetch_one(&mut *conn, RawStatement("SELECT VERSION(), DATABASE()"))
            .await
            .map_err(failed)?;
        let raw_version = text_column(&row, 0)?;
        let selected = row
            .try_get_unchecked::<Option<Vec<u8>>, _>(1)
            .map_err(failed)?
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
        let tls = tls::read_status(&mut conn, fell_back).await;
        drop(conn);
        let version = version::ServerVersion::parse(&raw_version);
        Ok(Self {
            pool,
            consoles: ConsoleSessions::default(),
            spare: SpareSession::default(),
            capabilities: version.capabilities(),
            version,
            tls,
            selected,
        })
    }

    fn server(&self) -> ServerIdentity {
        self.version.identity()
    }

    fn tls_status(&self) -> TlsStatus {
        self.tls.clone()
    }

    async fn list_schemas(&self) -> Result<Vec<String>, DriverError> {
        let mut conn = acquire_for_catalog(&self.pool).await?;
        conn.fetch_all(RawStatement(
            "SELECT schema_name FROM information_schema.schemata ORDER BY schema_name",
        ))
        .await
        .map_err(|e| DriverError::Query(e.to_string()))?
        .into_iter()
        .map(|row| text_column(&row, 0))
        .collect()
    }

    async fn current_schema(&self) -> Result<String, DriverError> {
        if let Some(selected) = &self.selected {
            return Ok(selected.clone());
        }

        // Perfil sin base: se toma el primer schema de usuario, igual que
        // haria alguien abriendo el servidor por primera vez.
        let schemas = self.list_schemas().await?;
        Ok(schemas
            .iter()
            .find(|schema| !SYSTEM_SCHEMAS.contains(&schema.as_str()))
            .or_else(|| schemas.first())
            .cloned()
            .unwrap_or_else(|| "information_schema".to_string()))
    }

    async fn read_setting(&self, sql: &str) -> Result<Option<String>, DriverError> {
        let failed = |e: sqlx::Error| DriverError::Query(e.to_string());
        let row = self
            .pool
            .fetch_one(RawStatement(sql))
            .await
            .map_err(failed)?;
        let value: Option<Vec<u8>> = row.try_get_unchecked(0).map_err(failed)?;
        Ok(value.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()))
    }

    async fn list_names(&self) -> Result<Vec<NamedObject>, DriverError> {
        introspect::list_names(&self.pool).await
    }

    async fn introspect_schema(&self, schema: &str) -> Result<SchemaObjects, DriverError> {
        let mut objects =
            introspect::introspect_schema(&self.pool, schema, self.capabilities).await?;
        if self.version.is_below_compatibility_floor() {
            objects.warnings.insert(
                0,
                Message::key("introspect.belowCompatibilityFloor")
                    .with("version", self.version.display())
                    .with("floor", self.version.compatibility_floor()),
            );
        }
        Ok(objects)
    }

    async fn table_definition(&self, schema: &str, table: &str) -> Result<String, DriverError> {
        // Los identificadores no se pueden bindear como parametros (solo
        // valores); se escapan a mano (backtick duplicado, la convencion de
        // MySQL) e interpolan en el SQL en vez de bindearlos.
        let sql = format!(
            "SHOW CREATE TABLE `{}`.`{}`",
            schema.replace('`', "``"),
            table.replace('`', "``")
        );

        let row = sqlx::query(&sql)
            .fetch_one(&self.pool)
            .await
            .map_err(|e| DriverError::Query(e.to_string()))?;

        text_column(&row, 1)
    }

    // Matches the `Pin<Box<dyn Future>>` shape the trait declares (see the
    // doc comment on `DbConnector::execute_query` for why this isn't `async
    // fn`/`#[async_trait]` like the other methods).
    fn stream_query<'a>(
        &'a self,
        sql: &'a str,
        session: Option<u64>,
        sink: &'a mut dyn RowSink,
        cancel: &'a QueryCancel,
    ) -> Pin<Box<dyn Future<Output = Result<u64, Message>> + Send + 'a>> {
        Box::pin(self.run_stream(sql, session, sink, cancel))
    }

    fn execute_script<'a>(
        &'a self,
        statements: &'a [String],
    ) -> Pin<Box<dyn Future<Output = Result<(), ScriptError>> + Send + 'a>> {
        Box::pin(async move {
            let failed = |at, error| ScriptError::from_result(at, mysql_error_to_result(error));
            // Fuera del pool: lo que cambie en la sesion se va con ella.
            let mut conn = acquire(&self.pool)
                .await
                .map_err(|error| failed(None, error))?
                .detach();
            let wait = format!(
                "SET SESSION lock_wait_timeout = {}",
                SCRIPT_LOCK_TIMEOUT_SECONDS
            );
            Executor::execute(&mut conn, RawStatement(&wait))
                .await
                .map_err(|error| failed(None, error))?;
            for (index, sql) in statements.iter().enumerate() {
                Executor::execute(&mut conn, RawStatement(sql))
                    .await
                    .map_err(|error| failed(Some(index), error))?;
            }
            let _ = conn.close().await;
            Ok(())
        })
    }

    fn execute_in_transaction<'a>(
        &'a self,
        statements: &'a [TransactionStatement],
    ) -> Pin<Box<dyn Future<Output = Result<u64, TransactionError>> + Send + 'a>> {
        Box::pin(async move {
            let failed = |error| TransactionError::from_result(None, mysql_error_to_result(error));
            let mut conn = acquire(&self.pool).await.map_err(failed)?;
            let mut tx = conn.begin().await.map_err(failed)?;
            let mut total = 0;
            for batch in transaction_batches(statements) {
                let mut affected = Vec::with_capacity(batch.len);
                let mut failure = None;
                {
                    let mut answers = Executor::fetch_many(&mut *tx, RawStatement(&batch.sql));
                    loop {
                        match answers.try_next().await {
                            Ok(Some(Either::Left(done))) => affected.push(done.rows_affected()),
                            Ok(Some(Either::Right(_))) => {}
                            Ok(None) => break,
                            Err(error) => {
                                failure = Some(TransactionError::from_result(
                                    None,
                                    mysql_error_to_result(error),
                                ));
                                break;
                            }
                        }
                    }
                }
                match batch.check(statements, &affected, failure) {
                    Ok(rows) => total += rows,
                    Err(error) => {
                        let _ = tx.rollback().await;
                        return Err(error);
                    }
                }
            }
            tx.commit().await.map_err(|error| {
                TransactionError::from_result(None, mysql_error_to_result(error))
            })?;
            Ok(total)
        })
    }

    fn execute_query<'a>(
        &'a self,
        sql: &'a str,
        options: QueryExecutionOptions,
    ) -> Pin<Box<dyn Future<Output = QueryExecutionResult> + Send + 'a>> {
        Box::pin(self.run_query(sql, options, None))
    }

    fn execute_query_cancellable<'a>(
        &'a self,
        sql: &'a str,
        options: QueryExecutionOptions,
        cancel: &'a QueryCancel,
    ) -> Pin<Box<dyn Future<Output = QueryExecutionResult> + Send + 'a>> {
        Box::pin(self.run_query(sql, options, Some(cancel)))
    }

    async fn cancel_query(&self, cancel: &QueryCancel) -> Result<(), DriverError> {
        if cancel.request().is_none() {
            return Ok(());
        }
        // Con el servidor lleno no habria con que cancelar: la sesion de
        // repuesto ya esta abierta. Si no sirve, se pide otra.
        if self.pool.num_idle() == 0 {
            let sent = self
                .spare
                .spend(CANCEL_WITH_SPARE, async |console| {
                    // Pudo terminar mientras se esperaba el repuesto, y esa
                    // conexion ya corre otra.
                    let Some(target) = cancel.interrupt().await else {
                        return Ok(());
                    };
                    let kill = format!("KILL QUERY {}", target.backend_id);
                    let sent = console.connection.execute(RawStatement(&kill)).await;
                    sent.map(|_| ())
                })
                .await;
            self.spare
                .refill(CONNECT_TIMEOUT, new_console(self.pool.clone()));
            if sent {
                return Ok(());
            }
        }
        let failed = |error: sqlx::Error| DriverError::Query(error.to_string());
        let mut conn = acquire(&self.pool).await.map_err(failed)?;
        // Lo mismo tras esperar una del pool.
        let Some(target) = cancel.interrupt().await else {
            return Ok(());
        };
        let kill = format!("KILL QUERY {}", target.backend_id);
        Executor::execute(&mut *conn, RawStatement(&kill))
            .await
            .map(|_| ())
            .map_err(failed)
    }

    fn execute_isolated<'a>(
        &'a self,
        sql: &'a str,
        access: IsolatedAccess,
        options: QueryExecutionOptions,
        cancel: &'a QueryCancel,
    ) -> Pin<Box<dyn Future<Output = QueryExecutionResult> + Send + 'a>> {
        Box::pin(async move {
            // Fuera del pool: nunca vuelve a el, y soltarla la cierra.
            let mut conn = match acquire(&self.pool).await {
                Ok(conn) => conn.detach(),
                Err(error) => return mysql_error_to_result(error),
            };
            if access == IsolatedAccess::ReadOnly {
                if let Err(error) =
                    Executor::execute(&mut conn, RawStatement("START TRANSACTION READ ONLY")).await
                {
                    return mysql_error_to_result(error);
                }
            }
            match sqlx::query_scalar::<_, u64>("SELECT CONNECTION_ID()")
                .fetch_one(&mut conn)
                .await
            {
                Ok(id) if !cancel.begin(id) => return cancelled_before_start(),
                Ok(_) => {}
                Err(error) => return mysql_error_to_result(error),
            }
            // Una modificacion se lee hasta el final: cortar el envio de un
            // RETURNING antes de su commit la desharia.
            let drain = match access {
                IsolatedAccess::ReadOnly => MAX_ROWS_TO_DRAIN,
                IsolatedAccess::ReadWrite => usize::MAX,
            };
            let outcome = execute_on_connection(&mut conn, sql, options, drain, Some(cancel)).await;
            cancel.end().await;
            // Cerrar termina la sesion y, con ella, la transaccion. Con filas
            // sin leer, soltar el socket corta el envio.
            if outcome.connection_reusable {
                let _ = conn.close().await;
            }
            sent_result(outcome.result, access)
        })
    }

    fn console_epoch(&self, session: u64) -> u64 {
        self.consoles.epoch(session)
    }

    fn warm_session(&self) {
        self.spare
            .refill(CONNECT_TIMEOUT, new_console(self.pool.clone()));
    }

    fn close_console(&self, session: u64) {
        self.consoles.close(session);
    }

    fn in_transaction<'a>(
        &'a self,
        session: u64,
    ) -> Pin<Box<dyn Future<Output = Result<bool, DriverError>> + Send + 'a>> {
        Box::pin(self.probe_transaction(session))
    }
}

impl MySqlConnector {
    async fn run_stream(
        &self,
        sql: &str,
        session: Option<u64>,
        sink: &mut dyn RowSink,
        cancel: &QueryCancel,
    ) -> Result<u64, Message> {
        let count = if let Some(id) = session {
            let owner = self.consoles.session(id);
            let mut console = cancel
                .unless_requested(self.open_console(&owner))
                .await
                .ok_or_else(|| Message::key("query.cancelledBeforeStart"))?
                .map_err(read_failed)?;
            let Console {
                server_id,
                connection: conn,
            } = console.connection();
            let (outcome, clean) = self
                .stream_rows(conn, *server_id, sql, sink, cancel, true)
                .await;
            let alive = clean && (outcome.is_ok() || conn.ping().await.is_ok());
            if !alive {
                console.discard();
            }
            outcome?
        } else {
            let mut conn = acquire(&self.pool).await.map_err(read_failed)?.detach();
            Executor::execute(&mut conn, RawStatement("START TRANSACTION READ ONLY"))
                .await
                .map_err(read_failed)?;
            let server_id = sqlx::query_scalar::<_, u64>("SELECT CONNECTION_ID()")
                .fetch_one(&mut conn)
                .await
                .map_err(read_failed)?;
            // Propia: soltarla la cierra.
            let (outcome, _) = self
                .stream_rows(&mut conn, server_id, sql, sink, cancel, false)
                .await;
            outcome?
        };
        // Pudo llegar con la ultima fila ya leida: lo cancelado nunca reemplaza
        // el destino.
        if cancel.is_requested() {
            return Err(Message::key("query.cancelled"));
        }
        sink.finish()?;
        Ok(count)
    }

    /// `read_rows`, que se puede cancelar desde que se prepara: una tabla
    /// bloqueada ya espera ahi.
    async fn stream_rows(
        &self,
        conn: &mut MySqlConnection,
        server_id: u64,
        sql: &str,
        sink: &mut dyn RowSink,
        cancel: &QueryCancel,
        in_session: bool,
    ) -> (Result<u64, Message>, bool) {
        if !cancel.begin(server_id) {
            return (Err(Message::key("query.cancelledBeforeStart")), true);
        }
        let (outcome, clean) = self.read_rows(conn, sql, sink, cancel, in_session).await;
        // Con filas sin leer se cierra: nada que esperar.
        let settled = if clean {
            settle(conn, cancel).await
        } else {
            cancel.end().await
        };
        (outcome, clean && settled)
    }

    /// Las filas de `sql` a `sink`, y si la conexion queda sin nada por leer.
    /// Al cancelar o si `sink` falla, el servidor deja de mandar y se termina
    /// de leer lo que ya venia: cerrar la conexion perderia la transaccion.
    async fn read_rows(
        &self,
        conn: &mut MySqlConnection,
        sql: &str,
        sink: &mut dyn RowSink,
        cancel: &QueryCancel,
        in_session: bool,
    ) -> (Result<u64, Message>, bool) {
        let describe = match conn.describe(sql).await {
            Ok(describe) => describe,
            Err(error) => return (Err(stopped_or(error, cancel)), true),
        };
        let columns: Vec<QueryColumn> = describe
            .columns()
            .iter()
            .enumerate()
            .map(|(index, column)| QueryColumn {
                name: column.name().to_string(),
                data_type: column.type_info().name().to_string(),
                nullable: describe.nullable(index),
            })
            .collect();
        if columns.is_empty() {
            return (Err(Message::key("export.noRows")), true);
        }
        if let Err(error) = sink.begin(&columns) {
            return (Err(error), true);
        }
        // Se pudo cancelar mientras se preparaba.
        if cancel.is_requested() {
            return (Err(Message::key("query.cancelledBeforeStart")), true);
        }

        let mut count = 0u64;
        let mut values: Vec<QueryValue> = Vec::with_capacity(columns.len());
        let mut failure: Option<Message> = None;
        let mut stop = StreamStop::new(in_session);
        let mut stream = Executor::fetch(&mut *conn, RawStatement(sql));
        let clean = loop {
            let row = match stop.next(cancel, stream.try_next()).await {
                None => break false,
                Some(Ok(Some(row))) => row,
                Some(Ok(None)) => break true,
                Some(Err(error)) => {
                    let clean = ends_cleanly(&error);
                    failure.get_or_insert_with(|| stopped_or(error, cancel));
                    break clean;
                }
            };
            if cancel.is_requested() {
                stop.stop();
            }
            if stop.is_stopping() {
                continue;
            }
            values.clear();
            let written = (0..columns.len())
                .try_for_each(|index| {
                    values.push(mysql_cell_to_query_value(&row, index).map_err(read_failed)?);
                    Ok(())
                })
                .and_then(|()| sink.row(&values));
            match written {
                Ok(()) => count += 1,
                Err(error) => {
                    failure = Some(error);
                    stop.stop();
                    StreamStop::in_time(self.cancel_query(cancel)).await;
                }
            }
        };
        drop(stream);
        // Cortado sin un error del servidor: no estan todas las filas.
        if !clean {
            failure.get_or_insert_with(|| Message::key("query.cancelled"));
        }
        (failure.map_or(Ok(count), Err), clean)
    }

    async fn run_query(
        &self,
        sql: &str,
        options: QueryExecutionOptions,
        cancel: Option<&QueryCancel>,
    ) -> QueryExecutionResult {
        let session = self.consoles.session(options.session);
        let turn = self.open_console(&session);
        let console = match cancel {
            Some(cancel) => cancel.unless_requested(turn).await,
            None => Some(turn.await),
        };
        let mut console = match console {
            None => return cancelled_before_start(),
            Some(Ok(console)) => console,
            Some(Err(error)) => return mysql_error_to_result(error),
        };
        let Console {
            server_id,
            connection: conn,
        } = console.connection();

        // Cancelar interrumpe la conexion desde otra (ver QueryCancel). Si ya
        // se cancelo mientras se esperaba una conexion, ni se empieza.
        if let Some(cancel) = cancel {
            if !cancel.begin(*server_id) {
                return cancelled_before_start();
            }
        }

        let outcome = execute_on_connection(conn, sql, options, MAX_ROWS_TO_DRAIN, cancel).await;
        let settled = match cancel {
            Some(cancel) => settle(conn, cancel).await,
            None => true,
        };
        // Seguir usandola obligaria a leer (y tirar) todo lo que el servidor
        // todavia tenga para mandar — ver MAX_ROWS_TO_DRAIN — o ya no
        // responde. Cerrar el socket corta el envio en seco; la siguiente
        // sentencia abre otra sesion.
        let lost = matches!(outcome.result, QueryExecutionResult::Error { .. })
            && conn.ping().await.is_err();
        if !outcome.connection_reusable || !settled || lost {
            console.discard();
        }
        outcome.result
    }

    async fn open_console<'a>(
        &self,
        session: &'a ConsoleConnection<Console>,
    ) -> Result<khipu_driver_core::ConsoleGuard<'a, Console>, sqlx::Error> {
        session
            .lock(async || {
                let spare = self
                    .spare
                    .take_alive(PING_AFTER_IDLE, CONNECT_TIMEOUT, async |console| {
                        console.connection.ping().await
                    })
                    .await;
                let console = match spare {
                    Some(console) => console,
                    None => new_console(self.pool.clone()).await?,
                };
                self.spare
                    .refill(CONNECT_TIMEOUT, new_console(self.pool.clone()));
                Ok(console)
            })
            .await
    }

    /// Sin una variable de servidor comun a MySQL y MariaDB: un `SAVEPOINT`
    /// fuera de una transaccion no deja nada, asi que soltarlo falla (1305);
    /// dentro de una, sigue ahi.
    async fn probe_transaction(&self, session: u64) -> Result<bool, DriverError> {
        let Some(session) = self.consoles.existing(session) else {
            return Ok(false);
        };
        if session.epoch() % 2 == 0 {
            return Ok(false);
        }
        let failed = |error: sqlx::Error| DriverError::Query(error.to_string());
        let mut console = self.open_console(&session).await.map_err(failed)?;
        let conn = &mut console.connection().connection;
        Executor::execute(&mut *conn, RawStatement("SAVEPOINT rowly_probe"))
            .await
            .map_err(failed)?;
        match Executor::execute(&mut *conn, RawStatement("RELEASE SAVEPOINT rowly_probe")).await {
            Ok(_) => Ok(true),
            Err(sqlx::Error::Database(error))
                if error
                    .try_downcast_ref::<MySqlDatabaseError>()
                    .is_some_and(|error| error.number() == 1305) =>
            {
                Ok(false)
            }
            Err(error) => Err(failed(error)),
        }
    }
}

/// A connection from the pool, or why not if the server is gone
/// (`unless_refused`).
async fn acquire(pool: &MySqlPool) -> Result<PoolConnection<MySql>, sqlx::Error> {
    let refusal = || {
        let options = pool.connect_options();
        async move {
            let connection = match options.connect().await {
                Ok(connection) => connection,
                Err(sqlx::Error::Io(error))
                    if error.kind() == std::io::ErrorKind::ConnectionRefused =>
                {
                    return Some(error);
                }
                Err(_) => return None,
            };
            let _ = connection.close().await;
            None
        }
    };
    unless_refused(refusal, pool.acquire())
        .await
        .unwrap_or_else(|error| Err(error.into()))
}

/// The connection for a catalog read, or the cause the app can explain.
async fn acquire_for_catalog(pool: &MySqlPool) -> Result<PoolConnection<MySql>, DriverError> {
    acquire(pool).await.map_err(|error| match error {
        sqlx::Error::Io(error) if error.kind() == std::io::ErrorKind::ConnectionRefused => {
            DriverError::connection(ConnectionErrorKind::Refused, error.to_string())
        }
        error => DriverError::Query(error.to_string()),
    })
}

async fn new_console(pool: MySqlPool) -> Result<Console, sqlx::Error> {
    let mut connection = acquire(&pool).await?.detach();
    // Una sola vez, al abrir: no cambia mientras viva la conexion.
    let server_id = connection
        .fetch_one(RawStatement("SELECT CONNECTION_ID()"))
        .await?
        .try_get_unchecked(0)?;
    Ok(Console {
        server_id,
        connection,
    })
}

/// El error de una lectura que se pidio cancelar, si el servidor la corto por
/// eso: cualquier otro se dice tal cual.
fn stopped_or(error: sqlx::Error, cancel: &QueryCancel) -> Message {
    if cancel.is_requested() && ends_cleanly(&error) {
        Message::key("query.cancelled")
    } else {
        read_failed(error)
    }
}

fn read_failed(error: sqlx::Error) -> Message {
    match mysql_error_to_result(error) {
        QueryExecutionResult::Error { message, .. } => message,
        _ => Message::key("export.readFailed"),
    }
}

/// Termina `cancel` y espera a que lo que se haya mandado para interrumpir esta
/// conexion ya no pueda dar en la sentencia siguiente. `false`: no se sabe, y no
/// se reutiliza.
async fn settle(conn: &mut MySqlConnection, cancel: &QueryCancel) -> bool {
    let settled = cancel.end().await;
    if settled && cancel.is_requested() {
        // La recoge el servidor aqui, si llego con la sentencia ya terminada.
        let _ = conn.ping().await;
    }
    settled
}

fn cancelled_before_start() -> QueryExecutionResult {
    QueryExecutionResult::Error {
        message: Message::key("query.cancelledBeforeStart"),
        code: None,
        position: None,
    }
}

/// Rows past `max_rows` that are still read (and discarded) so the console
/// connection can run the next statement. MySQL can't stop sending a
/// result set midway: whatever isn't read here, the next
/// statement would have to read first. Without a
/// bound, a `SELECT * FROM big_table` that shows 500 rows downloads the
/// whole table in the background, and a few of those in a row starve the
/// console — every later query, even `SELECT 1`, waits behind it. Past this
/// bound the connection is closed instead, and the session with it (see
/// `ExecutionOutcome::connection_reusable`).
const MAX_ROWS_TO_DRAIN: usize = 1000;

/// Un error que manda el servidor (entre ellos, el de cancelar) termina el
/// resultado: no quedan filas sin leer y la sesion, con su transaccion y sus
/// temporales, sigue. Si ademas cerro la conexion, lo detecta el `ping`.
fn ends_cleanly(error: &sqlx::Error) -> bool {
    matches!(error, sqlx::Error::Database(_))
}

struct ExecutionOutcome {
    result: QueryExecutionResult,
    /// `false` when the connection still has unread rows pending (or its
    /// session state couldn't be restored) and must be closed.
    connection_reusable: bool,
}

impl From<QueryExecutionResult> for ExecutionOutcome {
    fn from(result: QueryExecutionResult) -> Self {
        Self {
            result,
            connection_reusable: true,
        }
    }
}

async fn execute_on_connection(
    conn: &mut MySqlConnection,
    sql: &str,
    options: QueryExecutionOptions,
    drain: usize,
    cancel: Option<&QueryCancel>,
) -> ExecutionOutcome {
    let start = Instant::now();
    // Cancelar entre dos sentencias de las que preparan la lectura no interrumpe
    // nada: lo que falta no se manda.
    let cancelled = || cancel.is_some_and(QueryCancel::is_requested);

    if options.limited_read {
        return read_result_set(conn, sql, None, options, drain, start).await;
    }

    match statement_shape(sql) {
        StatementShape::Command => {
            return run_without_columns(conn, sql, options, drain, start).await;
        }
        // Sin tocar `sql_select_limit`: ademas de los viajes, el SET borraba los
        // avisos que pide SHOW WARNINGS. Se lee entero, que es corto.
        StatementShape::Listing => {
            return read_result_set(conn, sql, None, options, usize::MAX, start).await;
        }
        StatementShape::Unknown => {}
    }

    // describe() prepara la sentencia para saber si devuelve columnas. MySQL
    // no deja preparar algunas (CREATE TRIGGER/PROCEDURE/FUNCTION/EVENT, entre
    // otras: ER_UNSUPPORTED_PS); ninguna de esas devuelve filas, asi que van
    // directo por el camino de comandos, que no usa el protocolo preparado.
    let describe = match conn.describe(sql).await {
        Ok(describe) => Some(describe),
        Err(error) if is_unsupported_in_prepared_protocol(&error) => None,
        Err(error) => return mysql_error_to_result(error).into(),
    };

    if cancelled() {
        return cancelled_before_start().into();
    }

    let Some(describe) = describe.filter(|describe| !describe.columns().is_empty()) else {
        return run_without_columns(conn, sql, options, drain, start).await;
    };

    // El servidor deja de producir filas en max_rows + 1 (la extra es solo
    // para saber si hubo truncado) en vez de mandar la tabla entera: es lo
    // mismo que hace Connector/J con setMaxRows. Solo afecta al SELECT de
    // nivel superior — no a subconsultas ni a INSERT ... SELECT — y un LIMIT
    // explicito en la consulta tiene prioridad sobre esto. Si el SET falla
    // (un servidor que no lo soporte) la consulta corre igual y la cota de
    // MAX_ROWS_TO_DRAIN sigue protegiendo el pool.
    let select_limit_set = Executor::execute(
        &mut *conn,
        RawStatement(&format!(
            "SET SESSION sql_select_limit = {}",
            options.max_rows + 1
        )),
    )
    .await
    .is_ok();

    let mut outcome = if cancelled() {
        cancelled_before_start().into()
    } else {
        let columns = Some(described_columns(&describe));
        read_result_set(conn, sql, columns, options, drain, start).await
    };

    // La sesion sigue: la sentencia siguiente no puede quedar limitada a
    // estas filas. Si no se pudo restaurar, no se reutiliza.
    if select_limit_set && outcome.connection_reusable {
        let restored = Executor::execute(
            &mut *conn,
            RawStatement("SET SESSION sql_select_limit = DEFAULT"),
        )
        .await
        .is_ok();
        outcome.connection_reusable = restored;
    }

    outcome
}

/// Una sentencia de la que PREPARE no dio columnas: DML y DDL, pero tambien
/// las que devuelven filas sin que el servidor las describa al prepararlas
/// (CALL con un SELECT dentro, SHOW CREATE ...). Se leen las filas que llegan:
/// con ellas es un resultado (las columnas salen de la primera fila, y de
/// varios conjuntos se muestra el primero); sin ellas, un comando.
async fn run_without_columns(
    conn: &mut MySqlConnection,
    sql: &str,
    options: QueryExecutionOptions,
    drain: usize,
    start: Instant,
) -> ExecutionOutcome {
    let mut stream = Executor::fetch_many(&mut *conn, RawStatement(sql));
    let mut columns: Option<Vec<QueryColumn>> = None;
    let mut rows: Vec<QueryRow> = Vec::new();
    let mut bytes = 0;
    let mut affected_rows = 0;
    let mut first_set_done = false;
    let mut truncated = false;
    let mut discarded = 0;
    let mut stream_finished = false;
    loop {
        let item = match stream.try_next().await {
            Ok(Some(item)) => item,
            Ok(None) => {
                stream_finished = true;
                break;
            }
            Err(error) => {
                return ExecutionOutcome {
                    connection_reusable: ends_cleanly(&error),
                    result: mysql_error_to_result(error),
                };
            }
        };
        match item {
            sqlx::Either::Left(done) => {
                affected_rows += done.rows_affected();
                first_set_done = columns.is_some();
            }
            sqlx::Either::Right(_) if first_set_done => {}
            sqlx::Either::Right(row) => {
                let columns = columns.get_or_insert_with(|| row_columns(&row));
                if truncated || rows.len() >= options.max_rows {
                    truncated = true;
                    discarded += 1;
                    if discarded > drain {
                        break;
                    }
                    continue;
                }
                let mut query_row = Vec::with_capacity(columns.len());
                for index in 0..columns.len() {
                    match mysql_cell_to_query_value(&row, index) {
                        Ok(value) => query_row.push(value),
                        Err(error) => {
                            return ExecutionOutcome {
                                result: mysql_error_to_result(error),
                                connection_reusable: false,
                            };
                        }
                    }
                }
                let size = row_bytes(&query_row);
                if !options.fits(rows.len(), bytes, size) {
                    truncated = true;
                    discarded += 1;
                    continue;
                }
                bytes += size;
                rows.push(query_row);
            }
        }
    }
    drop(stream);

    let execution_time_ms = start.elapsed().as_millis() as u64;
    let result = match columns {
        Some(columns) => QueryExecutionResult::ResultSet {
            row_count: rows.len() as u64,
            columns,
            rows,
            execution_time_ms,
            truncated,
        },
        None => QueryExecutionResult::Command {
            affected_rows,
            execution_time_ms,
        },
    };
    ExecutionOutcome {
        result,
        connection_reusable: stream_finished,
    }
}

fn described_columns(describe: &sqlx::Describe<sqlx::MySql>) -> Vec<QueryColumn> {
    describe
        .columns()
        .iter()
        .enumerate()
        .map(|(index, column)| QueryColumn {
            name: column.name().to_string(),
            data_type: column.type_info().name().to_string(),
            nullable: describe.nullable(index),
        })
        .collect()
}

fn row_columns(row: &MySqlRow) -> Vec<QueryColumn> {
    row.columns()
        .iter()
        .map(|column| QueryColumn {
            name: column.name().to_string(),
            data_type: column.type_info().name().to_string(),
            nullable: None,
        })
        .collect()
}

/// `columns` son las que ya se conocen; sin ellas salen de la primera fila.
async fn read_result_set(
    conn: &mut MySqlConnection,
    sql: &str,
    mut columns: Option<Vec<QueryColumn>>,
    options: QueryExecutionOptions,
    drain: usize,
    start: Instant,
) -> ExecutionOutcome {
    let mut stream = Executor::fetch(&mut *conn, RawStatement(sql));
    let mut rows: Vec<QueryRow> = Vec::new();
    let mut bytes = 0;
    let mut truncated = false;
    let mut discarded = 0;
    let mut stream_finished = false;
    loop {
        let row = match stream.try_next().await {
            Ok(Some(row)) => row,
            Ok(None) => {
                stream_finished = true;
                break;
            }
            Err(error) => {
                return ExecutionOutcome {
                    connection_reusable: ends_cleanly(&error),
                    result: mysql_error_to_result(error),
                };
            }
        };

        let columns = columns.get_or_insert_with(|| row_columns(&row));
        if truncated || rows.len() >= options.max_rows {
            truncated = true;
            discarded += 1;
            if discarded > drain {
                break;
            }
            continue;
        }

        let mut query_row = Vec::with_capacity(columns.len());
        for index in 0..columns.len() {
            match mysql_cell_to_query_value(&row, index) {
                Ok(value) => query_row.push(value),
                Err(error) => {
                    return ExecutionOutcome {
                        result: mysql_error_to_result(error),
                        connection_reusable: false,
                    };
                }
            }
        }
        let size = row_bytes(&query_row);
        if !options.fits(rows.len(), bytes, size) {
            truncated = true;
            discarded += 1;
            continue;
        }
        bytes += size;
        rows.push(query_row);
    }
    drop(stream);
    let execution_time_ms = start.elapsed().as_millis() as u64;

    // Sin filas no llegan las columnas: ahi si se preguntan.
    let columns = match columns {
        Some(columns) => columns,
        None => match conn.describe(sql).await {
            Ok(describe) => described_columns(&describe),
            // SHOW WARNINGS sin avisos: no se deja preparar y no hay columnas.
            Err(error) if is_unsupported_in_prepared_protocol(&error) => {
                return QueryExecutionResult::Command {
                    affected_rows: 0,
                    execution_time_ms,
                }
                .into();
            }
            Err(error) => return mysql_error_to_result(error).into(),
        },
    };

    ExecutionOutcome {
        result: QueryExecutionResult::ResultSet {
            row_count: rows.len() as u64,
            columns,
            rows,
            execution_time_ms,
            truncated,
        },
        connection_reusable: stream_finished,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_vector_reads_as_the_text_string_to_vector_accepts() {
        let bytes: Vec<u8> = [1.0f32, 2.5, -3.0]
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect();
        assert_eq!(vector_text(&bytes).as_deref(), Some("[1,2.5,-3]"));
        assert_eq!(vector_text(&[]).as_deref(), Some("[]"));
        assert_eq!(vector_text(&[1, 2, 3]), None);
    }
}
