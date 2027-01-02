//! Renombrar, duplicar, vaciar y eliminar desde el explorador, contra
//! servidores reales: se aplica con el mismo servicio de la app y se mira
//! como queda todo.
//!   cargo test -p rowly-server-tests --test object_actions -- --ignored --test-threads=1
use khipu_driver_core::{DbConnector, QueryExecutionOptions, QueryExecutionResult, TlsMode};
use khipu_engine::object_actions::{ActionPlan, ObjectAction, Precision};
use khipu_engine::object_source::{ObjectKind, ObjectRef};
use rowly_server_tests::*;
use service::ActionOutcome;

#[path = "../../../app/src-tauri/src/services/object_actions.rs"]
mod service;

const SCOPE: &str = "rowly_acciones";

/// Quien puede todo: en MySQL el usuario de prueba no lee los permisos.
async fn owner(engine: Engine) -> Box<dyn DbConnector> {
    Conn::open(engine).await;
    let mut config = engine.config_with_tls(TlsMode::Disabled);
    if engine.is_mysql_family() {
        config.username = "root".into();
    }
    engine.connector(&config).await.expect("conexion de prueba")
}

async fn run(db: &dyn DbConnector, statements: &[&str]) {
    let statements: Vec<String> = statements.iter().map(|sql| sql.to_string()).collect();
    if let Err(error) = db.execute_script(&statements).await {
        panic!("{:?}: {}", error.statement_index, error.message);
    }
}

/// La primera columna de cada fila.
async fn read(db: &dyn DbConnector, sql: &str) -> Result<String, String> {
    match db
        .execute_query(sql, QueryExecutionOptions::rows(100))
        .await
    {
        QueryExecutionResult::ResultSet { rows, .. } => Ok(rows
            .iter()
            .map(|row| row[0].clone().unwrap_or_default())
            .collect::<Vec<_>>()
            .join(",")),
        QueryExecutionResult::Error { message, .. } => Err(message.to_string()),
        other => panic!("{sql}: {other:?}"),
    }
}

async fn first(db: &dyn DbConnector, sql: &str) -> String {
    read(db, sql)
        .await
        .unwrap_or_else(|error| panic!("{sql}: {error}"))
}

fn object(kind: ObjectKind, name: &str) -> ObjectRef {
    ObjectRef {
        kind,
        schema: SCOPE.into(),
        name: name.into(),
        arguments: String::new(),
        table: if kind == ObjectKind::Trigger {
            "pedidos".into()
        } else {
            String::new()
        },
    }
}

fn rename(to: &str) -> ObjectAction {
    ObjectAction::Rename { to: to.into() }
}

fn duplicate(to: &str, rows: bool) -> ObjectAction {
    ObjectAction::Duplicate {
        to: to.into(),
        rows,
    }
}

async fn review(
    db: &dyn DbConnector,
    engine: Engine,
    object: &ObjectRef,
    action: &ObjectAction,
) -> ActionPlan {
    let dialect = engine.dialect();
    service::review(db, dialect, dialect.backslash_escapes(), object, action)
        .await
        .unwrap_or_else(|error| panic!("{engine:?} {} {action:?}: {error}", object.name))
}

/// Revisar y aplicar lo revisado, como la app.
async fn act(
    db: &dyn DbConnector,
    engine: Engine,
    object: &ObjectRef,
    action: &ObjectAction,
) -> Result<ActionPlan, String> {
    let plan = review(db, engine, object, action).await;
    let dialect = engine.dialect();
    let escapes = dialect.backslash_escapes();
    match service::apply(db, dialect, escapes, object, action, &plan.statements).await {
        Ok(ActionOutcome::Applied { warning: None }) => Ok(plan),
        Ok(ActionOutcome::Failed {
            message,
            unsure: false,
        }) => Err(message.to_string()),
        other => panic!("{engine:?} {} {action:?}: {other:?}", object.name),
    }
}

async fn done(
    db: &dyn DbConnector,
    engine: Engine,
    object: &ObjectRef,
    action: &ObjectAction,
) -> ActionPlan {
    act(db, engine, object, action)
        .await
        .unwrap_or_else(|error| panic!("{engine:?} {} {action:?}: {error}", object.name))
}

const MYSQL: &[&str] = &[
    "DROP DATABASE IF EXISTS rowly_acciones",
    "CREATE DATABASE rowly_acciones",
    "USE rowly_acciones",
    "CREATE TABLE clientes (id int AUTO_INCREMENT PRIMARY KEY, nombre varchar(20), largo int GENERATED ALWAYS AS (char_length(nombre)) STORED, visto datetime, UNIQUE KEY por_nombre (nombre))",
    "SET sql_mode = 'NO_AUTO_VALUE_ON_ZERO'",
    "INSERT INTO clientes (id, nombre, visto) VALUES (0, 'Ana', '0000-00-00 00:00:00'), (7, 'Luis', NULL)",
    "SET sql_mode = DEFAULT",
    "CREATE TABLE pedidos (id int PRIMARY KEY, cliente int, FOREIGN KEY (cliente) REFERENCES clientes (id))",
    "CREATE TRIGGER marca BEFORE INSERT ON pedidos FOR EACH ROW SET NEW.id = NEW.id",
    "CREATE VIEW activos AS SELECT id, nombre FROM clientes",
    "CREATE FUNCTION suma(a int) RETURNS int DETERMINISTIC RETURN a + 1",
    "CREATE VIEW sumas AS SELECT suma(1) AS dos",
    "DROP USER IF EXISTS rowly_ve@'%'",
    "CREATE USER rowly_ve@'%' IDENTIFIED BY 'Rowly_123'",
    "GRANT SELECT, INSERT ON rowly_acciones.clientes TO rowly_ve@'%' WITH GRANT OPTION",
    "GRANT UPDATE (nombre) ON rowly_acciones.clientes TO rowly_ve@'%'",
];

const POSTGRES: &[&str] = &[
    "DROP SCHEMA IF EXISTS rowly_acciones CASCADE",
    "CREATE SCHEMA rowly_acciones",
    "SET search_path = rowly_acciones",
    "CREATE TABLE clientes (id serial PRIMARY KEY, nombre text UNIQUE, largo int GENERATED ALWAYS AS (length(nombre)) STORED, turno int GENERATED ALWAYS AS IDENTITY)",
    "INSERT INTO clientes (nombre) VALUES ('Ana'), ('Luis')",
    "CREATE TABLE pedidos (id int PRIMARY KEY, cliente int REFERENCES clientes)",
    "CREATE FUNCTION pone() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$",
    "CREATE TRIGGER marca BEFORE INSERT ON pedidos FOR EACH ROW EXECUTE FUNCTION pone()",
    "CREATE VIEW activos AS SELECT id, nombre FROM clientes",
    "CREATE MATERIALIZED VIEW resumen AS SELECT count(*) AS n FROM clientes",
    "CREATE FUNCTION suma(a int) RETURNS int LANGUAGE sql AS 'SELECT a + 1'",
    "CREATE FUNCTION suma(a text) RETURNS int LANGUAGE sql AS 'SELECT 7'",
    "CREATE VIEW sumas AS SELECT suma(1) AS dos",
    "GRANT SELECT ON clientes TO pg_monitor",
    "CREATE TABLE ventas (dia int) PARTITION BY RANGE (dia)",
    "CREATE TABLE ventas_1 PARTITION OF ventas FOR VALUES FROM (0) TO (10)",
    "INSERT INTO ventas VALUES (1), (2), (3)",
];

async fn prepared(engine: Engine) -> Box<dyn DbConnector> {
    let db = owner(engine).await;
    run(
        db.as_ref(),
        if engine.is_mysql_family() {
            MYSQL
        } else {
            POSTGRES
        },
    )
    .await;
    db
}

async fn clean(db: &dyn DbConnector, engine: Engine) {
    if engine.is_mysql_family() {
        run(db, &[MYSQL[0], "DROP USER IF EXISTS rowly_ve@'%'"]).await;
    } else {
        run(db, &POSTGRES[..1]).await;
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_renamed_object_keeps_what_was_its_own() {
    for engine in selected(Engine::ALL) {
        let db = prepared(engine).await;
        let db = db.as_ref();
        let mysql = engine.is_mysql_family();
        let plan = done(
            db,
            engine,
            &object(ObjectKind::Table, "clientes"),
            &rename("Gente ñ"),
        )
        .await;
        // Lo que se dice que se rompe es lo que se rompe.
        let view = read(db, "SELECT COUNT(*) FROM rowly_acciones.activos").await;
        if mysql {
            assert_eq!(plan.breaks, ["activos"], "{engine:?}");
            assert!(view.is_err(), "{engine:?}");
            let privileges = |name: &str| {
                format!(
                    "SELECT (SELECT COUNT(*) FROM mysql.tables_priv WHERE Db = 'rowly_acciones' AND Table_name = '{name}') \
                       + (SELECT COUNT(*) FROM mysql.columns_priv WHERE Db = 'rowly_acciones' AND Table_name = '{name}')"
                )
            };
            assert_eq!(first(db, &privileges("clientes")).await, "0", "{engine:?}");
            let moved = "SELECT CONCAT(Table_priv, '|', Column_priv) FROM mysql.tables_priv WHERE Table_name = 'Gente ñ'";
            assert_eq!(
                first(db, moved).await,
                "Select,Insert,Grant|Update",
                "{engine:?}"
            );
        } else {
            assert!(plan.breaks.is_empty(), "{engine:?}");
            assert_eq!(view.as_deref(), Ok("2"), "{engine:?}");
            let can = "SELECT has_table_privilege('pg_monitor', 'rowly_acciones.\"Gente ñ\"', 'SELECT')::text";
            assert_eq!(first(db, can).await, "true");
        }
        done(
            db,
            engine,
            &object(ObjectKind::View, "sumas"),
            &rename("totales"),
        )
        .await;
        assert_eq!(
            first(db, "SELECT dos FROM rowly_acciones.totales").await,
            "2"
        );
        if !mysql {
            done(
                db,
                engine,
                &object(ObjectKind::MaterializedView, "resumen"),
                &rename("r2"),
            )
            .await;
            done(
                db,
                engine,
                &object(ObjectKind::Trigger, "marca"),
                &rename("marca2"),
            )
            .await;
            let mut text = object(ObjectKind::Function, "suma");
            text.arguments = "a text".into();
            done(db, engine, &text, &rename("resta")).await;
            assert_eq!(
                first(
                    db,
                    "SELECT rowly_acciones.resta('x') + rowly_acciones.suma(1)"
                )
                .await,
                "9"
            );
        }
        // A un nombre que ya esta: nada cambia.
        let taken = act(
            db,
            engine,
            &object(ObjectKind::Table, "pedidos"),
            &rename("Gente ñ"),
        )
        .await;
        assert!(taken.is_err(), "{engine:?}");
        assert_eq!(
            first(db, "SELECT COUNT(*) FROM rowly_acciones.pedidos").await,
            "0"
        );
        clean(db, engine).await;
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_copy_has_the_same_rows_and_numbers_of_its_own() {
    for engine in selected(Engine::ALL) {
        let db = prepared(engine).await;
        let db = db.as_ref();
        let mysql = engine.is_mysql_family();
        let table = object(ObjectKind::Table, "clientes");
        let plan = done(db, engine, &table, &duplicate("copia", true)).await;
        assert_eq!(
            (plan.rows, plan.precision),
            (Some(2), Precision::Exact),
            "{engine:?}"
        );
        let all = |name: &str| {
            let columns = if mysql {
                "CONCAT_WS('|', id, nombre, largo, visto)"
            } else {
                "concat_ws('|', id, nombre, largo, turno)"
            };
            format!("SELECT {columns} FROM rowly_acciones.{name} ORDER BY id")
        };
        assert_eq!(
            first(db, &all("copia")).await,
            first(db, &all("clientes")).await,
            "{engine:?}"
        );
        // La copia sigue contando sola, y la original no se entera.
        run(
            db,
            &["INSERT INTO rowly_acciones.copia (nombre) VALUES ('Eva')"],
        )
        .await;
        run(
            db,
            &["INSERT INTO rowly_acciones.clientes (nombre) VALUES ('Eva')"],
        )
        .await;
        assert_eq!(
            first(db, &all("copia")).await,
            first(db, &all("clientes")).await,
            "{engine:?}"
        );
        let again = act(db, engine, &table, &duplicate("copia", true)).await;
        assert!(again.is_err(), "{engine:?}");
        // La que ya estaba no se toca al fallar.
        assert_eq!(
            first(db, "SELECT COUNT(*) FROM rowly_acciones.copia").await,
            "3",
            "{engine:?}"
        );
        done(db, engine, &table, &duplicate("vacia", false)).await;
        assert_eq!(
            first(db, "SELECT COUNT(*) FROM rowly_acciones.vacia").await,
            "0"
        );
        done(
            db,
            engine,
            &object(ObjectKind::Table, "copia"),
            &ObjectAction::Drop,
        )
        .await;
        run(
            db,
            &["INSERT INTO rowly_acciones.clientes (nombre) VALUES ('Sol')"],
        )
        .await;
        clean(db, engine).await;
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn what_others_use_is_named_and_stays() {
    for engine in selected(Engine::ALL) {
        let db = prepared(engine).await;
        let db = db.as_ref();
        let mysql = engine.is_mysql_family();
        let clients = object(ObjectKind::Table, "clientes");
        for action in [ObjectAction::Truncate, ObjectAction::Drop] {
            let plan = review(db, engine, &clients, &action).await;
            let by: &[&str] = match (&action, mysql) {
                (ObjectAction::Drop, false) => &["activos", "pedidos", "resumen"],
                _ => &["pedidos"],
            };
            assert_eq!(plan.used_by, by, "{engine:?} {action:?}");
            // El servidor opina lo mismo.
            assert!(
                act(db, engine, &clients, &action).await.is_err(),
                "{engine:?}"
            );
            assert_eq!(
                first(db, "SELECT COUNT(*) FROM rowly_acciones.clientes").await,
                "2"
            );
        }
        let suma = ObjectRef {
            arguments: if mysql { "" } else { "a integer" }.into(),
            ..object(ObjectKind::Function, "suma")
        };
        let plan = review(db, engine, &suma, &ObjectAction::Drop).await;
        if mysql {
            assert_eq!(plan.breaks, ["sumas"], "{engine:?}");
        } else {
            assert_eq!(plan.used_by, ["sumas"], "{engine:?}");
            assert!(act(db, engine, &suma, &ObjectAction::Drop).await.is_err());
            let sales = object(ObjectKind::Table, "ventas");
            let plan = review(db, engine, &sales, &ObjectAction::Drop).await;
            assert_eq!(plan.includes, ["ventas_1"]);
            assert!(plan.used_by.is_empty());
        }

        for (kind, name) in [
            (ObjectKind::Trigger, "marca"),
            (ObjectKind::View, "sumas"),
            (ObjectKind::View, "activos"),
            (ObjectKind::Table, "pedidos"),
        ] {
            done(db, engine, &object(kind, name), &ObjectAction::Drop).await;
        }
        done(db, engine, &suma, &ObjectAction::Drop).await;
        // Sin nadie que la use, ya se puede.
        done(db, engine, &clients, &ObjectAction::Truncate).await;
        assert_eq!(
            first(db, "SELECT COUNT(*) FROM rowly_acciones.clientes").await,
            "0"
        );
        if !mysql {
            done(
                db,
                engine,
                &object(ObjectKind::MaterializedView, "resumen"),
                &ObjectAction::Drop,
            )
            .await;
        }
        done(db, engine, &clients, &ObjectAction::Drop).await;
        assert!(
            read(db, "SELECT 1 FROM rowly_acciones.clientes")
                .await
                .is_err()
        );
        clean(db, engine).await;
    }
}

/// Entre verlo y aceptarlo cambio lo que se ejecutaria: se vuelve a enseñar.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn what_runs_is_what_was_reviewed() {
    for engine in selected(Engine::ALL) {
        let db = prepared(engine).await;
        let db = db.as_ref();
        let dialect = engine.dialect();
        let table = object(ObjectKind::Table, "clientes");
        let action = duplicate("copia", true);
        let plan = review(db, engine, &table, &action).await;
        run(
            db,
            &["ALTER TABLE rowly_acciones.clientes ADD COLUMN nueva int"],
        )
        .await;
        let outcome = service::apply(
            db,
            dialect,
            dialect.backslash_escapes(),
            &table,
            &action,
            &plan.statements,
        )
        .await;
        assert!(
            matches!(&outcome, Ok(ActionOutcome::Changed { plan: now }) if now.statements != plan.statements),
            "{engine:?}: {outcome:?}"
        );
        assert!(
            read(db, "SELECT 1 FROM rowly_acciones.copia")
                .await
                .is_err()
        );
        clean(db, engine).await;
    }
}
