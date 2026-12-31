//! El SQL que no escribio el usuario (el agente, un reporte), contra
//! servidores reales: corre en una conexion propia, una lectura no puede
//! modificar aunque lo intente por dentro, y se puede cancelar.
//! Necesita tools/test-dbs/up.sh:
//!   cargo test -p rowly-server-tests --test isolated -- --ignored --test-threads=1
use khipu_driver_core::{
    DbConnector, IsolatedAccess, QueryCancel, QueryExecutionOptions, QueryExecutionResult, TlsMode,
};
use khipu_engine::execution_guard::GuardOptions;
use khipu_engine::proposed_sql::{EffectRows, TypedValue, bind, effect};
use rowly_server_tests::*;
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

const T: &str = "rowly_test.isolated_t";

async fn isolated(
    connector: &dyn DbConnector,
    sql: &str,
    access: IsolatedAccess,
) -> QueryExecutionResult {
    connector
        .execute_isolated(
            sql,
            access,
            QueryExecutionOptions::rows(100),
            &QueryCancel::default(),
        )
        .await
}

async fn console(connector: &dyn DbConnector, sql: &str) -> QueryExecutionResult {
    let result = connector
        .execute_query(sql, QueryExecutionOptions::rows(100))
        .await;
    assert!(!is_error(&result), "{sql}: {}", error_text(&result));
    result
}

fn cell(result: &QueryExecutionResult) -> Option<&str> {
    match result {
        QueryExecutionResult::ResultSet { rows, .. } => rows.first()?.first()?.as_deref(),
        _ => None,
    }
}

async fn open(engine: Engine) -> Box<dyn DbConnector> {
    // Comprueba la version del servidor.
    Conn::open(engine).await;
    engine
        .connector(&engine.config_with_tls(TlsMode::Disabled))
        .await
        .expect("connect")
}

async fn with_table(engine: Engine) -> Box<dyn DbConnector> {
    let connector = open(engine).await;
    console(&*connector, &format!("DROP TABLE IF EXISTS {T}")).await;
    console(
        &*connector,
        &format!("CREATE TABLE {T} (id INT PRIMARY KEY, note TEXT)"),
    )
    .await;
    console(
        &*connector,
        &format!("INSERT INTO {T} VALUES (1, 'a'), (2, 'b')"),
    )
    .await;
    connector
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_read_cannot_modify_even_from_inside_a_function() {
    for engine in selected(Engine::ALL) {
        let connector = with_table(engine).await;
        let (create, drop): (&str, &str) = if engine.is_mysql_family() {
            (
                "CREATE FUNCTION rowly_test.sneaky() RETURNS INT MODIFIES SQL DATA BEGIN DELETE FROM rowly_test.isolated_t; RETURN 1; END",
                "DROP FUNCTION IF EXISTS rowly_test.sneaky",
            )
        } else {
            (
                "CREATE FUNCTION rowly_test.sneaky() RETURNS int LANGUAGE sql AS 'DELETE FROM rowly_test.isolated_t; SELECT 1'",
                "DROP FUNCTION IF EXISTS rowly_test.sneaky()",
            )
        };
        console(&*connector, drop).await;
        // Con log binario, MySQL pide SUPER para crear una funcion que escribe.
        let created = connector
            .execute_query(create, QueryExecutionOptions::rows(1))
            .await;
        let mut attempts = vec![format!("INSERT INTO {T} VALUES (3, 'c')")];
        if is_error(&created) {
            assert!(
                engine.is_mysql_family(),
                "{engine:?}: {}",
                error_text(&created)
            );
        } else {
            attempts.push("SELECT rowly_test.sneaky()".into());
        }
        if engine == Engine::Postgres {
            attempts.push(
                "SELECT set_config('transaction_read_only', 'off', true), rowly_test.sneaky()"
                    .into(),
            );
        }
        for sql in &attempts {
            let result = isolated(&*connector, sql, IsolatedAccess::ReadOnly).await;
            let QueryExecutionResult::Error { code, .. } = &result else {
                panic!("{engine:?}: {sql} corrio: {result:?}");
            };
            // Volver a lectura y escritura desde dentro tampoco se puede.
            let expected = if sql.contains("set_config") {
                "25001"
            } else {
                engine.dialect().definition().read_only_error
            };
            assert_eq!(
                code.as_deref(),
                Some(expected),
                "{engine:?} {sql}: {}",
                error_text(&result)
            );
        }
        let left = console(&*connector, &format!("SELECT COUNT(*) FROM {T}")).await;
        assert_eq!(cell(&left), Some("2"), "{engine:?}");
        console(&*connector, drop).await;
        console(&*connector, &format!("DROP TABLE {T}")).await;
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn the_console_session_is_neither_seen_nor_touched() {
    for engine in selected(Engine::ALL) {
        let connector = with_table(engine).await;
        console(&*connector, "BEGIN").await;
        console(
            &*connector,
            &format!("UPDATE {T} SET note = 'sin confirmar' WHERE id = 1"),
        )
        .await;
        let epoch = connector.console_epoch(0);
        let seen = isolated(
            &*connector,
            &format!("SELECT note FROM {T} WHERE id = 1"),
            IsolatedAccess::ReadOnly,
        )
        .await;
        assert_eq!(cell(&seen), Some("a"), "{engine:?}: {seen:?}");
        // Un error del agente no aborta la transaccion del usuario.
        assert!(is_error(
            &isolated(
                &*connector,
                "SELECT nada FROM nada",
                IsolatedAccess::ReadOnly
            )
            .await
        ));
        let written = isolated(
            &*connector,
            &format!("UPDATE {T} SET note = 'aprobada' WHERE id = 2"),
            IsolatedAccess::ReadWrite,
        )
        .await;
        assert!(
            matches!(
                written,
                QueryExecutionResult::Command {
                    affected_rows: 1,
                    ..
                }
            ),
            "{engine:?}: {written:?}"
        );
        assert_eq!(connector.console_epoch(0), epoch, "{engine:?}");
        console(&*connector, "ROLLBACK").await;
        let kept = console(&*connector, &format!("SELECT note FROM {T} WHERE id = 2")).await;
        assert_eq!(cell(&kept), Some("aprobada"), "{engine:?}");
        console(&*connector, &format!("DROP TABLE {T}")).await;
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn cancelling_interrupts_the_server_not_only_the_wait() {
    for engine in selected(Engine::ALL) {
        let connector = open(engine).await;
        let sleep = if engine.is_mysql_family() {
            "SELECT SLEEP(30) FROM (SELECT 1) AS t"
        } else {
            "SELECT pg_sleep(30)"
        };
        let cancel = QueryCancel::default();
        let started = Instant::now();
        let (_, stopped) = tokio::join!(
            connector.execute_isolated(
                sleep,
                IsolatedAccess::ReadOnly,
                QueryExecutionOptions::rows(1),
                &cancel
            ),
            async {
                tokio::time::sleep(Duration::from_millis(500)).await;
                connector.cancel_query(&cancel).await
            }
        );
        stopped.expect("cancel");
        assert!(started.elapsed() < Duration::from_secs(5), "{engine:?}");
        let running = if engine.is_mysql_family() {
            "SELECT COUNT(*) FROM information_schema.processlist WHERE info LIKE 'SELECT SLEEP%'"
        } else {
            "SELECT COUNT(*) FROM pg_stat_activity WHERE state = 'active' AND query LIKE 'SELECT pg_sleep%'"
        };
        assert_eq!(
            cell(&console(&*connector, running).await),
            Some("0"),
            "{engine:?}"
        );
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn bytes_limit_the_result_too() {
    for engine in selected(Engine::ALL) {
        let connector = open(engine).await;
        let row = "SELECT REPEAT('x', 1000) AS a";
        let sql = [row; 20].join(" UNION ALL ");
        let result = connector
            .execute_isolated(
                &sql,
                IsolatedAccess::ReadOnly,
                QueryExecutionOptions {
                    max_rows: 100,
                    max_bytes: 4500,
                    session: 0,
                    limited_read: false,
                    keeps_transaction: false,
                },
                &QueryCancel::default(),
            )
            .await;
        assert!(
            matches!(
                result,
                QueryExecutionResult::ResultSet {
                    row_count: 4,
                    truncated: true,
                    ..
                }
            ),
            "{engine:?}: {}",
            error_text(&result)
        );
        // Una sola fila que no cabe: no se entrega, y se dice.
        let huge = connector
            .execute_isolated(
                "SELECT REPEAT('x', 5000) AS a",
                IsolatedAccess::ReadOnly,
                QueryExecutionOptions {
                    max_rows: 100,
                    max_bytes: 4500,
                    session: 0,
                    limited_read: false,
                    keeps_transaction: false,
                },
                &QueryCancel::default(),
            )
            .await;
        assert!(
            matches!(
                huge,
                QueryExecutionResult::ResultSet {
                    row_count: 0,
                    truncated: true,
                    ..
                }
            ),
            "{engine:?}: {}",
            error_text(&huge)
        );
    }
}

/// Lo que el motor lee de cada literal es el valor que se dio.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn typed_parameters_reach_the_server_as_their_value() {
    for engine in selected(Engine::ALL) {
        let connector = open(engine).await;
        let hard = "ñ'\\\"; DROP TABLE x; -- €";
        let params: BTreeMap<String, TypedValue> = [
            ("texto", TypedValue::Text(hard.into())),
            ("entero", TypedValue::Integer(-42)),
            ("decimal", TypedValue::Decimal("-12.50".into())),
            ("logico", TypedValue::Boolean(true)),
            ("fecha", TypedValue::Date("2026-02-28".into())),
            ("hora", TypedValue::Time("23:59:01".into())),
            (
                "momento",
                TypedValue::DateTime("2026-02-28T23:59:01".into()),
            ),
            ("nada", TypedValue::Null),
        ]
        .into_iter()
        .map(|(name, value)| (name.to_string(), value))
        .collect();
        let text = if engine.is_mysql_family() {
            "CHAR"
        } else {
            "TEXT"
        };
        let sql = format!(
            "SELECT :texto AS a, CAST(1 -:entero AS {text}) AS b, CAST(:decimal AS {text}) AS c, \
             CASE WHEN :logico THEN 'si' ELSE 'no' END AS d, CAST(:fecha AS {text}) AS e, \
             CAST(:hora AS {text}) AS f, CAST(:momento AS {text}) AS g, :nada AS h"
        );
        let bound = bind(&sql, &params, engine.dialect(), GuardOptions::default()).expect("bind");
        let result = isolated(&*connector, &bound, IsolatedAccess::ReadOnly).await;
        let QueryExecutionResult::ResultSet { rows, .. } = &result else {
            panic!("{engine:?} {bound}: {}", error_text(&result));
        };
        let row: Vec<Option<&str>> = rows[0].iter().map(Option::as_deref).collect();
        assert_eq!(
            row,
            [
                Some(hard),
                Some("43"),
                Some("-12.50"),
                Some("si"),
                Some("2026-02-28"),
                Some("23:59:01"),
                Some("2026-02-28 23:59:01"),
                None
            ],
            "{engine:?}"
        );
    }
}

/// Lo que el dialogo anuncia («2 filas») es lo que la sentencia cambia.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn the_announced_effect_matches_what_happens() {
    for engine in selected(Engine::ALL) {
        let connector = with_table(engine).await;
        for sql in [
            format!("UPDATE {T} SET note = 'z' WHERE id >= 1 AND note <> 'z'"),
            format!("DELETE FROM {T} WHERE id = 2"),
            format!("DELETE FROM {T}"),
        ] {
            let EffectRows::Count(count) =
                effect(&sql, engine.dialect(), GuardOptions::default()).rows
            else {
                panic!("{engine:?}: sin conteo para {sql}");
            };
            let announced = isolated(&*connector, &count, IsolatedAccess::ReadOnly).await;
            let done = isolated(&*connector, &sql, IsolatedAccess::ReadWrite).await;
            let QueryExecutionResult::Command { affected_rows, .. } = done else {
                panic!("{engine:?} {sql}: {done:?}");
            };
            assert_eq!(
                cell(&announced),
                Some(affected_rows.to_string().as_str()),
                "{engine:?} {sql}"
            );
        }
        console(&*connector, &format!("DROP TABLE {T}")).await;
    }
}

/// Un RETURNING con mas filas de las que se guardan se confirma entero: cortar
/// el envio antes del commit lo desharia y la app diria que se hizo.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_change_that_returns_many_rows_is_still_committed() {
    for engine in selected([Engine::MariaDb, Engine::Postgres]) {
        let connector = with_table(engine).await;
        let series = if matches!(engine, Engine::Postgres) {
            "SELECT i, REPEAT('x', 200) FROM generate_series(10, 20009) AS s(i)"
        } else {
            "SELECT seq, REPEAT('x', 200) FROM seq_10_to_20009"
        };
        let sql = format!("INSERT INTO {T} {series} RETURNING id, note");
        let done = isolated(&*connector, &sql, IsolatedAccess::ReadWrite).await;
        let QueryExecutionResult::ResultSet {
            rows,
            truncated: true,
            ..
        } = &done
        else {
            panic!("{engine:?}: {}", error_text(&done));
        };
        assert_eq!(rows.len(), 100, "{engine:?}");
        let count = console(&*connector, &format!("SELECT COUNT(*) FROM {T}")).await;
        assert_eq!(cell(&count), Some("20002"), "{engine:?}");
        console(&*connector, &format!("DROP TABLE {T}")).await;
    }
}
