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
use sqlx::pool::PoolConnection;
use sqlx::postgres::{
    PgColumn, PgConnectOptions, PgConnection, PgDatabaseError, PgErrorPosition, PgPoolOptions,
};
use sqlx::{
    Column, ConnectOptions, Connection, Either, Executor, PgPool, Postgres, Row, Statement,
    TypeInfo,
};
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::time::{Duration, Instant};

/// La conexion de la consola con su id en el servidor.
struct Console {
    backend_id: i32,
    connection: PgConnection,
}

pub struct PostgresConnector {
    pool: PgPool,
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
    /// `current_schema()` and `current_database()` of a new session.
    schema: Option<String>,
    database: String,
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

/// sqlx sends `TimeZone=UTC` in the startup packet, and a client setting
/// outranks postgresql.conf and `ALTER DATABASE/ROLE ... SET timezone`, so
/// timestamptz values and now() came out in UTC whatever the server says.
/// The session is put back on the server's zone, like psql: the most
/// specific database/role setting (role+database, role, database), else
/// the server's configured zone (`log_timezone`, which initdb sets to the
/// same zone and a client can't override).
const RESTORE_SERVER_TIME_ZONE: &str = "\
    SELECT set_config('TimeZone', COALESCE(( \
        SELECT substring(config FROM position('=' IN config) + 1) \
        FROM pg_db_role_setting setting, unnest(setting.setconfig) config \
        WHERE config ILIKE 'timezone=%' \
          AND setting.setrole IN (0, (SELECT oid FROM pg_roles WHERE rolname = current_user)) \
          AND setting.setdatabase IN (0, (SELECT oid FROM pg_database WHERE datname = current_database())) \
        ORDER BY setting.setrole <> 0 AND setting.setdatabase <> 0 DESC, setting.setrole <> 0 DESC \
        LIMIT 1 \
    ), current_setting('log_timezone')), false)";

/// The database a profile without one opens (#105): the one every server
/// creates, from which the explorer lists and switches to the others.
const DEFAULT_DATABASE: &str = "postgres";

/// The name of the socket `ConnectionConfig::socket` expects.
pub fn socket_name(port: u16) -> String {
    format!(".s.PGSQL.{port}")
}

async fn open_pool(config: &ConnectionConfig, mode: TlsMode) -> Result<PgPool, sqlx::Error> {
    let database = match config.database.trim() {
        "" => DEFAULT_DATABASE,
        name => name,
    };
    let mut options = PgConnectOptions::new()
        .host(&config.host)
        .port(config.port)
        .username(&config.username)
        .password(&config.password)
        .database(database);
    // El protocolo pide la carpeta; el nombre lo pone el puerto (socket_name).
    if let Some(dir) = config.socket.as_deref().and_then(Path::parent) {
        options = options.socket(dir);
    }
    PgPoolOptions::new()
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
                // A server without these catalogs (a Postgres-compatible
                // one) keeps sqlx's UTC rather than refusing to connect.
                let _ = Executor::execute(&mut *conn, RawStatement(RESTORE_SERVER_TIME_ZONE)).await;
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

/// A single, unprepared statement executed via Postgres's simple query
/// protocol (`take_arguments` returning `None` tells sqlx not to prepare
/// it), which returns every value in text format. `sqlx::raw_sql` provides
/// this too, but calling it inside the boxed `dyn Future` that
/// `DbConnector::execute_query` returns fails to type-check
/// ("implementation of `Executor` is not general enough" —
/// launchbadge/sqlx#3591, fixed upstream only in sqlx 0.9, which this
/// workspace isn't on yet) because `RawSql`'s `Execute` impl is generic over
/// every `Database`. Implementing `Execute` ourselves, concretely for
/// `Postgres` only, avoids that.
struct RawStatement<'q>(&'q str);

impl<'q> sqlx::Execute<'q, sqlx::Postgres> for RawStatement<'q> {
    fn sql(&self) -> &'q str {
        self.0
    }

    fn statement(&self) -> Option<&<sqlx::Postgres as sqlx::Database>::Statement<'q>> {
        None
    }

    fn take_arguments(
        &mut self,
    ) -> Result<Option<<sqlx::Postgres as sqlx::Database>::Arguments<'q>>, sqlx::error::BoxDynError>
    {
        Ok(None)
    }

    fn persistent(&self) -> bool {
        false
    }
}

fn postgres_error_to_result(error: sqlx::Error) -> QueryExecutionResult {
    if let sqlx::Error::Database(database_error) = &error {
        if let Some(pg_error) = database_error.try_downcast_ref::<PgDatabaseError>() {
            let position = match pg_error.position() {
                Some(PgErrorPosition::Original(position)) => Some(position as u64),
                _ => None,
            };
            // "Otros objetos dependen de el": el detalle dice cuales.
            let message = match pg_error.detail() {
                Some(detail) if pg_error.code() == "2BP01" => {
                    format!("{}\n{detail}", pg_error.message())
                }
                _ => pg_error.message().to_string(),
            };
            return QueryExecutionResult::Error {
                message: message.into(),
                code: Some(pg_error.code().to_string()),
                position,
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
impl DbConnector for PostgresConnector {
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
        let row = Executor::fetch_one(
            &mut *conn,
            RawStatement(
                "SELECT current_setting('server_version_num'), current_schema()::text, \
                 current_database()::text",
            ),
        )
        .await
        .map_err(failed)?;
        let raw_version: String = row.try_get(0).map_err(failed)?;
        let schema = row.try_get(1).map_err(failed)?;
        let database = row.try_get(2).map_err(failed)?;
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
            schema,
            database,
        })
    }

    fn server(&self) -> ServerIdentity {
        self.version.identity()
    }

    fn tls_status(&self) -> TlsStatus {
        self.tls.clone()
    }

    // pg_namespace en vez de information_schema.schemata, que solo lista
    // los schemas de los que el rol es dueño. Se ocultan los internos de
    // TOAST y los temporales de cada sesion, y los que el rol no puede usar.
    async fn list_schemas(&self) -> Result<Vec<String>, DriverError> {
        let mut conn = acquire_for_catalog(&self.pool).await?;
        sqlx::query_scalar(
            "SELECT nspname::text FROM pg_namespace \
             WHERE nspname NOT LIKE 'pg\\_toast%' AND nspname NOT LIKE 'pg\\_temp\\_%' \
               AND has_schema_privilege(oid, 'USAGE') \
             ORDER BY nspname",
        )
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| DriverError::Query(e.to_string()))
    }

    // Las bases a las que el rol puede conectarse; las plantillas y las que
    // no aceptan conexiones no se ofrecen.
    async fn list_databases(&self) -> Result<Vec<String>, DriverError> {
        let mut conn = acquire_for_catalog(&self.pool).await?;
        sqlx::query_scalar(
            "SELECT datname::text FROM pg_database \
             WHERE datallowconn AND NOT datistemplate \
               AND has_database_privilege(datname, 'CONNECT') \
             ORDER BY datname",
        )
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| DriverError::Query(e.to_string()))
    }

    async fn current_database(&self) -> Result<Option<String>, DriverError> {
        Ok(Some(self.database.clone()))
    }

    // current_schema() es NULL si ningun schema del search_path existe; en
    // ese caso se cae a "public", el default de toda base nueva.
    async fn current_schema(&self) -> Result<String, DriverError> {
        Ok(self.schema.clone().unwrap_or_else(|| "public".to_string()))
    }

    async fn list_names(&self) -> Result<Vec<NamedObject>, DriverError> {
        introspect::list_names(&self.pool, self.capabilities).await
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

    // Postgres no tiene un equivalente de una sola sentencia a `SHOW CREATE
    // TABLE` de MySQL; se reconstruye a mano desde pg_catalog. `quote_ident`
    // (mismo patron que list_tables mas arriba) hace la resolucion segura
    // sin tener que armar el SQL con el nombre interpolado a mano.
    async fn table_definition(&self, schema: &str, table: &str) -> Result<String, DriverError> {
        let column_rows = sqlx::query(
            "SELECT a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, \
             pg_get_expr(d.adbin, d.adrelid) \
             FROM pg_attribute a \
             LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum \
             WHERE a.attrelid = (quote_ident($1) || '.' || quote_ident($2))::regclass \
               AND a.attnum > 0 AND NOT a.attisdropped \
             ORDER BY a.attnum",
        )
        .bind(schema)
        .bind(table)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| DriverError::Query(e.to_string()))?;

        if column_rows.is_empty() {
            return Err(DriverError::Query(format!(
                "no se encontraron columnas para {schema}.{table}"
            )));
        }

        let pk_rows = sqlx::query(
            "SELECT a.attname FROM pg_index i \
             JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) \
             WHERE i.indrelid = (quote_ident($1) || '.' || quote_ident($2))::regclass AND i.indisprimary \
             ORDER BY array_position(i.indkey, a.attnum)",
        )
        .bind(schema)
        .bind(table)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| DriverError::Query(e.to_string()))?;

        let mut primary_key = Vec::with_capacity(pk_rows.len());
        for row in &pk_rows {
            let name: String = row
                .try_get(0)
                .map_err(|e| DriverError::Query(e.to_string()))?;
            primary_key.push(name);
        }

        let mut lines = Vec::with_capacity(column_rows.len());
        for row in &column_rows {
            let name: String = row
                .try_get(0)
                .map_err(|e| DriverError::Query(e.to_string()))?;
            let data_type: String = row
                .try_get(1)
                .map_err(|e| DriverError::Query(e.to_string()))?;
            let not_null: bool = row
                .try_get(2)
                .map_err(|e| DriverError::Query(e.to_string()))?;
            let default_value: Option<String> = row
                .try_get(3)
                .map_err(|e| DriverError::Query(e.to_string()))?;

            let mut line = format!("    {name} {data_type}");
            if let Some(default_value) = default_value {
                line.push_str(&format!(" DEFAULT {default_value}"));
            }
            if not_null {
                line.push_str(" NOT NULL");
            }
            lines.push(line);
        }

        if !primary_key.is_empty() {
            lines.push(format!("    PRIMARY KEY ({})", primary_key.join(", ")));
        }

        Ok(format!(
            "CREATE TABLE {schema}.{table} (\n{}\n);",
            lines.join(",\n")
        ))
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
            let failed = |at, error| ScriptError::from_result(at, postgres_error_to_result(error));
            // Fuera del pool: lo que cambie en la sesion se va con ella.
            let mut conn = acquire(&self.pool)
                .await
                .map_err(|error| failed(None, error))?
                .detach();
            let wait = format!("SET lock_timeout = '{}s'", SCRIPT_LOCK_TIMEOUT_SECONDS);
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
            let failed =
                |error| TransactionError::from_result(None, postgres_error_to_result(error));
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
                                    postgres_error_to_result(error),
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
                TransactionError::from_result(None, postgres_error_to_result(error))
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
                    let stop = format!("SELECT pg_cancel_backend({})", target.backend_id as i32);
                    let sent = console.connection.execute(RawStatement(&stop)).await;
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
        let stop = format!("SELECT pg_cancel_backend({})", target.backend_id as i32);
        Executor::execute(&mut *conn, RawStatement(&stop))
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
                Err(error) => return postgres_error_to_result(error),
            };
            if access == IsolatedAccess::ReadOnly {
                if let Err(error) =
                    Executor::execute(&mut conn, RawStatement("BEGIN READ ONLY")).await
                {
                    return postgres_error_to_result(error);
                }
            }
            match sqlx::query_scalar::<_, i32>("SELECT pg_backend_pid()")
                .fetch_one(&mut conn)
                .await
            {
                Ok(id) if !cancel.begin(id as u64) => return cancelled_before_start(),
                Ok(_) => {}
                Err(error) => return postgres_error_to_result(error),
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

impl PostgresConnector {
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
                backend_id,
                connection: conn,
            } = console.connection();
            let saved = save_transaction(conn).await.map_err(read_failed)?;
            let (outcome, clean) = self
                .stream_rows(conn, *backend_id as u64, sql, sink, cancel, true)
                .await;
            let alive = clean
                && (!saved || restore_transaction(conn, outcome.is_ok()).await)
                && (outcome.is_ok() || conn.ping().await.is_ok());
            if !alive {
                console.discard();
            }
            outcome?
        } else {
            let mut conn = acquire(&self.pool).await.map_err(read_failed)?.detach();
            Executor::execute(&mut conn, RawStatement("BEGIN READ ONLY"))
                .await
                .map_err(read_failed)?;
            let backend_id = sqlx::query_scalar::<_, i32>("SELECT pg_backend_pid()")
                .fetch_one(&mut conn)
                .await
                .map_err(read_failed)?;
            // Propia: soltarla la cierra.
            let (outcome, _) = self
                .stream_rows(&mut conn, backend_id as u64, sql, sink, cancel, false)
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
        conn: &mut PgConnection,
        backend_id: u64,
        sql: &str,
        sink: &mut dyn RowSink,
        cancel: &QueryCancel,
        in_session: bool,
    ) -> (Result<u64, Message>, bool) {
        if !cancel.begin(backend_id) {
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
        conn: &mut PgConnection,
        sql: &str,
        sink: &mut dyn RowSink,
        cancel: &QueryCancel,
        in_session: bool,
    ) -> (Result<u64, Message>, bool) {
        let columns = match columns_afresh(conn, sql).await {
            Ok(columns) => columns,
            Err(failure) => return (Err(stopped_or(failure.error, cancel)), true),
        };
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
                    values.push(
                        row.try_get_unchecked::<QueryValue, _>(index)
                            .map_err(read_failed)?,
                    );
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
            Some(Err(error)) => return postgres_error_to_result(error),
        };
        let Console {
            backend_id,
            connection: conn,
        } = console.connection();

        // Antes de que se pueda cancelar: interrumpir el SAVEPOINT abortaria la
        // transaccion que protege.
        let saved = if options.keeps_transaction {
            match save_transaction(conn).await {
                Ok(saved) => saved,
                Err(error) => return postgres_error_to_result(error),
            }
        } else {
            false
        };

        // Cancelar interrumpe la conexion desde otra (ver QueryCancel). Si ya
        // se cancelo mientras se esperaba una conexion, ni se empieza.
        if let Some(cancel) = cancel {
            if !cancel.begin(*backend_id as u64) {
                if saved && !restore_transaction(conn, true).await {
                    console.discard();
                }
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
        let failed = matches!(outcome.result, QueryExecutionResult::Error { .. });
        let restored =
            !saved || !outcome.connection_reusable || restore_transaction(conn, !failed).await;
        let lost = failed && conn.ping().await.is_err();
        if !outcome.connection_reusable || !settled || !restored || lost {
            console.discard();
        }
        outcome.result
    }

    /// Con el protocolo simple, que no prepara. Una transaccion abortada (25P02)
    /// sigue abierta.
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
        match Executor::fetch_one(&mut *conn, RawStatement(IN_TRANSACTION)).await {
            Ok(row) => row.try_get_unchecked::<bool, _>(0).map_err(failed),
            Err(sqlx::Error::Database(error)) if error.code().as_deref() == Some("25P02") => {
                Ok(true)
            }
            Err(error) => Err(failed(error)),
        }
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
}

/// A connection from the pool, or why not if the server is gone
/// (`unless_refused`).
async fn acquire(pool: &PgPool) -> Result<PoolConnection<Postgres>, sqlx::Error> {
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
async fn acquire_for_catalog(pool: &PgPool) -> Result<PoolConnection<Postgres>, DriverError> {
    acquire(pool).await.map_err(|error| match error {
        sqlx::Error::Io(error) if error.kind() == std::io::ErrorKind::ConnectionRefused => {
            DriverError::connection(ConnectionErrorKind::Refused, error.to_string())
        }
        error => DriverError::Query(error.to_string()),
    })
}

async fn new_console(pool: PgPool) -> Result<Console, sqlx::Error> {
    let mut connection = acquire(&pool).await?.detach();
    // Se pide una sola vez, al abrir: dentro de una transaccion abortada el
    // servidor rechaza cualquier consulta, y sin el id no se podria ejecutar ni
    // el ROLLBACK.
    let backend_id = connection
        .fetch_one(RawStatement("SELECT pg_backend_pid()"))
        .await?
        .try_get(0)?;
    Ok(Console {
        backend_id,
        connection,
    })
}

/// Un punto al que volver si falla una lectura que el usuario no escribio: en
/// PostgreSQL cualquier error, tambien el de cancelar, aborta la transaccion
/// entera. `false`: no hay transaccion que proteger (o ya estaba abortada, y la
/// lectura dira por que no corre).
async fn save_transaction(conn: &mut PgConnection) -> Result<bool, sqlx::Error> {
    let open = match Executor::fetch_one(&mut *conn, RawStatement(IN_TRANSACTION)).await {
        Ok(row) => row.try_get_unchecked::<bool, _>(0)?,
        Err(sqlx::Error::Database(error)) if error.code().as_deref() == Some("25P02") => false,
        Err(error) => return Err(error),
    };
    if open {
        Executor::execute(&mut *conn, RawStatement("SAVEPOINT rowly_read")).await?;
    }
    Ok(open)
}

/// Quita el punto de `save_transaction`, volviendo antes a el si la lectura
/// fallo. La señal de cancelar puede llegar tarde y dar en una de estas
/// sentencias: se vuelve al punto, que sigue ahi, y se repite.
async fn restore_transaction(conn: &mut PgConnection, succeeded: bool) -> bool {
    let mut back = !succeeded;
    for _ in 0..3 {
        let returned = !back
            || Executor::execute(&mut *conn, RawStatement("ROLLBACK TO SAVEPOINT rowly_read"))
                .await
                .is_ok();
        if returned
            && Executor::execute(&mut *conn, RawStatement("RELEASE SAVEPOINT rowly_read"))
                .await
                .is_ok()
        {
            return true;
        }
        back = true;
    }
    false
}

/// Fuera de una transaccion, `now()` es el momento de la propia sentencia;
/// dentro, el de su `BEGIN`.
const IN_TRANSACTION: &str = "SELECT now() <> statement_timestamp()";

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
    match postgres_error_to_result(error) {
        QueryExecutionResult::Error { message, .. } => message,
        _ => Message::key("export.readFailed"),
    }
}

/// Termina `cancel` y espera a que lo que se haya mandado para interrumpir esta
/// conexion ya no pueda dar en la sentencia siguiente. `false`: no se sabe, y no
/// se reutiliza.
async fn settle(conn: &mut PgConnection, cancel: &QueryCancel) -> bool {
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
/// connection can run the next statement. The simple query protocol
/// streams the whole result set and can't be stopped midway: whatever isn't
/// read here, the next statement would have to read first.
/// Without a bound, a `SELECT * FROM big_table` that shows 500 rows
/// downloads the whole table in the background, and a few of those in a row
/// starve the console — every later query waits behind them. Past this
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
    /// `false` when the connection still has unread rows pending and must
    /// be closed.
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

/// Las columnas de `sql`, sin lo que la sesion tenga preparado: tras un `ALTER
/// TABLE`, la sentencia cacheada da las columnas de antes o falla con "cached
/// plan must not change result type" (0A000), y dentro de una transaccion la
/// aborta.
///
/// Vaciar lo preparado antes de cada una es un viaje mas al servidor: cada vez
/// se prepara con otro margen delante, que nunca esta en la cache, y se vacia
/// solo de tanto en tanto.
///
/// `prepare` y no `describe`: ese averigua ademas la nulabilidad, que nadie
/// usa aqui, con otra consulta y un `EXPLAIN` (varios viajes al servidor).
async fn columns_afresh(
    conn: &mut PgConnection,
    sql: &str,
) -> Result<Vec<QueryColumn>, PrepareError> {
    let failed = |error, margin| PrepareError { error, margin };
    if conn.cached_statements_size() >= MAX_PREPARED {
        conn.clear_cached_statements()
            .await
            .map_err(|error| failed(error, 0))?;
    }
    // Espacios y un salto de linea: dos textos distintos no dan nunca el mismo.
    let margin = conn.cached_statements_size() + 1;
    let padded = format!("{:>margin$}{sql}", '\n');
    let statement = Executor::prepare(&mut *conn, &padded)
        .await
        .map_err(|error| failed(error, margin as u64))?;
    Ok(query_columns(statement.columns()))
}

const MAX_PREPARED: usize = 50;

fn changes_settings(sql: &str) -> bool {
    sql.as_bytes()
        .windows(b"set_config".len())
        .any(|part| part.eq_ignore_ascii_case(b"set_config"))
}

struct PrepareError {
    error: sqlx::Error,
    /// Lo que se puso delante de la sentencia.
    margin: u64,
}

impl From<PrepareError> for QueryExecutionResult {
    fn from(PrepareError { error, margin }: PrepareError) -> Self {
        let mut result = postgres_error_to_result(error);
        if let QueryExecutionResult::Error {
            position: Some(position),
            ..
        } = &mut result
        {
            *position = position.saturating_sub(margin).max(1);
        }
        result
    }
}

fn query_columns(columns: &[PgColumn]) -> Vec<QueryColumn> {
    columns
        .iter()
        .map(|column| QueryColumn {
            name: column.name().to_string(),
            data_type: column.type_info().name().to_string(),
            nullable: None,
        })
        .collect()
}

/// El protocolo simple no resuelve los tipos propios de la base (un enum, un
/// dominio) que la conexion aun no conoce: su nombre llega vacio de sentido.
fn has_unknown_type(columns: &[PgColumn]) -> bool {
    columns
        .iter()
        .any(|column| column.type_info().name() == UNKNOWN_TYPE)
}

const UNKNOWN_TYPE: &str = "?";

async fn execute_on_connection(
    conn: &mut PgConnection,
    sql: &str,
    options: QueryExecutionOptions,
    drain: usize,
    cancel: Option<&QueryCancel>,
) -> ExecutionOutcome {
    let start = Instant::now();
    // Cancelar entre dos sentencias de las que preparan la lectura no interrumpe
    // nada: lo que falta no se manda.
    let cancelled = || cancel.is_some_and(QueryCancel::is_requested);

    // Lo que la app ya limito es una lectura: se ejecuta sin preguntar antes
    // que devuelve, y sus columnas llegan con la primera fila.
    // Igual lo que por su texto se sabe que es una orden o un listado.
    let mut columns = match statement_shape(sql) {
        // Salvo la que cambia la configuracion al leer (search_path): si no trae
        // filas habria que preguntar despues, y ya significaria otra cosa.
        _ if options.limited_read && !changes_settings(sql) => None,
        StatementShape::Listing => None,
        StatementShape::Command => Some(Vec::new()),
        StatementShape::Unknown => match columns_afresh(conn, sql).await {
            Ok(columns) => Some(columns),
            Err(error) => return QueryExecutionResult::from(error).into(),
        },
    };

    if cancelled() {
        return cancelled_before_start().into();
    }

    if columns.as_ref().is_some_and(Vec::is_empty) {
        let outcome = match Executor::execute(&mut *conn, RawStatement(sql)).await {
            Ok(outcome) => outcome,
            Err(error) => return postgres_error_to_result(error).into(),
        };
        return QueryExecutionResult::Command {
            affected_rows: outcome.rows_affected(),
            execution_time_ms: start.elapsed().as_millis() as u64,
        }
        .into();
    }

    let mut unknown_type = false;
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
                    result: postgres_error_to_result(error),
                };
            }
        };

        if columns.is_none() {
            unknown_type = has_unknown_type(row.columns());
        }
        let columns = columns.get_or_insert_with(|| query_columns(row.columns()));
        if truncated || rows.len() >= options.max_rows {
            truncated = true;
            discarded += 1;
            if discarded > drain {
                break;
            }
            continue;
        }

        let mut query_row: QueryRow = Vec::with_capacity(columns.len());
        for index in 0..columns.len() {
            let value: Result<QueryValue, sqlx::Error> = row.try_get_unchecked(index);
            match value {
                Ok(value) => query_row.push(value),
                Err(error) => {
                    return ExecutionOutcome {
                        result: postgres_error_to_result(error),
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

    // Sin filas no llegan las columnas, y un tipo propio llega sin nombre: ahi
    // si se preguntan. La lectura ya termino bien: si esto falla con filas, se
    // muestran igual.
    let columns = match columns {
        Some(columns) if !unknown_type || !stream_finished => columns,
        known => match (columns_afresh(conn, sql).await, known) {
            (Ok(columns), _) => columns,
            (Err(_), Some(columns)) => columns,
            (Err(error), None) => return QueryExecutionResult::from(error).into(),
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
