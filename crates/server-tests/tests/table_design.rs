//! El diseñador de tablas contra servidores reales: el SQL que genera se
//! ejecuta, y lo que bloquea lo rechaza de verdad el servidor.
//!   cargo test -p rowly-server-tests --test table_design -- --ignored --test-threads=1
use khipu_engine::table_design::{
    DraftColumn, DraftDefault, DraftForeignKey, DraftIndex, KeyColumn, ReferenceKey, TableDraft,
    alter_problems, alter_statements, create_statements, problems, read_table, table_queries,
};
use rowly_server_tests::*;

const PARENT: &str = "td_zonas";
const CHILD: &str = "td_nueva";

fn column(name: &str, data_type: &str) -> DraftColumn {
    DraftColumn {
        name: name.into(),
        data_type: data_type.into(),
        ..DraftColumn::default()
    }
}

fn with_default(name: &str, data_type: &str, default: DraftDefault) -> DraftColumn {
    DraftColumn {
        default,
        ..column(name, data_type)
    }
}

fn id() -> DraftColumn {
    DraftColumn {
        primary_key: true,
        auto_number: true,
        ..column("id", "bigint")
    }
}

fn draft(columns: Vec<DraftColumn>) -> TableDraft {
    TableDraft {
        schema: "rowly_test".into(),
        name: CHILD.into(),
        columns,
        ..TableDraft::default()
    }
}

fn reference(column: &str) -> DraftForeignKey {
    DraftForeignKey {
        columns: vec![column.into()],
        ref_schema: "rowly_test".into(),
        ref_table: PARENT.into(),
        ref_columns: vec!["zona_codi".into()],
        on_delete: "CASCADE".into(),
        on_update: "NO ACTION".into(),
        ..DraftForeignKey::default()
    }
}

fn keys() -> Vec<ReferenceKey> {
    vec![
        ReferenceKey {
            schema: "rowly_test".into(),
            table: PARENT.into(),
            columns: vec![KeyColumn {
                name: "zona_codi".into(),
                data_type: "int".into(),
            }],
        },
        ReferenceKey {
            schema: "rowly_test".into(),
            table: "td_vieja".into(),
            columns: vec![KeyColumn {
                name: "id".into(),
                data_type: "int".into(),
            }],
        },
    ]
}

/// Borra lo de la prueba anterior y deja la tabla referenciada.
fn prepare(engine: Engine) {
    for table in [CHILD, "td_order", PARENT] {
        let name = if engine.is_mysql_family() {
            format!("rowly_test.{table}")
        } else {
            format!("rowly_test.{table} CASCADE")
        };
        admin(engine, &format!("DROP TABLE IF EXISTS {name}"));
    }
    admin(
        engine,
        &format!("CREATE TABLE rowly_test.{PARENT} (zona_codi int PRIMARY KEY)"),
    );
}

/// Lo que se puede crear en todos los motores.
fn accepted() -> Vec<(&'static str, TableDraft)> {
    let literal = |value: &str| DraftDefault::Literal(value.into());
    let expression = |value: &str| DraftDefault::Expression(value.into());
    let mut full = draft(vec![
        id(),
        DraftColumn {
            not_null: true,
            comment: "quien \\ ' \"".into(),
            ..column("zona_codi", "int")
        },
        with_default("codigo", "varchar(10)", literal("007")),
        with_default("cuenta", "int", literal("7")),
        with_default("ruta", "varchar(50)", literal("C:\\tmp\\ it's")),
        with_default("nota", "text", literal("x")),
        with_default("dia", "date", expression("CURRENT_DATE")),
        with_default("creado", "timestamp", expression("CURRENT_TIMESTAMP")),
        with_default("vacio", "int", DraftDefault::Null),
    ]);
    full.comment = "tabla de prueba's".into();
    full.foreign_keys.push(reference("zona_codi"));
    full.indexes.push(DraftIndex {
        name: "td_ix_codigo".into(),
        columns: vec!["codigo".into(), "cuenta".into()],
        unique: true,
        ..DraftIndex::default()
    });
    let reserved = TableDraft {
        name: "td_order".into(),
        ..draft(vec![id(), column("user", "int"), column("group", "int")])
    };
    vec![("completa", full), ("palabras reservadas", reserved)]
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn the_generated_table_is_accepted_and_read_back() {
    for engine in selected(Engine::ALL) {
        let dialect = engine.dialect();
        prepare(engine);
        let conn = Conn::open(engine).await;
        for (name, table) in accepted() {
            let found = problems(dialect, &table, &keys());
            assert!(found.is_empty(), "{engine:?} {name}: {found:?}");
            for sql in create_statements(dialect, &table, dialect.backslash_escapes()) {
                let result = conn.raw(&sql).await;
                assert!(
                    !is_error(&result),
                    "{engine:?} {name}: {sql}\n  {}",
                    error_text(&result)
                );
            }
        }
        let schema = conn.introspect("rowly_test").await;
        let table = schema
            .tables
            .iter()
            .find(|table| table.name == CHILD)
            .unwrap_or_else(|| panic!("{engine:?}: falta {CHILD}"));
        let names: Vec<&str> = table.columns.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "id",
                "zona_codi",
                "codigo",
                "cuenta",
                "ruta",
                "nota",
                "dia",
                "creado",
                "vacio"
            ],
            "{engine:?}"
        );
        assert_eq!(
            table.comment.as_deref(),
            Some("tabla de prueba's"),
            "{engine:?}"
        );
        assert_eq!(
            table.columns[1].comment.as_deref(),
            Some("quien \\ ' \""),
            "{engine:?}"
        );
        assert_eq!(table.foreign_keys[0].referenced_table, PARENT, "{engine:?}");
        assert!(
            table
                .indexes
                .iter()
                .any(|i| i.name == "td_ix_codigo" && i.unique),
            "{engine:?}"
        );
        // El literal llega como se escribio, con la barra invertida.
        let inserted = conn
            .raw(&format!("INSERT INTO rowly_test.{PARENT} VALUES (1)"))
            .await;
        assert!(!is_error(&inserted), "{engine:?}");
        let row = conn
            .raw(&format!(
                "INSERT INTO rowly_test.{CHILD} (zona_codi) VALUES (1)"
            ))
            .await;
        assert!(!is_error(&row), "{engine:?}: {}", error_text(&row));
        assert_eq!(
            conn.scalar(&format!("SELECT ruta FROM rowly_test.{CHILD}"))
                .await
                .as_deref(),
            Some("C:\\tmp\\ it's"),
            "{engine:?}"
        );
        assert_eq!(
            conn.scalar(&format!("SELECT codigo FROM rowly_test.{CHILD}"))
                .await
                .as_deref(),
            Some("007"),
            "{engine:?}"
        );
    }
}

/// Borradores que algun motor rechaza.
fn suspicious() -> Vec<(&'static str, TableDraft)> {
    let text_key = DraftColumn {
        primary_key: true,
        ..column("id", "text")
    };
    let loose = DraftColumn {
        auto_number: true,
        ..column("n", "int")
    };
    let mut wrong_type = draft(vec![id(), column("zona_codi", "bigint")]);
    wrong_type.foreign_keys.push(reference("zona_codi"));
    let mut wrong_family = draft(vec![id(), column("zona_codi", "varchar(10)")]);
    wrong_family.foreign_keys.push(reference("zona_codi"));
    let mut set_null = draft(vec![
        id(),
        DraftColumn {
            not_null: true,
            ..column("zona_codi", "int")
        },
    ]);
    set_null.foreign_keys.push(DraftForeignKey {
        on_delete: "SET NULL".into(),
        ..reference("zona_codi")
    });
    let mut text_index = draft(vec![id(), column("nota", "text")]);
    text_index.indexes.push(DraftIndex {
        name: "td_ix_nota".into(),
        columns: vec!["nota".into()],
        ..DraftIndex::default()
    });
    vec![
        ("pk en text", draft(vec![text_key])),
        ("auto sin clave", draft(vec![id(), loose])),
        ("fk de otro tipo entero", wrong_type),
        ("fk de otra familia", wrong_family),
        ("set null sobre not null", set_null),
        ("index en text", text_index),
        (
            "columnas repetidas",
            draft(vec![id(), column("a", "int"), column("a", "int")]),
        ),
    ]
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn what_is_blocked_fails_on_the_server() {
    for engine in selected(Engine::ALL) {
        let dialect = engine.dialect();
        let conn = Conn::open(engine).await;
        for (name, table) in suspicious() {
            prepare(engine);
            let blocked = !problems(dialect, &table, &keys()).is_empty();
            let mut rejected = false;
            for sql in create_statements(dialect, &table, dialect.backslash_escapes()) {
                rejected |= is_error(&conn.raw(&sql).await);
            }
            // PostgreSQL acepta SET NULL sobre NOT NULL y falla al borrar.
            if name == "set null sobre not null" && !engine.is_mysql_family() {
                assert!(blocked && !rejected, "{engine:?} {name}");
                continue;
            }
            assert_eq!(blocked, rejected, "{engine:?} {name}");
        }
    }
}

// --- Modificar una tabla que ya existe -------------------------------------

const OLD: &str = "td_vieja";

async fn read(engine: Engine, conn: &Conn, table: &str) -> TableDraft {
    let dialect = engine.dialect();
    let mut results = Vec::new();
    for sql in table_queries(dialect, "rowly_test", table, dialect.backslash_escapes()) {
        match conn.raw(&sql).await {
            khipu_driver_core::QueryExecutionResult::ResultSet { rows, .. } => results.push(rows),
            other => panic!("{engine:?}: {sql}\n  {other:?}"),
        }
    }
    read_table(dialect, "rowly_test", table, &results)
        .unwrap_or_else(|| panic!("{engine:?}: no se leyo {table}"))
}

/// Una tabla con lo que un `MODIFY` descuidado borraria.
fn existing(engine: Engine) -> Vec<&'static str> {
    if engine.is_mysql_family() {
        vec![
            "CREATE TABLE rowly_test.td_vieja (
               id bigint NOT NULL AUTO_INCREMENT,
               codigo varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 'a''b\\\\c' COMMENT 'el codigo',
               total int unsigned DEFAULT 0,
               tocado timestamp(6) NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
               doble int GENERATED ALWAYS AS (total * 2) STORED,
               nota text,
               zona_codi int,
               PRIMARY KEY (id),
               UNIQUE KEY ux_codigo (codigo),
               KEY ix_nota (nota(10)),
               KEY ix_total (total),
               CONSTRAINT fk_vieja_zona FOREIGN KEY (zona_codi) REFERENCES rowly_test.td_zonas (zona_codi) ON DELETE CASCADE
             ) COMMENT = 'vieja'",
        ]
    } else {
        vec![
            "CREATE TABLE rowly_test.td_vieja (
               id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
               codigo varchar(20) COLLATE \"C\" NOT NULL DEFAULT 'a''b\\c',
               total integer DEFAULT 0,
               tocado timestamp(6) DEFAULT CURRENT_TIMESTAMP,
               doble integer GENERATED ALWAYS AS (total * 2) STORED,
               nota text,
               zona_codi int,
               CONSTRAINT ux_codigo UNIQUE (codigo),
               CONSTRAINT fk_vieja_zona FOREIGN KEY (zona_codi) REFERENCES rowly_test.td_zonas (zona_codi) ON DELETE CASCADE
             )",
            "CREATE INDEX ix_nota ON rowly_test.td_vieja (lower(nota))",
            "CREATE INDEX ix_total ON rowly_test.td_vieja (total)",
            "COMMENT ON TABLE rowly_test.td_vieja IS 'vieja'",
            "COMMENT ON COLUMN rowly_test.td_vieja.codigo IS 'el codigo'",
        ]
    }
}

async fn prepare_existing(engine: Engine, conn: &Conn) {
    for table in ["td_vieja", "td_cambiada"] {
        let result = conn
            .raw(&format!("DROP TABLE IF EXISTS rowly_test.{table}"))
            .await;
        assert!(!is_error(&result), "{engine:?}: {}", error_text(&result));
    }
    prepare(engine);
    for sql in existing(engine) {
        let result = conn.raw(sql).await;
        assert!(!is_error(&result), "{engine:?}: {}", error_text(&result));
    }
}

async fn apply(engine: Engine, conn: &Conn, original: &TableDraft, draft: &TableDraft) {
    let dialect = engine.dialect();
    let found = alter_problems(dialect, original, draft, &keys());
    assert!(found.is_empty(), "{engine:?}: {found:?}");
    for sql in alter_statements(dialect, original, draft, dialect.backslash_escapes()) {
        let result = conn.raw(&sql).await;
        assert!(
            !is_error(&result),
            "{engine:?}: {sql}\n  {}",
            error_text(&result)
        );
    }
}

fn at<'a>(table: &'a mut TableDraft, name: &str) -> &'a mut DraftColumn {
    table.columns.iter_mut().find(|c| c.name == name).unwrap()
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn an_existing_table_changes_only_what_was_changed() {
    for engine in selected(Engine::ALL) {
        let dialect = engine.dialect();
        let conn = Conn::open(engine).await;
        prepare_existing(engine, &conn).await;
        let original = read(engine, &conn, OLD).await;
        // Leer y no tocar no escribe nada.
        assert_eq!(
            alter_statements(dialect, &original, &original, dialect.backslash_escapes()),
            Vec::<String>::new(),
            "{engine:?}"
        );
        assert!(
            alter_problems(dialect, &original, &original, &keys()).is_empty(),
            "{engine:?}"
        );

        // Renombrar, cambiar tipo, comentario, nulos y default; agregar y quitar.
        let mut draft = original.clone();
        draft.name = "td_cambiada".into();
        draft.comment = "nueva".into();
        {
            let codigo = at(&mut draft, "codigo");
            codigo.name = "clave".into();
            codigo.data_type = codigo.data_type.replace("20", "40");
        }
        // Como lo manda el formulario: indexes y keys siguen a la columna.
        for index in &mut draft.indexes {
            for name in &mut index.columns {
                if name == "codigo" {
                    *name = "clave".into();
                }
            }
        }
        at(&mut draft, "total").not_null = true;
        at(&mut draft, "tocado").comment = "cuando".into();
        {
            let nota = at(&mut draft, "nota");
            nota.default = DraftDefault::None;
            nota.comment = "una nota".into();
        }
        draft.indexes.retain(|index| index.name != "ix_total");
        draft.indexes.push(DraftIndex {
            name: "ix_nuevo".into(),
            columns: vec!["clave".into(), "total".into()],
            ..DraftIndex::default()
        });
        draft.foreign_keys[0].on_delete = "RESTRICT".into();
        let place = if engine.is_mysql_family() {
            1
        } else {
            draft.columns.len()
        };
        draft.columns.insert(place, column("extra", "int"));
        apply(engine, &conn, &original, &draft).await;

        let after = read(engine, &conn, "td_cambiada").await;
        let get = |name: &str| {
            after
                .columns
                .iter()
                .find(|c| c.name == name)
                .unwrap_or_else(|| panic!("{engine:?}: falta {name}: {after:?}"))
        };
        let was = |name: &str| original.columns.iter().find(|c| c.name == name).unwrap();
        assert_eq!(get("clave").default, was("codigo").default, "{engine:?}");
        assert_eq!(
            get("clave").collation,
            was("codigo").collation,
            "{engine:?}"
        );
        assert_eq!(get("clave").comment, "el codigo", "{engine:?}");
        assert!(get("total").not_null, "{engine:?}");
        assert_eq!(get("total").default, was("total").default, "{engine:?}");
        assert_eq!(get("total").unsigned, was("total").unsigned, "{engine:?}");
        assert_eq!(
            get("tocado").default_sql,
            was("tocado").default_sql,
            "{engine:?}"
        );
        assert_eq!(
            get("tocado").on_update_timestamp,
            was("tocado").on_update_timestamp,
            "{engine:?}"
        );
        assert!(get("doble").locked && get("id").auto_number, "{engine:?}");
        assert_eq!(after.comment, "nueva", "{engine:?}");
        assert_eq!(after.foreign_keys[0].on_delete, "RESTRICT", "{engine:?}");
        assert!(
            after.indexes.iter().any(|i| i.name == "ix_nuevo"),
            "{engine:?}"
        );
        assert!(
            !after.indexes.iter().any(|i| i.name == "ix_total"),
            "{engine:?}"
        );
        assert!(
            after
                .indexes
                .iter()
                .any(|i| i.name == "ix_nota" && i.locked),
            "{engine:?}"
        );
        if engine.is_mysql_family() {
            assert_eq!(after.columns[1].name, "extra", "{engine:?}");
        }

        // Quitar columnas, la foreign key y cambiar la clave primaria.
        let original = after;
        let mut draft = original.clone();
        draft.foreign_keys.clear();
        draft
            .columns
            .retain(|c| c.name != "zona_codi" && c.name != "extra");
        draft
            .indexes
            .retain(|index| !index.columns.iter().any(|name| name == "zona_codi"));
        at(&mut draft, "id").primary_key = false;
        at(&mut draft, "id").auto_number = false;
        at(&mut draft, "clave").primary_key = true;
        if engine.is_mysql_family() {
            // Cambiar de sitio una columna.
            let nota = draft.columns.iter().position(|c| c.name == "nota").unwrap();
            let moved = draft.columns.remove(nota);
            draft.columns.insert(1, moved);
        }
        apply(engine, &conn, &original, &draft).await;
        let after = read(engine, &conn, "td_cambiada").await;
        let primary: Vec<&str> = after
            .columns
            .iter()
            .filter(|c| c.primary_key)
            .map(|c| c.name.as_str())
            .collect();
        assert_eq!(primary, ["clave"], "{engine:?}");
        assert!(after.foreign_keys.is_empty(), "{engine:?}");
        if engine.is_mysql_family() {
            assert_eq!(after.columns[1].name, "nota", "{engine:?}");
        }
        assert_eq!(
            alter_statements(dialect, &after, &after, dialect.backslash_escapes()),
            Vec::<String>::new()
        );
    }
}

// --- Lo que se podia perder sin aviso ---------------------------------------

async fn run(engine: Engine, conn: &Conn, sql: &str) {
    let result = conn.raw(sql).await;
    assert!(
        !is_error(&result),
        "{engine:?}: {sql}\n  {}",
        error_text(&result)
    );
}

fn tricky(engine: Engine) -> Vec<&'static str> {
    if engine.is_mysql_family() {
        vec![
            "CREATE TABLE rowly_test.td_vieja (
               a int, g int GENERATED ALWAYS AS (a + 1) STORED, c int CHECK (c > 0), b int,
               e enum('a','int unsigned','zerofill;') , ```x` int, `only` int,
               t varchar(10), id int NOT NULL, padre int,
               PRIMARY KEY (id), KEY (padre),
               CONSTRAINT fk_propia FOREIGN KEY (padre) REFERENCES rowly_test.td_vieja (id)
             ) COLLATE utf8mb4_general_ci",
        ]
    } else {
        vec![
            "CREATE TABLE rowly_test.td_vieja (
               a int, b int, c int, t varchar(40), \"only\" int, id int PRIMARY KEY,
               padre int REFERENCES rowly_test.td_vieja (id),
               CONSTRAINT ux_t UNIQUE (t)
             )",
            "CREATE INDEX ix_patron ON rowly_test.td_vieja (t text_pattern_ops) WITH (fillfactor = 70)",
            "INSERT INTO rowly_test.td_vieja (id, t) VALUES (1, 'abcdefghijklmnop')",
        ]
    }
}

#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_change_never_rewrites_or_cuts_what_it_cannot_keep() {
    for engine in selected(Engine::ALL) {
        let dialect = engine.dialect();
        let escapes = dialect.backslash_escapes();
        let conn = Conn::open(engine).await;
        run(engine, &conn, "DROP TABLE IF EXISTS rowly_test.td_vieja").await;
        prepare(engine);
        for sql in tricky(engine) {
            run(engine, &conn, sql).await;
        }
        let original = read(engine, &conn, OLD).await;

        if engine.is_mysql_family() {
            let enumerated = original.columns.iter().find(|c| c.name == "e").unwrap();
            assert!(
                !enumerated.unsigned && !enumerated.locked,
                "{engine:?}: {enumerated:?}"
            );
            assert!(
                original.columns.iter().any(|c| c.name == "`x"),
                "{engine:?}"
            );

            // Mover una bloqueada mueve a las demas; ella no se reescribe.
            let mut draft = original.clone();
            draft.columns.swap(0, 1);
            draft.columns.swap(2, 3);
            at(&mut draft, "id").name = "clave".into();
            draft.foreign_keys[0].on_delete = "CASCADE".into();
            draft.collation = "utf8mb4_bin".into();
            at(&mut draft, "t").comment = "x".into();
            apply(engine, &conn, &original, &draft).await;
            let after = read(engine, &conn, OLD).await;
            let names: Vec<&str> = after.columns.iter().map(|c| c.name.as_str()).collect();
            assert_eq!(&names[..4], ["g", "a", "b", "c"], "{engine:?}");
            // MariaDB escribe el `CHECK` en la columna; MySQL, aparte.
            assert!(after.columns[0].locked, "{engine:?}");
            assert_eq!(
                after.columns[3].locked,
                engine == Engine::MariaDb,
                "{engine:?}"
            );
            assert_eq!(after.foreign_keys[0].ref_columns, ["clave"], "{engine:?}");
            let text = after.columns.iter().find(|c| c.name == "t").unwrap();
            assert_eq!(text.collation, "utf8mb4_general_ci", "{engine:?}");
        } else {
            // Acortar un texto que no cabe falla: no se recorta.
            let mut draft = original.clone();
            at(&mut draft, "t").data_type = "character varying(3)".into();
            let statements = alter_statements(dialect, &original, &draft, escapes);
            assert!(!statements[0].contains("USING"), "{statements:?}");
            assert!(is_error(&conn.raw(&statements[0]).await), "{statements:?}");

            // Nombres que se intercambian, e indexes que solo cambian de nombre.
            let mut draft = original.clone();
            at(&mut draft, "a").name = "tmp".into();
            at(&mut draft, "b").name = "a".into();
            at(&mut draft, "tmp").name = "b".into();
            at(&mut draft, "only").comment = "x".into();
            for index in &mut draft.indexes {
                index.name = format!("{}_2", index.name);
            }
            apply(engine, &conn, &original, &draft).await;
            let after = read(engine, &conn, OLD).await;
            assert!(
                after
                    .indexes
                    .iter()
                    .any(|i| i.name == "ux_t_2" && i.constraint),
                "{after:?}"
            );
            assert!(
                after
                    .indexes
                    .iter()
                    .any(|i| i.name == "ix_patron_2" && i.locked),
                "{after:?}"
            );
            assert_eq!(after.columns[0].name, "b");
            assert_eq!(after.columns[1].name, "a");
        }
        run(engine, &conn, "DROP TABLE rowly_test.td_vieja").await;
    }
}
