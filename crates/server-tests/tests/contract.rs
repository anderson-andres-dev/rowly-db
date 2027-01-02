//! Contrato de los drivers contra servidores reales (SQL_ENGINE §6.4: D1,
//! D3, D5), por la API publica que usa la app (`DbConnector`), en cada
//! version exacta de tools/test-dbs/lines.json:
//!   cargo test -p rowly-server-tests --test contract -- --ignored --test-threads=1
use khipu_driver_core::{
    ColumnLock, ConnectionConfig, ConnectionErrorKind, DbConnector, DriverError, Message,
    NamedKind, NamedObject, ParameterMode, QueryCancel, QueryColumn, QueryExecutionOptions,
    QueryExecutionResult, QueryValue, RelationKind, RoutineKind, RowSink, SchemaObjects, TlsMode,
    TransactionStatement,
};
use rowly_server_tests::*;

const OPTIONS: QueryExecutionOptions = QueryExecutionOptions::rows(1000);

async fn connector(engine: Engine) -> Box<dyn DbConnector> {
    // Comprueba la version declarada y deja la evidencia.
    let _ = Conn::open(engine).await;
    engine
        .connector(&engine.config_with_tls(TlsMode::Disabled))
        .await
        .unwrap_or_else(|error| panic!("{engine:?}: {error}"))
}

async fn run(connector: &dyn DbConnector, sql: &str) -> QueryExecutionResult {
    connector.execute_query(sql, OPTIONS).await
}

/// Ejecuta y exige que el servidor lo acepte.
async fn ok(engine: Engine, connector: &dyn DbConnector, sql: &str) {
    let result = run(connector, sql).await;
    assert!(
        !is_error(&result),
        "{engine:?}: {sql}\n  {}",
        error_text(&result)
    );
}

fn rows(engine: Engine, result: QueryExecutionResult) -> Vec<Vec<Option<String>>> {
    match result {
        QueryExecutionResult::ResultSet { rows, .. } => rows,
        other => panic!("{engine:?}: se esperaban filas: {other:?}"),
    }
}

// --- D1: resultados, NULL, tipos, truncado, DDL y errores ------------------

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn connects_and_lists_schemas_and_tables() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let schemas = connector.list_schemas().await.expect("list_schemas");
        let schema = if engine.is_mysql_family() {
            "sakila"
        } else {
            "public"
        };
        assert!(
            schemas.iter().any(|name| name == schema),
            "{engine:?}: falta {schema} en {schemas:?}"
        );
        let tables = connector.list_tables(schema).await.expect("list_tables");
        assert!(
            tables.iter().any(|table| table.name == "actor"),
            "{engine:?}: falta actor en {schema}"
        );
        for table in &tables {
            assert_eq!(table.schema, schema);
        }

        // Un perfil sin base (#105): MySQL y MariaDB quedan en el servidor y
        // sus bases son los schemas; PostgreSQL abre `postgres` y lista las
        // bases a las que se puede pasar.
        let without = engine
            .connector(&ConnectionConfig {
                database: String::new(),
                ..engine.config_with_tls(TlsMode::Disabled)
            })
            .await
            .unwrap_or_else(|error| panic!("{engine:?} sin base: {error}"));
        let databases = without.list_databases().await.expect("list_databases");
        let current = without.current_database().await.expect("current_database");
        if engine.is_mysql_family() {
            assert_eq!(
                (current, databases),
                (None, Vec::<String>::new()),
                "{engine:?}"
            );
            let schemas = without.list_schemas().await.expect("list_schemas");
            for expected in ["sakila", "rowly_test"] {
                assert!(
                    schemas.iter().any(|name| name == expected),
                    "{engine:?}: falta {expected} en {schemas:?}"
                );
            }
            let default = without.current_schema().await.expect("current_schema");
            assert!(
                !["information_schema", "mysql", "performance_schema", "sys"]
                    .contains(&default.as_str()),
                "{engine:?}: sin base, el schema por defecto es uno del sistema: {default}"
            );
        } else {
            assert_eq!(current.as_deref(), Some("postgres"), "{engine:?}");
            for expected in ["pagila", "postgres"] {
                assert!(
                    databases.iter().any(|name| name == expected),
                    "{engine:?}: falta {expected} en {databases:?}"
                );
            }
            assert!(
                !databases.iter().any(|name| name.starts_with("template")),
                "{engine:?}: ofrece plantillas: {databases:?}"
            );
            let on_pagila = connector
                .current_database()
                .await
                .expect("current_database");
            assert_eq!(on_pagila.as_deref(), Some("pagila"), "{engine:?}");
        }
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_result_set_keeps_values_and_nulls() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let sql = if engine.is_mysql_family() {
            "SELECT 1 AS id, 'Anderson' AS name, NULL AS email"
        } else {
            "SELECT 1 AS id, 'Anderson'::text AS name, NULL::text AS email"
        };
        match run(connector.as_ref(), sql).await {
            QueryExecutionResult::ResultSet {
                columns,
                rows,
                row_count,
                truncated,
                ..
            } => {
                assert_eq!(columns.len(), 3, "{engine:?}");
                assert_eq!(row_count, 1, "{engine:?}");
                assert!(!truncated, "{engine:?}");
                assert_eq!(rows[0][1].as_deref(), Some("Anderson"), "{engine:?}");
                assert_eq!(rows[0][2], None, "{engine:?}");
            }
            other => panic!("{engine:?}: se esperaban filas: {other:?}"),
        }
    }
}

/// Truncar en `max_rows` no deja nada a medias: las consultas siguientes del
/// mismo driver devuelven su resultado completo (en MySQL y MariaDB, el
/// limite de la sesion vuelve a su valor; en PostgreSQL, la conexion de la
/// consola con muchas filas pendientes se cierra en vez de descargarlas, y la
/// siguiente sentencia abre otra: la sesion cambia y se nota en
/// `console_epoch`).
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn truncating_leaves_the_next_queries_complete() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let series = |n: u32| {
            if engine.is_mysql_family() {
                format!(
                    "WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < {n}) SELECT n FROM s"
                )
            } else {
                format!("SELECT n FROM generate_series(1, {n}) AS n")
            }
        };
        let few_and_many: &[u32] = if engine.is_mysql_family() {
            &[900]
        } else {
            &[900, 1_000_000]
        };
        for &pending in few_and_many {
            let epoch = connector.console_epoch(0);
            let truncated = connector
                .execute_query(&series(pending), QueryExecutionOptions::rows(2))
                .await;
            assert!(
                matches!(
                    truncated,
                    QueryExecutionResult::ResultSet {
                        row_count: 2,
                        truncated: true,
                        ..
                    }
                ),
                "{engine:?} con {pending} filas: {truncated:?}"
            );
            // Varias veces: el pool devuelve la conexion recien liberada.
            for _ in 0..3 {
                match run(connector.as_ref(), &series(900)).await {
                    QueryExecutionResult::ResultSet {
                        row_count,
                        truncated,
                        ..
                    } => {
                        assert_eq!(row_count, 900, "{engine:?} tras truncar {pending}");
                        assert!(!truncated, "{engine:?} tras truncar {pending}");
                    }
                    other => panic!("{engine:?} tras truncar {pending}: {other:?}"),
                }
            }
            // La primera sentencia abre la consola (epoch 1). Mas filas
            // pendientes de las que se descargan: se cerro y se abrio otra.
            let expected = epoch.max(1) + if pending > 100_000 { 2 } else { 0 };
            assert_eq!(
                connector.console_epoch(0),
                expected,
                "{engine:?} tras truncar {pending}"
            );
        }
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn ddl_returns_a_command() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let result = run(
            connector.as_ref(),
            "CREATE TEMPORARY TABLE khipu_execute_query_smoke (id INT)",
        )
        .await;
        assert!(
            matches!(result, QueryExecutionResult::Command { .. }),
            "{engine:?}: {result:?}"
        );
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_server_error_keeps_its_code_and_position() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        match run(
            connector.as_ref(),
            "SELECT * FROM this_table_does_not_exist",
        )
        .await
        {
            QueryExecutionResult::Error { code, position, .. } => {
                assert!(code.is_some(), "{engine:?}: sin codigo");
                // MySQL y MariaDB no informan la posicion; PostgreSQL si.
                match engine {
                    Engine::Postgres => assert!(position.is_some(), "{engine:?}: sin posicion"),
                    Engine::MySql | Engine::MariaDb => {}
                }
            }
            other => panic!("{engine:?}: se esperaba un error: {other:?}"),
        }
    }
}

/// La sesion queda como la del servidor, no como la deja sqlx: en MySQL y
/// MariaDB, la collation, la zona y el sql_mode (comparar un literal con una
/// columna utf8mb4_0900_ai_ci no puede dar el error 1267); en PostgreSQL, la
/// zona horaria (sqlx manda UTC).
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn the_session_keeps_the_server_defaults() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let checks: &[&str] = match engine {
            Engine::MySql => &[
                "SELECT @@collation_connection, @@default_collation_for_utf8mb4",
                "SELECT @@session.time_zone, @@global.time_zone",
                "SELECT @@session.sql_mode, @@global.sql_mode",
            ],
            Engine::MariaDb => &[
                "SELECT @@collation_connection, DEFAULT_COLLATE_NAME FROM information_schema.CHARACTER_SETS WHERE CHARACTER_SET_NAME = 'utf8mb4'",
                "SELECT @@session.time_zone, @@global.time_zone",
                "SELECT @@session.sql_mode, @@global.sql_mode",
            ],
            Engine::Postgres => {
                &["SELECT current_setting('TimeZone'), current_setting('log_timezone')"]
            }
        };
        for sql in checks {
            let row = rows(engine, run(connector.as_ref(), sql).await).remove(0);
            assert_eq!(row[0], row[1], "{engine:?}: {sql}");
        }
    }
}

/// La consola corre en una sola conexion: lo que una sentencia deja en la
/// sesion (una variable, una tabla temporal, una transaccion, el sql_mode)
/// vale para las siguientes, aunque entre medio el catalogo use el pool.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn the_console_keeps_its_session_between_statements() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let (set, read) = if engine.is_mysql_family() {
            ("SET @rowly_console = 'sigue'", "SELECT @rowly_console")
        } else {
            (
                "SET application_name = 'sigue'",
                "SELECT current_setting('application_name')",
            )
        };
        ok(engine, connector.as_ref(), set).await;
        let epoch = connector.console_epoch(0);
        ok(
            engine,
            connector.as_ref(),
            "CREATE TEMPORARY TABLE rowly_console_tmp (id INT)",
        )
        .await;
        ok(engine, connector.as_ref(), "BEGIN").await;
        ok(
            engine,
            connector.as_ref(),
            "INSERT INTO rowly_console_tmp VALUES (1)",
        )
        .await;
        // El catalogo, en el pool, no toca la sesion de la consola.
        connector
            .introspect_schema(engine.scope())
            .await
            .unwrap_or_else(|error| panic!("{engine:?}: {error}"));
        let inside = rows(
            engine,
            run(connector.as_ref(), "SELECT COUNT(*) FROM rowly_console_tmp").await,
        );
        assert_eq!(inside[0][0].as_deref(), Some("1"), "{engine:?}");
        ok(engine, connector.as_ref(), "ROLLBACK").await;
        for _ in 0..3 {
            let row = rows(engine, run(connector.as_ref(), read).await).remove(0);
            assert_eq!(row[0].as_deref(), Some("sigue"), "{engine:?}");
            let count = rows(
                engine,
                run(connector.as_ref(), "SELECT COUNT(*) FROM rowly_console_tmp").await,
            );
            assert_eq!(count[0][0].as_deref(), Some("0"), "{engine:?}: el ROLLBACK");
        }
        if engine.is_mysql_family() {
            ok(
                engine,
                connector.as_ref(),
                "SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, ',NO_BACKSLASH_ESCAPES')",
            )
            .await;
            let mode = rows(
                engine,
                run(connector.as_ref(), "SELECT @@SESSION.sql_mode").await,
            );
            assert!(
                mode[0][0]
                    .as_deref()
                    .unwrap_or_default()
                    .contains("NO_BACKSLASH_ESCAPES"),
                "{engine:?}: {mode:?}"
            );
        }
        assert_eq!(connector.console_epoch(0), epoch, "{engine:?}");
    }
}

/// Cada consola tiene su sesion: lo que una deja abierto no lo ve otra,
/// `in_transaction` lo dice solo de la suya y cerrarla revierte.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn each_console_has_its_own_session() {
    const FIRST: QueryExecutionOptions = OPTIONS.in_session(1);
    const SECOND: QueryExecutionOptions = OPTIONS.in_session(2);
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let table = format!("{}.rowly_sessions", engine.scope());
        ok(
            engine,
            connector.as_ref(),
            &format!("DROP TABLE IF EXISTS {table}"),
        )
        .await;
        ok(
            engine,
            connector.as_ref(),
            &format!("CREATE TABLE {table} (id INT)"),
        )
        .await;
        let open = |session| connector.in_transaction(session);
        let count = format!("SELECT COUNT(*) FROM {table}");

        assert!(!open(1).await.expect("sin abrir"), "{engine:?}");
        for sql in [
            "BEGIN".to_string(),
            format!("INSERT INTO {table} VALUES (1)"),
        ] {
            let result = connector.execute_query(&sql, FIRST).await;
            assert!(
                !is_error(&result),
                "{engine:?}: {sql}: {}",
                error_text(&result)
            );
        }
        assert!(open(1).await.expect("la primera"), "{engine:?}");
        assert!(!open(2).await.expect("la segunda"), "{engine:?}");
        let other = rows(engine, connector.execute_query(&count, SECOND).await);
        assert_eq!(
            other[0][0].as_deref(),
            Some("0"),
            "{engine:?}: otra consola"
        );
        assert!(!open(2).await.expect("tras leer"), "{engine:?}");

        connector.close_console(1);
        assert!(!open(1).await.expect("cerrada"), "{engine:?}");
        let after = rows(engine, connector.execute_query(&count, FIRST).await);
        assert_eq!(after[0][0].as_deref(), Some("0"), "{engine:?}: ROLLBACK");
        // Sin transacciones colgadas que bloqueen el DROP.
        ok(engine, connector.as_ref(), &format!("DROP TABLE {table}")).await;
    }
}

/// Los literales del grid guardan el texto tal cual con la regla de la sesion
/// que los ejecuta. Con la del motor en una sesion con NO_BACKSLASH_ESCAPES
/// se guardaba otro texto (`C:\\x` en vez de `C:\x`): la prueba lo mide.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn grid_literals_follow_the_session_mode() {
    use khipu_engine::editing::{
        CellValue, ColumnValue, ResultChanges, RowUpdate, build_change_statements,
    };
    let text = "C:\\x\\ty 'q'";
    for engine in selected([Engine::MySql, Engine::MariaDb]) {
        let connector = connector(engine).await;
        ok(
            engine,
            connector.as_ref(),
            "CREATE TEMPORARY TABLE rowly_grid_tmp (id INT PRIMARY KEY, note VARCHAR(40))",
        )
        .await;
        ok(
            engine,
            connector.as_ref(),
            "INSERT INTO rowly_grid_tmp VALUES (1, '')",
        )
        .await;
        for no_backslash_escapes in [false, true] {
            if no_backslash_escapes {
                ok(
                    engine,
                    connector.as_ref(),
                    "SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, ',NO_BACKSLASH_ESCAPES')",
                )
                .await;
            }
            for escapes in [true, false] {
                let changes = ResultChanges {
                    updates: vec![RowUpdate {
                        was: Vec::new(),
                        key: vec![ColumnValue {
                            column: "id".into(),
                            data_type: "int".into(),
                            value: CellValue::Text("1".into()),
                        }],
                        set: vec![ColumnValue {
                            column: "note".into(),
                            data_type: "varchar".into(),
                            value: CellValue::Text(text.into()),
                        }],
                    }],
                    ..Default::default()
                };
                let sql = build_change_statements(
                    engine.dialect(),
                    escapes,
                    None,
                    "rowly_grid_tmp",
                    &changes,
                )
                .remove(0);
                ok(engine, connector.as_ref(), sql.trim_end_matches(';')).await;
                let stored = rows(
                    engine,
                    run(connector.as_ref(), "SELECT note FROM rowly_grid_tmp").await,
                )
                .remove(0)
                .remove(0);
                // Solo la regla de la sesion guarda el texto escrito.
                assert_eq!(
                    stored.as_deref() == Some(text),
                    escapes != no_backslash_escapes,
                    "{engine:?} NO_BACKSLASH_ESCAPES={no_backslash_escapes}, escapes={escapes}: {sql} -> {stored:?}"
                );
            }
        }
    }
}

/// El valor que mostro la grilla se vuelve a comparar en el WHERE: si la fila
/// sigue igual se guarda, y si otra sesion la cambio no se toca.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn an_edit_applies_only_over_the_value_it_was_made_on() {
    use khipu_engine::editing::{
        CellValue, ColumnValue, ResultChanges, RowDelete, RowUpdate, build_change_statements,
    };
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        ok(
            engine,
            connector.as_ref(),
            "DROP TABLE IF EXISTS rowly_was_tmp",
        )
        .await;
        let zoned = if engine.is_mysql_family() {
            "DATETIME"
        } else {
            "TIMESTAMP"
        };
        ok(
            engine,
            connector.as_ref(),
            &format!("CREATE TABLE rowly_was_tmp (id INT PRIMARY KEY, n INT, d DECIMAL(10,2), c CHAR(6), v VARCHAR(20), t TEXT, f DATE, h TIME, m {zoned}, hit INT)"),
        )
        .await;
        ok(
            engine,
            connector.as_ref(),
            "INSERT INTO rowly_was_tmp VALUES (1, 5, 4.50, 'ab', 'ñandú ', 'it''s', '2026-02-28', '10:30:00', '2026-02-28 10:30:05', 0), (2, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0)",
        )
        .await;
        // Columna, tipo y un valor que ya no es el suyo.
        let typed = [
            ("n", "int", "77"),
            ("d", "decimal(10,2)", "77"),
            ("c", "char(6)", "otro"),
            ("v", "varchar(20)", "otro"),
            ("t", "text", "otro"),
            ("f", "date", "2020-01-01"),
            ("h", "time", "01:00:00"),
            ("m", "timestamp", "2020-01-01 00:00:00"),
        ];
        let item = |column: &str, data_type: &str, value: Option<&str>| ColumnValue {
            column: column.into(),
            data_type: data_type.into(),
            value: value.map_or(CellValue::Null, |text| CellValue::Text(text.into())),
        };
        for id in ["1", "2"] {
            let shown = rows(
                engine,
                run(
                    connector.as_ref(),
                    &format!("SELECT n, d, c, v, t, f, h, m FROM rowly_was_tmp WHERE id = {id}"),
                )
                .await,
            )
            .remove(0);
            for (index, (column, data_type, stale)) in typed.iter().enumerate() {
                for (was, expected) in [(shown[index].as_deref(), "1"), (Some(*stale), "0")] {
                    let changes = ResultChanges {
                        updates: vec![RowUpdate {
                            key: vec![item("id", "int", Some(id))],
                            set: vec![item("hit", "int", Some("1"))],
                            was: vec![item(column, data_type, was)],
                        }],
                        ..Default::default()
                    };
                    ok(
                        engine,
                        connector.as_ref(),
                        "UPDATE rowly_was_tmp SET hit = 0",
                    )
                    .await;
                    let sql = build_change_statements(
                        engine.dialect(),
                        true,
                        None,
                        "rowly_was_tmp",
                        &changes,
                    )
                    .remove(0);
                    ok(engine, connector.as_ref(), sql.trim_end_matches(';')).await;
                    let hit = rows(
                        engine,
                        run(
                            connector.as_ref(),
                            &format!("SELECT hit FROM rowly_was_tmp WHERE id = {id}"),
                        )
                        .await,
                    )
                    .remove(0)
                    .remove(0);
                    assert_eq!(hit.as_deref(), Some(expected), "{engine:?} {sql}");
                }
            }
        }
        // Borrar compara la fila entera: con lo que se mostro la borra (aunque
        // la hora tenga fracciones), y cambiada por otro la deja.
        let (stamp, precise) = if engine.is_mysql_family() {
            ("TIMESTAMP(6)", "NOW(6)")
        } else {
            ("TIMESTAMPTZ", "now()")
        };
        ok(
            engine,
            connector.as_ref(),
            &format!("ALTER TABLE rowly_was_tmp ADD COLUMN z {stamp} NULL"),
        )
        .await;
        ok(
            engine,
            connector.as_ref(),
            &format!("UPDATE rowly_was_tmp SET z = {precise}, hit = 0"),
        )
        .await;
        let columns = [
            ("n", "int"),
            ("d", "decimal(10,2)"),
            ("c", "char(6)"),
            ("v", "varchar(20)"),
            ("t", "text"),
            ("f", "date"),
            ("h", "time"),
            ("m", "timestamp"),
            ("z", "timestamptz"),
        ];
        for id in ["1", "2"] {
            let shown = rows(
                engine,
                run(
                    connector.as_ref(),
                    &format!("SELECT n, d, c, v, t, f, h, m, z FROM rowly_was_tmp WHERE id = {id}"),
                )
                .await,
            )
            .remove(0);
            for (changed, left) in [(true, "1"), (false, "0")] {
                let mut was: Vec<ColumnValue> = columns
                    .iter()
                    .zip(&shown)
                    .map(|((column, data_type), value)| item(column, data_type, value.as_deref()))
                    .collect();
                if changed {
                    was[0] = item("n", "int", Some("77"));
                }
                let changes = ResultChanges {
                    deletes: vec![RowDelete {
                        key: vec![item("id", "int", Some(id))],
                        was,
                    }],
                    ..Default::default()
                };
                let sql = build_change_statements(
                    engine.dialect(),
                    true,
                    None,
                    "rowly_was_tmp",
                    &changes,
                )
                .remove(0);
                ok(engine, connector.as_ref(), sql.trim_end_matches(';')).await;
                let remaining = rows(
                    engine,
                    run(
                        connector.as_ref(),
                        &format!("SELECT COUNT(*) FROM rowly_was_tmp WHERE id = {id}"),
                    )
                    .await,
                )
                .remove(0)
                .remove(0);
                assert_eq!(remaining.as_deref(), Some(left), "{engine:?} {sql}");
            }
        }
        ok(engine, connector.as_ref(), "DROP TABLE rowly_was_tmp").await;
    }
}

// --- D3: la introspeccion clasifica cada tipo de objeto --------------------

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn introspection_classifies_every_object_kind() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        if engine.is_mysql_family() {
            mysql_family_objects(engine, connector.as_ref()).await;
        } else {
            postgres_objects(engine, connector.as_ref()).await;
        }
    }
}

/// Buscar por nombre ve lo mismo que el explorador, y nada del servidor.
fn assert_names(engine: Engine, objects: &SchemaObjects, names: Vec<NamedObject>) {
    let relations = objects.tables.iter().map(|table| NamedObject {
        schema: table.schema.clone(),
        name: table.name.clone(),
        kind: match table.kind {
            RelationKind::Table => NamedKind::Table,
            RelationKind::View => NamedKind::View,
            RelationKind::MaterializedView => NamedKind::MaterializedView,
        },
        arguments: String::new(),
        columns: table.columns.iter().map(|item| item.name.clone()).collect(),
    });
    let routines = objects.routines.iter().map(|routine| NamedObject {
        schema: objects.schema.clone(),
        name: routine.name.clone(),
        kind: match routine.kind {
            RoutineKind::Procedure => NamedKind::Procedure,
            RoutineKind::Function => NamedKind::Function,
        },
        arguments: routine.arguments.clone(),
        columns: Vec::new(),
    });
    let order = |mut list: Vec<NamedObject>| {
        list.sort_by_key(|item| (item.name.clone(), item.arguments.clone()));
        list
    };
    let found = names.iter().filter(|item| item.schema == objects.schema);
    assert_eq!(
        order(found.cloned().collect()),
        order(relations.chain(routines).collect()),
        "{engine:?}"
    );
    assert!(
        names
            .iter()
            .all(|item| !["information_schema", "pg_catalog", "mysql", "sys"]
                .contains(&item.schema.as_str())),
        "{engine:?}"
    );
}

async fn mysql_family_objects(engine: Engine, connector: &dyn DbConnector) {
    // `core`: la base de trabajo del usuario de prueba (seed de up.sh).
    const SCHEMA: &str = "core";
    for sql in [
        format!("DROP DATABASE IF EXISTS {SCHEMA}"),
        format!("CREATE DATABASE {SCHEMA}"),
        format!(
            "CREATE TABLE {SCHEMA}.customers (id INT PRIMARY KEY, email VARCHAR(100) NOT NULL, UNIQUE KEY uq_email (email))"
        ),
        format!(
            "CREATE TABLE {SCHEMA}.orders (id INT, line INT, customer_id INT, total DECIMAL(10,2), \
             PRIMARY KEY (id, line), KEY idx_total (total), \
             CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES {SCHEMA}.customers (id), \
             CONSTRAINT chk_total CHECK (total >= 0))"
        ),
        format!(
            "CREATE VIEW {SCHEMA}.big_orders AS SELECT id, total FROM {SCHEMA}.orders WHERE total > 100"
        ),
        format!(
            "CREATE TRIGGER {SCHEMA}.orders_bi BEFORE INSERT ON {SCHEMA}.orders FOR EACH ROW SET NEW.total = COALESCE(NEW.total, 0)"
        ),
        format!(
            "CREATE PROCEDURE {SCHEMA}.purge(IN p_before INT, OUT p_count INT) SET p_count = p_before"
        ),
        format!("CREATE FUNCTION {SCHEMA}.twice(p INT) RETURNS INT DETERMINISTIC RETURN p * 2"),
        format!("CREATE EVENT {SCHEMA}.nightly ON SCHEDULE EVERY 1 DAY DISABLE DO SELECT 1"),
    ] {
        ok(engine, connector, &sql).await;
    }
    let objects = connector.introspect_schema(SCHEMA).await;
    let names = connector.list_names().await;
    ok(engine, connector, &format!("DROP DATABASE {SCHEMA}")).await;
    let objects = objects.expect("introspect_schema");
    assert_names(engine, &objects, names.expect("list_names"));
    assert!(
        objects.warnings.is_empty(),
        "{engine:?}: {:?}",
        objects.warnings
    );

    let table = |name: &str| {
        objects
            .tables
            .iter()
            .find(|table| table.name == name)
            .unwrap_or_else(|| panic!("{engine:?}: falta {name}"))
    };
    assert_eq!(table("big_orders").kind, RelationKind::View);
    let orders = table("orders");
    assert_eq!(orders.kind, RelationKind::Table);
    let primary = orders.keys.iter().find(|key| key.primary).expect("PK");
    assert_eq!(primary.columns, vec!["id", "line"]);
    assert_eq!(orders.foreign_keys[0].name, "fk_orders_customer");
    assert_eq!(
        orders.foreign_keys[0].referenced_schema,
        table("customers").schema
    );
    assert!(orders.indexes.iter().any(|index| index.name == "idx_total"));
    assert_eq!(orders.triggers[0].timing, "BEFORE");
    assert_eq!(orders.triggers[0].events, vec!["INSERT"]);
    // Toda version verificada tiene CHECK en el catalogo (MySQL 8.0.16+).
    assert!(orders.checks.iter().any(|check| check.name == "chk_total"));
    assert!(
        table("customers")
            .keys
            .iter()
            .any(|key| key.name == "uq_email" && !key.primary)
    );

    let routine = |name: &str| {
        objects
            .routines
            .iter()
            .find(|routine| routine.name == name)
            .unwrap_or_else(|| panic!("{engine:?}: falta {name}"))
    };
    let purge = routine("purge");
    assert_eq!(purge.kind, RoutineKind::Procedure);
    // MariaDB conserva el ancho de display ("int(11)").
    assert_eq!(
        purge.arguments.replace("(11)", ""),
        "p_before int, OUT p_count int"
    );
    let described: Vec<_> = purge
        .parameters
        .iter()
        .map(|p| (p.name.as_deref(), p.mode))
        .collect();
    assert_eq!(
        described,
        vec![
            (Some("p_before"), ParameterMode::In),
            (Some("p_count"), ParameterMode::Out),
        ]
    );
    let twice = routine("twice");
    assert_eq!(twice.kind, RoutineKind::Function);
    assert_eq!(
        twice.return_type.as_deref().map(|t| t.replace("(11)", "")),
        Some("int".to_string())
    );
    // El valor de retorno (ordinal 0) no es un parametro.
    assert_eq!(twice.parameters.len(), 1);
    assert_eq!(twice.parameters[0].mode, ParameterMode::In);
    assert_eq!(objects.events[0].name, "nightly");
    assert_eq!(objects.events[0].schedule, "EVERY 1 DAY");
}

async fn postgres_objects(engine: Engine, connector: &dyn DbConnector) {
    const SCHEMA: &str = "khipu_introspect_test";
    for sql in [
        format!("DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"),
        format!("CREATE SCHEMA {SCHEMA}"),
        format!(
            "CREATE TABLE {SCHEMA}.customers (id int, region int, email text NOT NULL UNIQUE, PRIMARY KEY (id, region))"
        ),
        format!(
            "CREATE TABLE {SCHEMA}.orders (id serial PRIMARY KEY, customer_id int, region int, \
             total numeric(10,2) CONSTRAINT chk_total CHECK (total >= 0), \
             CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id, region) REFERENCES {SCHEMA}.customers (id, region))"
        ),
        format!("CREATE INDEX idx_total ON {SCHEMA}.orders (total)"),
        format!(
            "CREATE VIEW {SCHEMA}.big_orders AS SELECT id, total FROM {SCHEMA}.orders WHERE total > 100"
        ),
        format!(
            "CREATE MATERIALIZED VIEW {SCHEMA}.order_totals AS SELECT sum(total) AS total FROM {SCHEMA}.orders"
        ),
        format!("CREATE SEQUENCE {SCHEMA}.invoice_number"),
        format!(
            "CREATE FUNCTION {SCHEMA}.twice(p integer) RETURNS integer LANGUAGE sql AS 'SELECT p * 2'"
        ),
        format!(
            "CREATE FUNCTION {SCHEMA}.touch() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'"
        ),
        format!(
            "CREATE FUNCTION {SCHEMA}.calc(p_id integer, INOUT p_total numeric, \
             p_note text DEFAULT 'x', VARIADIC p_tags text[] DEFAULT '{{}}') LANGUAGE sql AS 'SELECT p_total'"
        ),
        format!(
            "CREATE TRIGGER orders_audit AFTER INSERT OR UPDATE ON {SCHEMA}.orders FOR EACH ROW EXECUTE PROCEDURE {SCHEMA}.touch()"
        ),
        // Toda version verificada tiene procedures (11+).
        format!("CREATE PROCEDURE {SCHEMA}.purge(p_before integer) LANGUAGE sql AS 'SELECT 1'"),
    ] {
        ok(engine, connector, &sql).await;
    }
    let objects = connector.introspect_schema(SCHEMA).await;
    let names = connector.list_names().await;
    ok(engine, connector, &format!("DROP SCHEMA {SCHEMA} CASCADE")).await;
    let objects = objects.expect("introspect_schema");
    assert_names(engine, &objects, names.expect("list_names"));
    assert!(
        objects.warnings.is_empty(),
        "{engine:?}: {:?}",
        objects.warnings
    );

    let table = |name: &str| {
        objects
            .tables
            .iter()
            .find(|table| table.name == name)
            .unwrap_or_else(|| panic!("{engine:?}: falta {name}"))
    };
    assert_eq!(table("big_orders").kind, RelationKind::View);
    assert_eq!(table("order_totals").kind, RelationKind::MaterializedView);
    assert_eq!(table("order_totals").columns[0].name, "total");
    let customers = table("customers");
    let primary = customers.keys.iter().find(|key| key.primary).expect("PK");
    assert_eq!(primary.columns, vec!["id", "region"]);
    assert!(
        customers
            .keys
            .iter()
            .any(|key| !key.primary && key.columns == ["email"])
    );
    let orders = table("orders");
    let foreign_key: Vec<_> = orders
        .foreign_keys
        .iter()
        .map(|fk| {
            (
                fk.name.as_str(),
                fk.column.as_str(),
                fk.referenced_column.as_str(),
            )
        })
        .collect();
    assert_eq!(
        foreign_key,
        vec![
            ("fk_orders_customer", "customer_id", "id"),
            ("fk_orders_customer", "region", "region"),
        ]
    );
    assert_eq!(orders.checks[0].name, "chk_total");
    let index = orders
        .indexes
        .iter()
        .find(|index| index.name == "idx_total")
        .expect("idx_total");
    assert_eq!(index.columns, vec!["total"]);
    assert_eq!(index.method.as_deref(), Some("btree"));
    assert_eq!(orders.triggers[0].timing, "AFTER");
    assert_eq!(orders.triggers[0].events, vec!["INSERT", "UPDATE"]);
    assert!(objects.sequences.iter().any(|s| s.name == "invoice_number"));

    let routine = |name: &str| {
        objects
            .routines
            .iter()
            .find(|routine| routine.name == name)
            .unwrap_or_else(|| panic!("{engine:?}: falta {name}"))
    };
    let twice = routine("twice");
    assert_eq!(twice.kind, RoutineKind::Function);
    assert_eq!(twice.arguments, "p integer");
    assert_eq!(twice.return_type.as_deref(), Some("integer"));
    assert_eq!(twice.parameters.len(), 1);
    assert_eq!(twice.parameters[0].name.as_deref(), Some("p"));
    assert_eq!(twice.parameters[0].data_type, "integer");
    let described: Vec<_> = routine("calc")
        .parameters
        .iter()
        .map(|p| {
            (
                p.name.as_deref(),
                p.mode,
                p.data_type.as_str(),
                p.has_default,
            )
        })
        .collect();
    assert_eq!(
        described,
        vec![
            (Some("p_id"), ParameterMode::In, "integer", false),
            (Some("p_total"), ParameterMode::InOut, "numeric", false),
            (Some("p_note"), ParameterMode::In, "text", true),
            (Some("p_tags"), ParameterMode::Variadic, "text[]", true),
        ]
    );
    let purge = routine("purge");
    assert_eq!(purge.kind, RoutineKind::Procedure);
    assert_eq!(purge.return_type, None);
    assert_eq!(purge.parameters[0].name.as_deref(), Some("p_before"));
}

// --- D5: TLS, segun lo que ofrece el servidor (`tls` en lines.json) ---------

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn tls_auto_always_connects_and_reports_what_it_negotiated() {
    for engine in selected(Engine::ALL) {
        let _ = connector(engine).await;
        let expected = declared_tls(engine);
        let auto = engine
            .connector(&engine.config_with_tls(TlsMode::Auto))
            .await
            .unwrap_or_else(|error| panic!("{engine:?}: Auto conecta siempre: {error}"));
        let status = auto.tls_status();
        if status.fell_back {
            assert_eq!(status.encrypted, Some(false), "{engine:?}");
        }
        match expected.as_str() {
            "encrypted" => {
                assert_eq!(status.encrypted, Some(true), "{engine:?}: {status:?}");
                assert!(!status.fell_back, "{engine:?}");
                assert!(
                    status
                        .detail
                        .as_deref()
                        .is_some_and(|detail| detail.contains("TLS")),
                    "{engine:?}: {status:?}"
                );
            }
            "fallback" => assert!(status.fell_back, "{engine:?}: {status:?}"),
            "none" => {
                assert_eq!(status.encrypted, Some(false), "{engine:?}: {status:?}");
                assert!(
                    !status.fell_back,
                    "{engine:?}: nada de que volver: {status:?}"
                );
            }
            other => panic!("{engine:?}: tls {other:?} desconocido en lines.json"),
        }
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn tls_required_encrypts_or_fails_with_an_actionable_message() {
    for engine in selected(Engine::ALL) {
        let _ = connector(engine).await;
        let expected = declared_tls(engine);
        match engine
            .connector(&engine.config_with_tls(TlsMode::Required))
            .await
        {
            Ok(required) => {
                assert_eq!(
                    expected, "encrypted",
                    "{engine:?}: Required no conecta sin TLS"
                );
                assert_eq!(required.tls_status().encrypted, Some(true), "{engine:?}");
                assert!(!required.tls_status().fell_back, "{engine:?}");
            }
            Err(DriverError::Connection { kind, detail }) => {
                assert_ne!(expected, "encrypted", "{engine:?}: {detail}");
                assert!(
                    matches!(
                        kind,
                        ConnectionErrorKind::TlsIncompatible | ConnectionErrorKind::TlsUnavailable
                    ),
                    "{engine:?}: {kind:?}: {detail}"
                );
                if expected == "none" {
                    assert_eq!(
                        kind,
                        ConnectionErrorKind::TlsUnavailable,
                        "{engine:?}: {detail}"
                    );
                }
            }
            Err(other) => panic!("{engine:?}: error inesperado: {other}"),
        }
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn tls_disabled_connects_unencrypted() {
    for engine in selected(Engine::ALL) {
        let status = connector(engine).await.tls_status();
        assert_eq!(status.encrypted, Some(false), "{engine:?}");
        assert!(!status.fell_back, "{engine:?}");
    }
}

/// Los servidores de prueba usan certificados autofirmados, que ninguna CA
/// publica respalda: VerifyCa sin archivo de CA tiene que rechazarlos. Un
/// servidor sin TLS no tiene certificado que rechazar: N/A.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn tls_verify_ca_rejects_self_signed_certificates() {
    for engine in selected(Engine::ALL) {
        let _ = connector(engine).await;
        if declared_tls(engine) != "encrypted" {
            continue;
        }
        match engine
            .connector(&engine.config_with_tls(TlsMode::VerifyCa))
            .await
        {
            Err(DriverError::Connection { kind, detail }) => {
                assert_eq!(
                    kind,
                    ConnectionErrorKind::TlsCertificate,
                    "{engine:?}: {detail}"
                )
            }
            Ok(_) => panic!("{engine:?}: un certificado autofirmado no pasa VerifyCa"),
            Err(other) => panic!("{engine:?}: error inesperado: {other}"),
        }
    }
}

/// La CA que el servidor de prueba genero para su propio certificado (MySQL
/// la deja en su datadir). `None` si el servidor no la guarda en un archivo.
fn server_ca(engine: Engine) -> Option<std::path::PathBuf> {
    match engine {
        Engine::MySql => {}
        Engine::MariaDb | Engine::Postgres => return None,
    }
    let output = std::process::Command::new("docker")
        .args(["exec", engine.container(), "cat", "/var/lib/mysql/ca.pem"])
        .output()
        .expect("docker exec");
    assert!(
        output.status.success(),
        "{engine:?}: sin ca.pem en el datadir"
    );
    let path = std::env::temp_dir().join(format!("rowly-{}-ca.pem", engine.name()));
    std::fs::write(&path, output.stdout).expect("ca.pem temporal");
    Some(path)
}

/// Con otra CA, VerifyCa rechaza el certificado del servidor; con la suya,
/// VerifyIdentity lo rechaza porque no nombra al host. VerifyCa con la CA del
/// servidor deberia conectar, pero sqlx 0.8.6 tambien le comprueba el nombre
/// (SQL_ENGINE §9): es un hueco conocido, que falla cerrado, y la prueba
/// avisa cuando deje de fallar. Solo en MySQL: MariaDB 11.8 genera su
/// certificado en memoria, y PostgreSQL y MariaDB 10.6 no ofrecen TLS (N/A).
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn tls_verification_uses_the_configured_ca() {
    let unrelated = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tools/test-dbs/tls/unrelated-ca.pem");
    let not_valid_for_name = |detail: &str| detail.contains("not valid for name");
    for engine in selected(Engine::ALL) {
        let _ = connector(engine).await;
        if declared_tls(engine) != "encrypted" {
            continue;
        }
        let Some(ca) = server_ca(engine) else {
            continue;
        };
        let with_ca = |mode, path: &std::path::Path| {
            let mut config = engine.config_with_tls(mode);
            config.ca_certificate_path = Some(path.to_string_lossy().into_owned());
            config
        };
        let rejected = async |mode, path: &std::path::Path, what: &str| match engine
            .connector(&with_ca(mode, path))
            .await
        {
            Err(DriverError::Connection { kind, detail }) => {
                assert_eq!(
                    kind,
                    ConnectionErrorKind::TlsCertificate,
                    "{engine:?} {what}: {detail}"
                );
                detail
            }
            Ok(_) => panic!("{engine:?}: {what} conecto"),
            Err(other) => panic!("{engine:?} {what}: error inesperado: {other}"),
        };

        let detail = rejected(TlsMode::VerifyCa, &unrelated, "VerifyCa con otra CA").await;
        assert!(!not_valid_for_name(&detail), "{engine:?}: {detail}");
        let detail = rejected(
            TlsMode::VerifyIdentity,
            &ca,
            "VerifyIdentity con un certificado que no nombra al host",
        )
        .await;
        assert!(not_valid_for_name(&detail), "{engine:?}: {detail}");

        match engine.connector(&with_ca(TlsMode::VerifyCa, &ca)).await {
            Err(DriverError::Connection { kind, detail })
                if kind == ConnectionErrorKind::TlsCertificate && not_valid_for_name(&detail) => {}
            Ok(_) => panic!(
                "{engine:?}: VerifyCa con la CA del servidor ya conecta: quitar el hueco de SQL_ENGINE §9 y exigir que conecte cifrado"
            ),
            Err(other) => panic!("{engine:?}: VerifyCa con su CA fallo por otra causa: {other}"),
        }
    }
}

/// Abrir la consola por primera vez no es perder una sesion: la primera
/// sentencia tras conectar no avisa de una sesion perdida. MySQL y MariaDB
/// la abren al conectar (la app lee el `sql_mode` en ella); PostgreSQL no
/// tiene modo que leer y la abre con la primera sentencia.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn the_first_statement_after_connecting_loses_no_session() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        // Lo que hace `connect` de la app antes de anotar el epoch conocido.
        if let Some(query) = engine.dialect().definition().sql_mode_query {
            ok(engine, connector.as_ref(), query).await;
        }
        let known = connector.console_epoch(0);
        ok(engine, connector.as_ref(), "SELECT 1").await;
        assert!(
            !khipu_driver_core::session_lost(known, connector.console_epoch(0)),
            "{engine:?}: la primera sentencia aviso una sesion perdida ({known} -> {})",
            connector.console_epoch(0)
        );
        assert_eq!(connector.console_epoch(0), 1, "{engine:?}");
    }
}

// --- Cancelar y cambiar de columnas sin perder la sesion --------------------

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn cancelling_a_query_keeps_the_session_and_its_transaction() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let slow = if engine.is_mysql_family() {
            "SELECT SLEEP(20)"
        } else {
            "SELECT pg_sleep(20)"
        };
        for statement in [
            "CREATE TEMPORARY TABLE rowly_cancel_tmp (id INT)",
            "BEGIN",
            "INSERT INTO rowly_cancel_tmp VALUES (1)",
        ] {
            ok(engine, connector.as_ref(), statement).await;
        }
        let epoch = connector.console_epoch(0);
        let cancel = khipu_driver_core::QueryCancel::default();
        let started = std::time::Instant::now();
        let (_, cancelled) = tokio::join!(
            connector.execute_query_cancellable(slow, OPTIONS, &cancel),
            async {
                tokio::time::sleep(std::time::Duration::from_millis(800)).await;
                connector.cancel_query(&cancel).await
            }
        );
        cancelled.unwrap_or_else(|error| panic!("{engine:?}: {error}"));
        assert!(
            started.elapsed().as_secs() < 15,
            "{engine:?}: no se cancelo"
        );
        assert_eq!(
            connector.console_epoch(0),
            epoch,
            "{engine:?}: cancelar cambio de sesion"
        );
        // PostgreSQL deja la transaccion abortada hasta el ROLLBACK; la tabla
        // temporal, creada antes, sigue en la sesion. El ROLLBACK, cancelable
        // como todo lo que ejecuta la app.
        let rollback = connector
            .execute_query_cancellable("ROLLBACK", OPTIONS, &Default::default())
            .await;
        assert!(
            !is_error(&rollback),
            "{engine:?}: {}",
            error_text(&rollback)
        );
        let count = rows(
            engine,
            run(connector.as_ref(), "SELECT COUNT(*) FROM rowly_cancel_tmp").await,
        );
        assert_eq!(count[0][0].as_deref(), Some("0"), "{engine:?}");
    }
}

/// Un destino que cuenta lo que recibe y, con `fails_at`, falla en esa fila.
#[derive(Default)]
struct Counting {
    rows: u64,
    fails_at: Option<u64>,
    finished: bool,
}

impl RowSink for Counting {
    fn begin(&mut self, _: &[QueryColumn]) -> Result<(), Message> {
        Ok(())
    }
    fn row(&mut self, _: &[QueryValue]) -> Result<(), Message> {
        self.rows += 1;
        if self.fails_at == Some(self.rows) {
            return Err(Message::key("export.writeFailed"));
        }
        Ok(())
    }
    fn finish(&mut self) -> Result<(), Message> {
        self.finished = true;
        Ok(())
    }
}

/// Una transaccion con una fila sin confirmar en la sesion 0.
async fn open_transaction(engine: Engine, connector: &dyn DbConnector) -> u64 {
    for statement in [
        "CREATE TEMPORARY TABLE rowly_read_tmp (id INT)",
        "BEGIN",
        "INSERT INTO rowly_read_tmp VALUES (1)",
    ] {
        ok(engine, connector, statement).await;
    }
    connector.console_epoch(0)
}

/// La misma sesion, con la transaccion viva y su fila.
async fn assert_transaction_alive(
    engine: Engine,
    connector: &dyn DbConnector,
    epoch: u64,
    after: &str,
) {
    assert_eq!(
        connector.console_epoch(0),
        epoch,
        "{engine:?}: {after} cambio de sesion"
    );
    assert!(
        connector.in_transaction(0).await.unwrap(),
        "{engine:?}: {after} cerro la transaccion"
    );
    let count = rows(
        engine,
        run(connector, "SELECT COUNT(*) FROM rowly_read_tmp").await,
    );
    assert_eq!(count[0][0].as_deref(), Some("1"), "{engine:?}: {after}");
}

/// Filas anchas: al parar hay que leer lo que la red ya tenia (hasta 32 MB en
/// algun equipo), y en debug millones de filas de un numero no caben en el plazo.
fn endless(engine: Engine) -> &'static str {
    if engine.is_mysql_family() {
        "SELECT a.actor_id, REPEAT('x', 200) FROM sakila.actor a, sakila.actor b, sakila.actor c, sakila.actor d"
    } else {
        "SELECT generate_series(1, 1000000000)"
    }
}

fn sleeping(engine: Engine) -> &'static str {
    if engine.is_mysql_family() {
        "SELECT SLEEP(20)"
    } else {
        "SELECT pg_sleep(20)"
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_stopped_export_keeps_the_session_and_its_transaction() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let connector = connector.as_ref();
        let epoch = open_transaction(engine, connector).await;
        // Con filas llegando sin parar y con el servidor aun sin mandar nada.
        for (sql, sends) in [(endless(engine), true), (sleeping(engine), false)] {
            let cancel = QueryCancel::default();
            let mut sink = Counting::default();
            let started = std::time::Instant::now();
            let (cancelled, exported) = tokio::join!(
                async {
                    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                    connector.cancel_query(&cancel).await
                },
                connector.stream_query(sql, Some(0), &mut sink, &cancel)
            );
            cancelled.unwrap_or_else(|error| panic!("{engine:?}: {error}"));
            assert!(exported.is_err(), "{engine:?}: {sql} no se cancelo");
            assert!(started.elapsed().as_secs() < 5, "{engine:?}: {sql} tardo");
            assert_eq!(sink.rows > 0, sends, "{engine:?}: {sql}");
            assert!(!sink.finished, "{engine:?}: se termino el archivo");
            assert_transaction_alive(engine, connector, epoch, "cancelar").await;
        }

        // Esperando a que la sesion acabe con otra cosa.
        let cancel = QueryCancel::default();
        let mut sink = Counting::default();
        let started = std::time::Instant::now();
        let sleep = sleeping(engine).replace("20", "2");
        let (_, (exported, waited), _) = tokio::join!(
            connector.execute_query(&sleep, OPTIONS),
            async {
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                let sql = endless(engine);
                let exported = connector
                    .stream_query(sql, Some(0), &mut sink, &cancel)
                    .await;
                (exported, started.elapsed())
            },
            async {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                connector.cancel_query(&cancel).await
            }
        );
        assert!(exported.is_err(), "{engine:?}");
        assert!(waited.as_millis() < 1500, "{engine:?}: espero {waited:?}");
        assert_transaction_alive(engine, connector, epoch, "dejar de esperar").await;

        // El disco se llena a mitad.
        let mut sink = Counting {
            fails_at: Some(10),
            ..Counting::default()
        };
        let error = connector
            .stream_query(endless(engine), Some(0), &mut sink, &QueryCancel::default())
            .await
            .unwrap_err();
        assert_eq!(error, Message::key("export.writeFailed"), "{engine:?}");
        assert!(!sink.finished, "{engine:?}");
        assert_eq!(sink.rows, 10, "{engine:?}: siguio escribiendo");
        assert_transaction_alive(engine, connector, epoch, "un disco lleno").await;

        // Una consulta que falla, y una que termina.
        let mut sink = Counting::default();
        let missing = "SELECT * FROM rowly_no_existe";
        assert!(
            connector
                .stream_query(missing, Some(0), &mut sink, &QueryCancel::default())
                .await
                .is_err()
        );
        assert_transaction_alive(engine, connector, epoch, "un error").await;
        let exported = connector
            .stream_query(
                "SELECT id FROM rowly_read_tmp",
                Some(0),
                &mut sink,
                &QueryCancel::default(),
            )
            .await;
        assert_eq!(exported, Ok(1), "{engine:?}");
        assert!(sink.finished, "{engine:?}");
        assert_transaction_alive(engine, connector, epoch, "exportar").await;
        ok(engine, connector, "ROLLBACK").await;
    }
}

/// La tabla bloqueada por otra sesion: la exportacion espera ya al prepararse.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn an_export_waiting_for_a_lock_can_be_cancelled() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let connector = connector.as_ref();
        let other = |sql: &'static str| connector.execute_query(sql, OPTIONS.in_session(9));
        let (lock, unlock): (&[&str], _) = if engine.is_mysql_family() {
            (&["LOCK TABLES rowly_locked WRITE"], "UNLOCK TABLES")
        } else {
            (
                &["BEGIN", "LOCK TABLE rowly_locked IN ACCESS EXCLUSIVE MODE"],
                "ROLLBACK",
            )
        };
        let before = [
            "DROP TABLE IF EXISTS rowly_locked",
            "CREATE TABLE rowly_locked (id int)",
        ];
        for sql in before {
            assert!(!is_error(&other(sql).await), "{engine:?}: {sql}");
        }
        let epoch = open_transaction(engine, connector).await;
        for sql in lock {
            assert!(!is_error(&other(sql).await), "{engine:?}: {sql}");
        }
        let cancel = QueryCancel::default();
        let mut sink = Counting::default();
        let started = std::time::Instant::now();
        let (cancelled, exported) = tokio::join!(
            async {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                connector.cancel_query(&cancel).await
            },
            connector.stream_query("SELECT * FROM rowly_locked", Some(0), &mut sink, &cancel)
        );
        let took = started.elapsed();
        assert!(!is_error(&other(unlock).await), "{engine:?}");
        cancelled.unwrap_or_else(|error| panic!("{engine:?}: {error}"));
        assert_eq!(exported, Err(Message::key("query.cancelled")), "{engine:?}");
        assert!(took.as_secs() < 4, "{engine:?}: {took:?}");
        assert!(!sink.finished, "{engine:?}");
        assert_transaction_alive(engine, connector, epoch, "cancelar el bloqueo").await;
        ok(engine, connector, "ROLLBACK").await;
        assert!(
            !is_error(&other("DROP TABLE rowly_locked").await),
            "{engine:?}"
        );
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn an_export_on_its_own_connection_can_be_cancelled() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let cancel = QueryCancel::default();
        let mut sink = Counting::default();
        let started = std::time::Instant::now();
        let (cancelled, exported) = tokio::join!(
            async {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                connector.cancel_query(&cancel).await
            },
            connector.stream_query(endless(engine), None, &mut sink, &cancel)
        );
        cancelled.unwrap_or_else(|error| panic!("{engine:?}: {error}"));
        assert!(exported.is_err() && !sink.finished, "{engine:?}");
        assert!(started.elapsed().as_secs() < 5, "{engine:?}");

        // Cancelada antes de empezar: no manda ni una fila.
        let cancel = QueryCancel::default();
        cancel.request();
        let mut sink = Counting::default();
        let exported = connector
            .stream_query(endless(engine), None, &mut sink, &cancel)
            .await;
        assert!(exported.is_err() && sink.rows == 0, "{engine:?}");
    }
}

/// Contar filas es SQL que el usuario no escribio: ni cancelarlo ni que falle
/// puede costarle su transaccion.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_stopped_count_keeps_the_open_transaction() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let connector = connector.as_ref();
        let options = QueryExecutionOptions::rows(1).keeping_transaction();
        let epoch = open_transaction(engine, connector).await;
        let cancel = QueryCancel::default();
        let started = std::time::Instant::now();
        let (counted, cancelled) = tokio::join!(
            connector.execute_query_cancellable(sleeping(engine), options, &cancel),
            async {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                connector.cancel_query(&cancel).await
            }
        );
        cancelled.unwrap_or_else(|error| panic!("{engine:?}: {error}"));
        // SLEEP interrumpido devuelve 1 en vez de un error.
        assert!(
            is_error(&counted) || engine.is_mysql_family(),
            "{engine:?}: no se cancelo"
        );
        assert!(started.elapsed().as_secs() < 5, "{engine:?}");
        assert_transaction_alive(engine, connector, epoch, "cancelar").await;

        // Cancelado antes de empezar, con un error y bien.
        let cancel = QueryCancel::default();
        cancel.request();
        let sql = "SELECT COUNT(*) FROM rowly_read_tmp";
        let result = connector
            .execute_query_cancellable(sql, options, &cancel)
            .await;
        assert!(is_error(&result), "{engine:?}");
        assert_transaction_alive(engine, connector, epoch, "no empezar").await;
        let missing = "SELECT COUNT(*) FROM rowly_no_existe";
        assert!(is_error(&connector.execute_query(missing, options).await));
        assert_transaction_alive(engine, connector, epoch, "un error").await;
        assert!(!is_error(&connector.execute_query(sql, options).await));
        assert_transaction_alive(engine, connector, epoch, "contar").await;
        ok(engine, connector, "ROLLBACK").await;
        assert!(!connector.in_transaction(0).await.unwrap(), "{engine:?}");
        assert!(!is_error(
            &connector.execute_query("SELECT 1", options).await
        ));
    }
}

/// Con las conexiones que admite el servidor ya ocupadas (la de la consulta y
/// la de repuesto), cancelar no necesita otra.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn cancelling_works_when_the_server_takes_no_more_connections() {
    for engine in selected(Engine::ALL) {
        let (create, remove, slow) = if engine.is_mysql_family() {
            (
                "CREATE USER 'rowly_full'@'%' IDENTIFIED BY 'rowly' WITH MAX_USER_CONNECTIONS 2",
                "DROP USER IF EXISTS 'rowly_full'@'%'",
                "SELECT SLEEP(20)",
            )
        } else {
            (
                "CREATE ROLE rowly_full LOGIN PASSWORD 'rowly' CONNECTION LIMIT 2",
                "DROP ROLE IF EXISTS rowly_full",
                "SELECT pg_sleep(20)",
            )
        };
        admin(engine, remove);
        admin(engine, create);
        let mut config = engine.config_with_tls(TlsMode::Disabled);
        config.username = "rowly_full".into();
        if engine.is_mysql_family() {
            config.database = String::new();
        }
        let connector = engine
            .connector(&config)
            .await
            .unwrap_or_else(|error| panic!("{engine:?}: {error}"));
        connector.warm_session();
        let cancel = khipu_driver_core::QueryCancel::default();
        let started = std::time::Instant::now();
        let (_, cancelled) = tokio::join!(
            connector.execute_query_cancellable(slow, OPTIONS, &cancel),
            async {
                tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                connector.cancel_query(&cancel).await
            }
        );
        cancelled.unwrap_or_else(|error| panic!("{engine:?}: {error}"));
        assert!(started.elapsed().as_secs() < 8, "{engine:?}: no se cancelo");
        drop(connector);
        admin(engine, remove);
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn the_same_query_follows_a_column_change() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let names = |result: QueryExecutionResult| match result {
            QueryExecutionResult::ResultSet { columns, .. } => {
                columns.into_iter().map(|c| c.name).collect::<Vec<_>>()
            }
            other => panic!("{engine:?}: se esperaban filas: {other:?}"),
        };
        ok(
            engine,
            connector.as_ref(),
            "CREATE TEMPORARY TABLE rowly_columns_tmp (id INT)",
        )
        .await;
        let query = "SELECT * FROM rowly_columns_tmp";
        assert_eq!(names(run(connector.as_ref(), query).await), ["id"]);
        ok(
            engine,
            connector.as_ref(),
            "ALTER TABLE rowly_columns_tmp ADD COLUMN nota VARCHAR(10)",
        )
        .await;
        assert_eq!(names(run(connector.as_ref(), query).await), ["id", "nota"]);
        // Y con una transaccion abierta, sin abortarla.
        ok(engine, connector.as_ref(), "BEGIN").await;
        ok(
            engine,
            connector.as_ref(),
            "ALTER TABLE rowly_columns_tmp RENAME COLUMN nota TO observacion",
        )
        .await;
        assert_eq!(
            names(run(connector.as_ref(), query).await),
            ["id", "observacion"]
        );
        ok(engine, connector.as_ref(), "ROLLBACK").await;
    }
}

/// Lo que la app ya limito va directo, sin preguntar antes que devuelve: con
/// las mismas columnas (tambien las de tipos propios), filas y errores.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_limited_read_answers_the_same_as_any_other() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let kind = if engine == Engine::Postgres {
            ok(engine, &*connector, "DROP TABLE IF EXISTS limited_read").await;
            ok(engine, &*connector, "DROP TYPE IF EXISTS limited_mood").await;
            ok(
                engine,
                &*connector,
                "CREATE TYPE limited_mood AS ENUM ('a', 'b')",
            )
            .await;
            "limited_mood"
        } else {
            ok(engine, &*connector, "DROP TABLE IF EXISTS limited_read").await;
            "ENUM('a', 'b')"
        };
        ok(
            engine,
            &*connector,
            &format!("CREATE TABLE limited_read (id INT PRIMARY KEY, kind {kind}, note TEXT)"),
        )
        .await;
        ok(
            engine,
            &*connector,
            "INSERT INTO limited_read VALUES (1, 'a', NULL), (2, 'b', '')",
        )
        .await;
        for sql in [
            "SELECT * FROM limited_read ORDER BY id LIMIT 1001",
            "SELECT * FROM limited_read WHERE id > 9 LIMIT 1001",
            "SELECT missing FROM limited_read LIMIT 1001",
        ] {
            // Una conexion nueva no conoce aun los tipos de la base.
            let fresh = self::connector(engine).await;
            let limited = fresh.execute_query(sql, OPTIONS.limited_read(true)).await;
            assert_eq!(
                shape(&limited),
                shape(&run(&*connector, sql).await),
                "{engine:?}: {sql}"
            );
        }
        ok(engine, &*connector, "DROP TABLE limited_read").await;
        if engine == Engine::Postgres {
            ok(engine, &*connector, "DROP TYPE limited_mood").await;
        }
    }
}

/// Lo que se ve de un resultado, sin su tiempo.
fn shape(result: &QueryExecutionResult) -> String {
    match result {
        QueryExecutionResult::ResultSet {
            columns,
            rows,
            truncated,
            ..
        } => {
            let columns: Vec<_> = columns
                .iter()
                .map(|column| (&column.name, &column.data_type))
                .collect();
            format!("{columns:?} {rows:?} {truncated}")
        }
        other => error_text(other),
    }
}

/// Una orden o un listado corren sin prepararse antes: con las filas, los
/// avisos y los errores de siempre, y sin dejar pasar una segunda sentencia.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_statement_known_by_its_text_answers_the_same() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let connector = connector.as_ref();
        ok(
            engine,
            connector,
            "CREATE TEMPORARY TABLE rowly_shape (id INT, tiny SMALLINT)",
        )
        .await;
        ok(
            engine,
            connector,
            "INSERT INTO rowly_shape VALUES (1, 1), (2, 2)",
        )
        .await;
        match run(connector, "UPDATE rowly_shape SET tiny = 3").await {
            QueryExecutionResult::Command { affected_rows, .. } => assert_eq!(affected_rows, 2),
            other => panic!("{engine:?}: {other:?}"),
        }
        // Con dos sentencias en el texto no corre ninguna.
        for sql in [
            "BEGIN; DELETE FROM rowly_shape",
            "UPDATE rowly_shape SET tiny = 4; DELETE FROM rowly_shape",
        ] {
            assert!(
                matches!(
                    run(connector, sql).await,
                    QueryExecutionResult::Error { .. }
                ),
                "{engine:?}: {sql}"
            );
        }
        match run(connector, "SELECT id FROM rowly_shape WHERE tiny = 3").await {
            QueryExecutionResult::ResultSet { rows, .. } => assert_eq!(rows.len(), 2),
            other => panic!("{engine:?}: {other:?}"),
        }
        assert!(matches!(
            run(connector, "UPDATE rowly_shape SET missing = 1").await,
            QueryExecutionResult::Error { code: Some(_), .. }
        ));
        if engine == Engine::Postgres {
            match run(connector, "SHOW search_path").await {
                QueryExecutionResult::ResultSet { rows, columns, .. } => {
                    assert_eq!((rows.len(), columns[0].name.as_str()), (1, "search_path"));
                }
                other => panic!("{other:?}"),
            }
            // La posicion del error es la del texto escrito, aunque se repita.
            for _ in 0..3 {
                match run(connector, "SELECT id, missing FROM rowly_shape").await {
                    QueryExecutionResult::Error { position, .. } => assert_eq!(position, Some(12)),
                    other => panic!("{other:?}"),
                }
            }
        } else {
            ok(engine, connector, "SET sql_mode = ''").await;
            ok(
                engine,
                connector,
                "INSERT INTO rowly_shape VALUES (3, 99999)",
            )
            .await;
            match run(connector, "SHOW WARNINGS").await {
                QueryExecutionResult::ResultSet { rows, .. } => {
                    assert_eq!(rows[0][1].as_deref(), Some("1264"), "{engine:?}");
                }
                other => panic!("{engine:?}: {other:?}"),
            }
            ok(engine, connector, "SET @a = 1").await;
            let empty = run(connector, "SHOW WARNINGS").await;
            assert!(
                !matches!(empty, QueryExecutionResult::Error { .. }),
                "{engine:?}: {empty:?}"
            );
            // Un listado sin filas conserva sus columnas.
            match run(connector, "SHOW TABLES LIKE 'rowly_nothing'").await {
                QueryExecutionResult::ResultSet { rows, columns, .. } => {
                    assert_eq!((rows.len(), columns.len()), (0, 1));
                }
                other => panic!("{engine:?}: {other:?}"),
            }
        }
    }
}

/// Miles de filas viajan juntas: cada sentencia responde por si misma, un
/// fallo dice cual fue y no queda nada de lo anterior.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_large_transaction_keeps_the_failing_row_and_leaves_nothing() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        ok(engine, &*connector, "DROP TABLE IF EXISTS batch_rows").await;
        ok(
            engine,
            &*connector,
            "CREATE TABLE batch_rows (id INT PRIMARY KEY, note VARCHAR(40))",
        )
        .await;
        let insert = |id: usize| TransactionStatement {
            sql: format!("INSERT INTO batch_rows (id, note)\nVALUES ({id}, 'a;b''c {id}');"),
            expect_one_row: false,
        };
        let update = |id: usize| TransactionStatement {
            sql: format!("UPDATE batch_rows SET note = 'x' WHERE id = {id};"),
            expect_one_row: true,
        };
        let count = async || {
            let counted = run(&*connector, "SELECT COUNT(*) FROM batch_rows").await;
            rows(engine, counted)[0][0].clone().unwrap()
        };

        let all: Vec<_> = (0..1200).map(insert).collect();
        // Repetida en medio de un lote: falla esa y no queda ninguna.
        let mut repeated = all.clone();
        repeated[777] = insert(3);
        let error = connector
            .execute_in_transaction(&repeated)
            .await
            .unwrap_err();
        assert_eq!(error.statement_index, Some(777), "{engine:?}: {error:?}");
        assert!(error.code.is_some(), "{engine:?}: {error:?}");
        assert_eq!(count().await, "0", "{engine:?}");

        assert_eq!(connector.execute_in_transaction(&all).await.unwrap(), 1200);
        assert_eq!(count().await, "1200", "{engine:?}");

        // Una fila que ya no esta, aunque las siguientes si entren.
        let edits = [update(1), update(5000), update(2)];
        let error = connector.execute_in_transaction(&edits).await.unwrap_err();
        assert_eq!(error.statement_index, Some(1), "{engine:?}: {error:?}");
        let untouched = run(
            &*connector,
            "SELECT COUNT(*) FROM batch_rows WHERE note = 'x'",
        )
        .await;
        assert_eq!(
            rows(engine, untouched)[0][0].as_deref(),
            Some("0"),
            "{engine:?}"
        );
        ok(engine, &*connector, "DROP TABLE batch_rows").await;

        // Sin transacciones no hay vuelta atras: tras una fila que ya no esta,
        // la siguiente no llega a correr.
        if engine != Engine::Postgres {
            for sql in [
                "CREATE TABLE batch_rows (id INT PRIMARY KEY, note VARCHAR(40)) ENGINE=MyISAM",
                "INSERT INTO batch_rows VALUES (2, 'a')",
            ] {
                ok(engine, &*connector, sql).await;
            }
            let edits = [update(1), update(2)];
            let error = connector.execute_in_transaction(&edits).await.unwrap_err();
            assert_eq!(error.statement_index, Some(0), "{engine:?}: {error:?}");
            let kept = run(&*connector, "SELECT note FROM batch_rows").await;
            assert_eq!(rows(engine, kept)[0][0].as_deref(), Some("a"), "{engine:?}");
            ok(engine, &*connector, "DROP TABLE batch_rows").await;
        }
    }
}

/// La grilla solo bloquea lo que SQL no deja escribir: una calculada o un
/// identity ALWAYS. Un autoincremental admite un valor explicito.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn only_columns_sql_refuses_to_write_are_locked() {
    for engine in selected(Engine::ALL) {
        let connector = connector(engine).await;
        let columns = if engine.is_mysql_family() {
            "id INT AUTO_INCREMENT PRIMARY KEY, a INT, total INT GENERATED ALWAYS AS (a + 1) STORED"
        } else {
            "id SERIAL PRIMARY KEY, a INT, total INT GENERATED ALWAYS AS (a + 1) STORED, \
             fixed INT GENERATED ALWAYS AS IDENTITY, open INT GENERATED BY DEFAULT AS IDENTITY"
        };
        ok(
            engine,
            &*connector,
            "DROP TABLE IF EXISTS rowly_test.locked_columns",
        )
        .await;
        ok(
            engine,
            &*connector,
            &format!("CREATE TABLE rowly_test.locked_columns ({columns})"),
        )
        .await;
        let schema = connector
            .introspect_schema(engine.scope())
            .await
            .unwrap_or_else(|error| panic!("{engine:?}: {error}"));
        ok(engine, &*connector, "DROP TABLE rowly_test.locked_columns").await;
        let table = schema
            .tables
            .iter()
            .find(|table| table.name == "locked_columns")
            .unwrap_or_else(|| panic!("{engine:?}: sin locked_columns"));
        let found: Vec<(&str, bool, Option<ColumnLock>)> = table
            .columns
            .iter()
            .map(|column| (column.name.as_str(), column.generated, column.locked))
            .collect();
        let mut expected = vec![
            ("id", true, None),
            ("a", false, None),
            ("total", true, Some(ColumnLock::Computed)),
        ];
        if !engine.is_mysql_family() {
            expected.push(("fixed", true, Some(ColumnLock::Identity)));
            expected.push(("open", true, None));
        }
        assert_eq!(found, expected, "{engine:?}");
    }
}
