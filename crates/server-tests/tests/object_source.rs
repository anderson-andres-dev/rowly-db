//! Ver y cambiar el codigo de rutinas y triggers contra servidores reales: se
//! aplica con el mismo servicio de la app, y se mira como queda el objeto.
//!   cargo test -p rowly-server-tests --test object_source -- --ignored --test-threads=1
use khipu_driver_core::{DbConnector, QueryExecutionOptions, QueryExecutionResult, TlsMode};
use khipu_engine::object_source::{ObjectKind, ObjectRef, ObjectSource};
use rowly_server_tests::*;
use service::{Left, Outcome, Review};

#[path = "../../../app/src-tauri/src/services/object_source.rs"]
mod service;

const SCOPE: &str = "rowly_rutinas";

async fn connect(engine: Engine, user: &str, password: &str) -> Box<dyn DbConnector> {
    let mut config = engine.config_with_tls(TlsMode::Disabled);
    config.username = user.into();
    config.password = password.into();
    engine.connector(&config).await.expect("conexion de prueba")
}

/// Quien puede todo: en MySQL el usuario de prueba no lee los permisos.
async fn owner(engine: Engine) -> Box<dyn DbConnector> {
    Conn::open(engine).await;
    let user = if engine.is_mysql_family() {
        "root"
    } else {
        "rowly"
    };
    connect(engine, user, "rowly").await
}

async fn run(db: &dyn DbConnector, statements: &[&str]) {
    let statements: Vec<String> = statements.iter().map(|sql| sql.to_string()).collect();
    if let Err(error) = db.execute_script(&statements).await {
        panic!("{:?}: {}", error.statement_index, error.message);
    }
}

async fn clean(db: &dyn DbConnector, engine: Engine) {
    if engine.is_mysql_family() {
        let users = "DROP USER IF EXISTS rowly_lee@'%', rowly_borra@'%'";
        run(db, &[MYSQL[0], users]).await;
    } else {
        run(db, &POSTGRES[..1]).await;
    }
}

async fn first(db: &dyn DbConnector, sql: &str) -> String {
    match db
        .execute_query(sql, QueryExecutionOptions::rows(100))
        .await
    {
        QueryExecutionResult::ResultSet { rows, .. } => rows
            .iter()
            .map(|row| row[0].clone().unwrap_or_default())
            .collect::<Vec<_>>()
            .join(","),
        other => panic!("{sql}: {other:?}"),
    }
}

fn object(kind: ObjectKind, name: &str, arguments: &str) -> ObjectRef {
    ObjectRef {
        kind,
        schema: SCOPE.into(),
        name: name.into(),
        arguments: arguments.into(),
        table: if kind == ObjectKind::Trigger {
            "t".into()
        } else {
            String::new()
        },
    }
}

async fn open(db: &dyn DbConnector, engine: Engine, object: &ObjectRef) -> ObjectSource {
    service::load(
        db,
        engine.dialect(),
        engine.dialect().backslash_escapes(),
        object,
    )
    .await
    .unwrap_or_else(|error| panic!("{engine:?} {}: {error}", object.name))
}

/// Lo que hace la app: revisar y, si se puede, aplicar lo revisado.
async fn save(
    db: &dyn DbConnector,
    engine: Engine,
    original: &ObjectSource,
    draft: &str,
) -> Outcome {
    let (dialect, escapes) = (engine.dialect(), engine.dialect().backslash_escapes());
    match service::review(db, dialect, escapes, original, draft, false).await {
        Ok(Review::Ready { source, .. }) => service::apply(db, dialect, escapes, &source, draft)
            .await
            .unwrap_or_else(|error| panic!("{engine:?}: {error}")),
        other => panic!("{engine:?}: {other:?}\n{draft}"),
    }
}

async fn saved(
    db: &dyn DbConnector,
    engine: Engine,
    original: &ObjectSource,
    draft: &str,
) -> ObjectSource {
    match save(db, engine, original, draft).await {
        Outcome::Applied {
            source: Some(source),
            warning: None,
        } => *source,
        other => panic!("{engine:?}: {other:?}\n{draft}"),
    }
}

async fn refused(
    db: &dyn DbConnector,
    engine: Engine,
    original: &ObjectSource,
    draft: &str,
) -> (String, Left) {
    match save(db, engine, original, draft).await {
        Outcome::Failed { message, left, .. } => (message.to_string(), left),
        other => panic!("{engine:?}: {other:?}\n{draft}"),
    }
}

const MYSQL: &[&str] = &[
    "DROP DATABASE IF EXISTS rowly_rutinas",
    "CREATE DATABASE rowly_rutinas",
    "USE rowly_rutinas",
    "CREATE TABLE t (id int, v int)",
    "SET sql_mode = 'ANSI_QUOTES,STRICT_TRANS_TABLES'",
    "CREATE FUNCTION suma(a int) RETURNS int DETERMINISTIC COMMENT 'ñandú' RETURN a + 1",
    "CREATE PROCEDURE lista(IN p int) BEGIN IF p > 0 THEN SELECT 'a;b' AS \"x\"; END IF; END",
    "SET sql_mode = DEFAULT",
    "CREATE TRIGGER t1 BEFORE INSERT ON t FOR EACH ROW SET NEW.v = 1",
    "CREATE TRIGGER t2 BEFORE INSERT ON t FOR EACH ROW SET NEW.v = NEW.v * 10",
    "CREATE TRIGGER t3 BEFORE INSERT ON t FOR EACH ROW SET NEW.v = NEW.v + 5",
    "DROP USER IF EXISTS rowly_lee@'%', rowly_borra@'%'",
    "CREATE USER rowly_lee@'%' IDENTIFIED BY 'Rowly_123', rowly_borra@'%' IDENTIFIED BY 'Rowly_123'",
    "GRANT SELECT, INSERT ON rowly_test.* TO rowly_lee@'%', rowly_borra@'%'",
    "GRANT EXECUTE ON FUNCTION rowly_rutinas.suma TO rowly_lee@'%' WITH GRANT OPTION",
    "GRANT EXECUTE ON rowly_rutinas.* TO rowly_lee@'%'",
    "GRANT SELECT, TRIGGER, EXECUTE, ALTER ROUTINE ON rowly_rutinas.* TO rowly_borra@'%'",
];

const POSTGRES: &[&str] = &[
    "DROP SCHEMA IF EXISTS rowly_rutinas CASCADE",
    "CREATE SCHEMA rowly_rutinas",
    "SET search_path = rowly_rutinas",
    "CREATE TABLE t (id int, v int)",
    "CREATE FUNCTION suma(a int DEFAULT 5) RETURNS int LANGUAGE sql AS 'SELECT a + 1'",
    "CREATE FUNCTION suma(a text) RETURNS int LANGUAGE sql AS 'SELECT 7'",
    "CREATE FUNCTION atomica(a int) RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT a; SELECT CASE WHEN a > 1 THEN 2 ELSE 3 END; END",
    "CREATE PROCEDURE lista(IN p int) LANGUAGE plpgsql AS $$ BEGIN PERFORM 1; END $$",
    "CREATE FUNCTION pone() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.v := 1; RETURN NEW; END $$",
    "CREATE TRIGGER \"T uno\" BEFORE INSERT OR UPDATE OF v ON t FOR EACH ROW WHEN (NEW.id > 0) EXECUTE FUNCTION pone()",
    "COMMENT ON TRIGGER \"T uno\" ON t IS 'nota''s'",
    "ALTER TABLE t DISABLE TRIGGER \"T uno\"",
    "CREATE CONSTRAINT TRIGGER ct AFTER INSERT ON t DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pone()",
    "COMMENT ON TRIGGER ct ON t IS 'diferido'",
];

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn every_object_is_read_and_saved_again_without_losing_anything() {
    for engine in selected(Engine::ALL) {
        let db = owner(engine).await;
        let db = db.as_ref();
        let mysql = engine.is_mysql_family();
        run(db, if mysql { MYSQL } else { POSTGRES }).await;
        let mut objects = vec![
            object(
                ObjectKind::Procedure,
                "lista",
                if mysql { "" } else { "IN p integer" },
            ),
            object(
                ObjectKind::Function,
                "suma",
                if mysql { "" } else { "a integer DEFAULT 5" },
            ),
        ];
        let triggers: &[&str] = if mysql {
            &["t1", "t2", "t3"]
        } else {
            &["T uno", "ct"]
        };
        objects.extend(
            triggers
                .iter()
                .map(|name| object(ObjectKind::Trigger, name, "")),
        );
        if !mysql {
            objects.push(object(ObjectKind::Function, "suma", "a text"));
            objects.push(object(ObjectKind::Function, "atomica", "a integer"));
        }
        for object in &objects {
            let original = open(db, engine, object).await;
            let source = original.source.clone().expect("se ve");
            let again = saved(db, engine, &original, &source).await;
            assert_eq!(again, original, "{engine:?} {}", object.name);
        }
        if mysql {
            run(db, &["INSERT INTO rowly_rutinas.t (id) VALUES (1)"]).await;
            assert_eq!(
                first(db, "SELECT v FROM rowly_rutinas.t").await,
                "15",
                "{engine:?}: orden"
            );
            assert!(first(db, "SELECT SQL_MODE FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = 'rowly_rutinas' AND ROUTINE_NAME = 'lista'").await.contains("ANSI_QUOTES"));
            let reader = connect(engine, "rowly_lee", "Rowly_123").await;
            assert_eq!(
                first(reader.as_ref(), "SELECT rowly_rutinas.suma(1)").await,
                "2"
            );
        } else {
            let state = "SELECT tgname || tgenabled::text || obj_description(oid, 'pg_trigger') FROM pg_trigger WHERE tgrelid = 'rowly_rutinas.t'::regclass AND NOT tgisinternal ORDER BY tgname COLLATE \"C\"";
            assert_eq!(
                first(db, state).await,
                "T unoDnota's,ctOdiferido",
                "{engine:?}"
            );
        }
        clean(db, engine).await;
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_change_is_applied_and_a_wrong_one_leaves_the_object_as_it_was() {
    for engine in selected(Engine::ALL) {
        let db = owner(engine).await;
        let db = db.as_ref();
        let mysql = engine.is_mysql_family();
        run(db, if mysql { MYSQL } else { POSTGRES }).await;

        let suma = object(
            ObjectKind::Function,
            "suma",
            if mysql { "" } else { "a integer DEFAULT 5" },
        );
        let original = open(db, engine, &suma).await;
        let source = original.source.clone().unwrap();
        let changed = saved(db, engine, &original, &source.replace("a + 1", "a + 2")).await;
        assert_eq!(
            first(db, "SELECT rowly_rutinas.suma(1)").await,
            "3",
            "{engine:?}"
        );

        // Abierto antes de ese cambio, avisa en vez de pisarlo.
        let dialect = engine.dialect();
        let stale = service::review(
            db,
            dialect,
            dialect.backslash_escapes(),
            &original,
            &source,
            false,
        )
        .await;
        assert!(
            matches!(stale, Ok(Review::Stale { .. })),
            "{engine:?}: {stale:?}"
        );

        let source = changed.source.clone().unwrap();
        let (message, left) =
            refused(db, engine, &changed, &source.replace("a + 2", "a + + * 2")).await;
        assert_eq!(left, Left::Intact, "{engine:?}: {message}");
        assert_eq!(open(db, engine, &suma).await, changed, "{engine:?}");

        // Lo que solo se sabe al crearlo.
        let name = if mysql { "t2" } else { "ct" };
        let trigger = open(db, engine, &object(ObjectKind::Trigger, name, "")).await;
        let source = trigger.source.clone().unwrap();
        let wrong = if mysql {
            source.replace("NEW.v", "NEW.zz")
        } else {
            source.replace("pone()", "nada()")
        };
        let (message, left) = refused(db, engine, &trigger, &wrong).await;
        assert_eq!(left, Left::Intact, "{engine:?}: {message}");
        assert_eq!(
            open(db, engine, &trigger.object).await,
            trigger,
            "{engine:?}"
        );
        clean(db, engine).await;
    }
}

/// Puede borrar pero no crear: un `DROP` a ciegas perderia el objeto.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn without_permission_to_create_nothing_is_dropped() {
    for engine in selected([Engine::MySql, Engine::MariaDb]) {
        let admin = owner(engine).await;
        run(admin.as_ref(), MYSQL).await;
        let db = connect(engine, "rowly_borra", "Rowly_123").await;
        for (kind, name) in [
            (ObjectKind::Function, "suma"),
            (ObjectKind::Procedure, "lista"),
            (ObjectKind::Trigger, "t1"),
        ] {
            let seen = open(db.as_ref(), engine, &object(kind, name, "")).await;
            let Some(source) = seen.source.clone() else {
                // Sin permiso para verlo: se abre con quien si puede.
                assert!(seen.missing_privilege.is_some(), "{engine:?} {name}");
                continue;
            };
            let (message, left) = refused(db.as_ref(), engine, &seen, &source).await;
            assert_eq!(left, Left::Intact, "{engine:?} {name}: {message}");
            let still = open(admin.as_ref(), engine, &seen.object).await;
            assert_eq!(
                still.source.as_deref(),
                Some(source.as_str()),
                "{engine:?} {name}"
            );
        }
        clean(admin.as_ref(), engine).await;
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn what_cannot_be_seen_or_is_gone_says_so() {
    for engine in selected(Engine::ALL) {
        let admin = owner(engine).await;
        let mysql = engine.is_mysql_family();
        run(admin.as_ref(), if mysql { MYSQL } else { POSTGRES }).await;
        let dialect = engine.dialect();
        for kind in [ObjectKind::Function, ObjectKind::Trigger] {
            let gone = service::load(
                admin.as_ref(),
                dialect,
                dialect.backslash_escapes(),
                &object(kind, "no_esta", ""),
            )
            .await;
            let error = gone.expect_err("no existe").to_string();
            assert!(error.starts_with("source.gone"), "{engine:?}: {error}");
        }
        if mysql {
            let reader = connect(engine, "rowly_lee", "Rowly_123").await;
            for (kind, name) in [
                (ObjectKind::Procedure, "lista"),
                (ObjectKind::Trigger, "t1"),
            ] {
                let seen = open(reader.as_ref(), engine, &object(kind, name, "")).await;
                assert!(
                    seen.source.is_none() && seen.missing_privilege.is_some(),
                    "{engine:?} {name}"
                );
            }
        }
        clean(admin.as_ref(), engine).await;
    }
}

const MYSQL_VIEWS: &[&str] = &[
    "CREATE TABLE c (id int, nombre varchar(20), activo int)",
    "INSERT INTO c VALUES (1, 'Ana', 1), (2, 'Luis', 0)",
    "CREATE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW v AS SELECT id, nombre FROM c WHERE activo = 1 WITH LOCAL CHECK OPTION",
    "CREATE VIEW hija AS SELECT nombre, 'ñ€' AS signo FROM v",
    "CREATE VIEW sola AS SELECT 1 AS uno",
    "GRANT SELECT ON rowly_rutinas.v TO rowly_lee@'%'",
];

const POSTGRES_VIEWS: &[&str] = &[
    "DROP ROLE IF EXISTS rowly_duena",
    "CREATE ROLE rowly_duena",
    "CREATE TABLE c (id int, nombre text, activo bool)",
    "INSERT INTO c VALUES (1, 'Ana', true), (2, 'Luis', false)",
    "CREATE VIEW v WITH (security_barrier = true, check_option = local) AS SELECT id, nombre FROM c WHERE activo",
    "ALTER VIEW v ALTER COLUMN nombre SET DEFAULT 'sin nombre'",
    "COMMENT ON VIEW v IS 'los ''activos'' de c'",
    "COMMENT ON COLUMN v.nombre IS 'quien'",
    "GRANT SELECT, INSERT ON v TO PUBLIC",
    "GRANT UPDATE (nombre) ON v TO pg_monitor WITH GRANT OPTION",
    "CREATE TRIGGER mira INSTEAD OF DELETE ON v FOR EACH ROW EXECUTE FUNCTION pone()",
    "COMMENT ON TRIGGER mira ON v IS 'no borra'",
    "CREATE RULE calla AS ON UPDATE TO v DO ALSO NOTHING",
    "CREATE VIEW \"Con Ñ\" AS WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3) SELECT i AS \"El I\" FROM n",
    "CREATE MATERIALIZED VIEW m WITH (fillfactor = 70) AS SELECT nombre, count(*) AS n FROM c GROUP BY 1",
    "CREATE UNIQUE INDEX m_nombre ON m (nombre)",
    "CREATE INDEX m_n ON m (n) WHERE n > 0",
    "COMMENT ON INDEX m_n IS 'por cuenta'",
    "ALTER MATERIALIZED VIEW m CLUSTER ON m_nombre",
    "GRANT SELECT ON m TO pg_monitor",
    "GRANT ALL ON SCHEMA rowly_rutinas TO rowly_duena",
    "GRANT SELECT ON c TO rowly_duena",
    "ALTER MATERIALIZED VIEW m OWNER TO rowly_duena",
    "CREATE MATERIALIZED VIEW vacia AS SELECT 1 AS uno WITH NO DATA",
    // Lo que se crea ahora nace con permisos que la vista no tenia.
    "ALTER DEFAULT PRIVILEGES IN SCHEMA rowly_rutinas GRANT DELETE ON TABLES TO pg_monitor",
];

async fn with_views(engine: Engine) -> Box<dyn DbConnector> {
    let db = owner(engine).await;
    let (base, views) = if engine.is_mysql_family() {
        (MYSQL, MYSQL_VIEWS)
    } else {
        (POSTGRES, POSTGRES_VIEWS)
    };
    run(db.as_ref(), &[base, views].concat()).await;
    db
}

/// Borra y vuelve a crear, como «Recrear la vista».
async fn recreate(
    db: &dyn DbConnector,
    engine: Engine,
    original: &ObjectSource,
    draft: &str,
) -> Outcome {
    let (dialect, escapes) = (engine.dialect(), engine.dialect().backslash_escapes());
    match service::review(db, dialect, escapes, original, draft, true).await {
        Ok(Review::Ready { source, .. }) => service::apply(db, dialect, escapes, &source, draft)
            .await
            .unwrap_or_else(|error| panic!("{engine:?}: {error}")),
        other => panic!("{engine:?}: {other:?}\n{draft}"),
    }
}

async fn clean_views(db: &dyn DbConnector, engine: Engine) {
    clean(db, engine).await;
    if !engine.is_mysql_family() {
        run(db, &["DROP ROLE IF EXISTS rowly_duena"]).await;
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn every_view_is_saved_again_without_losing_anything() {
    for engine in selected(Engine::ALL) {
        let db = with_views(engine).await;
        let db = db.as_ref();
        let (view, materialized) = (ObjectKind::View, ObjectKind::MaterializedView);
        let views: &[_] = if engine.is_mysql_family() {
            &[(view, "v"), (view, "hija"), (view, "sola")]
        } else {
            &[
                (view, "v"),
                (view, "Con Ñ"),
                (materialized, "m"),
                (materialized, "vacia"),
            ]
        };
        // Todo lo que tiene alrededor: con otro oid, lo demas es igual.
        let acl = "SELECT coalesce(string_agg(x, ' ' ORDER BY x), '') FROM (SELECT c.relname || pg_get_userbyid(c.relowner) || coalesce(array_to_string(c.reloptions, ','), '') || g.grantee || g.privilege_type || g.is_grantable AS x FROM pg_class c, aclexplode(c.relacl) g WHERE c.relnamespace = 'rowly_rutinas'::regnamespace AND c.relkind IN ('v', 'm') AND g.grantee <> c.relowner) a";
        let before = if engine.is_mysql_family() {
            String::new()
        } else {
            first(db, acl).await
        };
        for (kind, name) in views {
            let original = open(db, engine, &object(*kind, name, "")).await;
            let source = original.source.clone().expect("se ve");
            assert_eq!(
                saved(db, engine, &original, &source).await,
                original,
                "{engine:?} {name}"
            );
            if !engine.is_mysql_family() {
                match recreate(db, engine, &original, &source).await {
                    Outcome::Applied { warning: None, .. } => {}
                    other => panic!("{name}: {other:?}"),
                }
                assert_eq!(
                    open(db, engine, &original.object).await,
                    original,
                    "{name} recreada"
                );
            }
        }
        if engine.is_mysql_family() {
            let v = open(db, engine, &object(view, "v", "")).await;
            assert_eq!(v.dependents, ["hija"], "{engine:?}");
            assert_eq!(
                first(db, "SELECT signo FROM rowly_rutinas.hija").await,
                "ñ€"
            );
            let reader = connect(engine, "rowly_lee", "Rowly_123").await;
            let hidden = open(reader.as_ref(), engine, &object(view, "v", "")).await;
            assert_eq!(hidden.source, None, "{engine:?}");
            assert_eq!(hidden.missing_privilege.as_deref(), Some("SHOW VIEW"));
        } else {
            assert_eq!(first(db, acl).await, before);
        }
        clean_views(db, engine).await;
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_view_changes_or_stays_as_it_was() {
    for engine in selected(Engine::ALL) {
        let db = with_views(engine).await;
        let db = db.as_ref();
        let v = open(db, engine, &object(ObjectKind::View, "v", "")).await;
        let source = v.source.clone().unwrap();
        let (_, left) = refused(db, engine, &v, &source.replacen("nombre", "no_existe", 1)).await;
        assert_eq!(left, Left::Intact, "{engine:?}");
        assert_eq!(open(db, engine, &v.object).await, v, "{engine:?}");

        if engine.is_mysql_family() {
            let changed = saved(db, engine, &v, &source.replace("= 1", "= 0")).await;
            assert_ne!(changed.source, v.source);
            assert_eq!(first(db, "SELECT id FROM rowly_rutinas.v").await, "2");
            clean_views(db, engine).await;
            continue;
        }

        // Quitar una columna: REPLACE no puede, recrearla si. Lo que era de
        // esa columna se va con ella, y se dice.
        let without = "CREATE OR REPLACE VIEW rowly_rutinas.v AS SELECT id FROM rowly_rutinas.c";
        match save(db, engine, &v, without).await {
            Outcome::Failed {
                recreate: true,
                left: Left::Intact,
                ..
            } => {}
            other => panic!("{other:?}"),
        }
        match recreate(db, engine, &v, without).await {
            Outcome::Applied {
                warning: Some(warning),
                ..
            } => {
                let lost = serde_json::to_string(&warning).unwrap();
                assert!(lost.contains("nombre") && !lost.contains("calla"), "{lost}");
            }
            other => panic!("{other:?}"),
        }
        let v = open(db, engine, &v.object).await;
        assert!(!v.source.clone().unwrap().contains("nombre"));

        // Otra la usa: nunca CASCADE, y se dice cual.
        run(
            db,
            &["CREATE VIEW rowly_rutinas.nieta AS SELECT id FROM rowly_rutinas.v"],
        )
        .await;
        match recreate(db, engine, &v, without).await {
            Outcome::Failed {
                message,
                recreate: false,
                left: Left::Intact,
                ..
            } => assert!(message.to_string().contains("nieta"), "{message}"),
            other => panic!("{other:?}"),
        }

        let m = open(db, engine, &object(ObjectKind::MaterializedView, "m", "")).await;
        let draft = m.source.clone().unwrap().replace("count(*)", "sum(id)");
        saved(db, engine, &m, &draft).await;
        assert_eq!(
            first(db, "SELECT n FROM rowly_rutinas.m ORDER BY nombre").await,
            "1,2"
        );
        clean_views(db, engine).await;
    }
}
