//! Renombrar, duplicar, vaciar y eliminar un objeto: que se pregunta antes,
//! que se ejecuta y que se pierde.
//!
//! Nunca `CASCADE`: lo que impide la accion se nombra (`used_by`) y lo que el
//! servidor dejaria roto sin avisar, tambien (`breaks`). Comprobado contra
//! servidores reales (`crates/server-tests`, `object_actions`).

use crate::Dialect;
use crate::object_source::{ObjectKind, ObjectRef, Rows, SourceQuery, cell, grant, qualified};
use crate::table_design::Catalog;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum ObjectAction {
    Rename { to: String },
    Duplicate { to: String, rows: bool },
    Truncate,
    Drop,
}

/// Lo que se ejecutaria y lo que hay que saber antes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionPlan {
    pub statements: Vec<String>,
    /// Las filas de la tabla, si se sabe algo de ellas.
    pub rows: Option<u64>,
    pub precision: Precision,
    /// Lo que la usa y hace que el servidor se niegue.
    pub used_by: Vec<String>,
    /// Lo que dejaria de funcionar sin que el servidor avise.
    pub breaks: Vec<String>,
    /// Las particiones y tablas hijas que van con ella.
    pub includes: Vec<String>,
    /// No se sabe que permisos se quedan en el nombre viejo.
    pub grants_unknown: bool,
    /// Cuantas sentencias bastan para que la accion este hecha; lo demas es
    /// volver a poner lo suyo.
    #[serde(skip)]
    pub done_after: usize,
    /// Lo que quita lo creado si falla a medias.
    #[serde(skip)]
    pub undo: Vec<String>,
}

/// Cuanto vale la cuenta de filas.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Precision {
    /// Contadas.
    Exact,
    /// Lo que estima el servidor.
    #[default]
    Estimated,
    /// Hay mas, y el servidor no sabe cuantas.
    AtLeast,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ActionProblem {
    /// El objeto ya no esta.
    Gone,
    /// El motor no tiene esa accion para ese objeto.
    Unsupported,
    /// El servidor recortaria el nombre sin avisar.
    NameTooLong { longest: usize },
}

/// Hasta aqui se cuentan las filas; por encima se usa la estimacion.
const COUNTED_ROWS: u64 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fact {
    /// Sin filas: no esta. En una rutina, sus parametros.
    Exists,
    Counted,
    Estimated,
    UsedBy,
    Breaks,
    Includes,
    Grants,
    ColumnGrants,
    Columns,
    /// Las sentencias que dan a la copia sus propias secuencias, y las que las
    /// dejan donde estaban.
    Sequences,
    SequenceValues,
}

fn is_relation(kind: ObjectKind) -> bool {
    matches!(
        kind,
        ObjectKind::Table | ObjectKind::View | ObjectKind::MaterializedView
    )
}

fn supported(dialect: Dialect, kind: ObjectKind, action: &ObjectAction) -> bool {
    match action {
        ObjectAction::Drop => true,
        ObjectAction::Rename { .. } => {
            is_relation(kind) || dialect.definition().sources.renames_routines
        }
        ObjectAction::Duplicate { .. } | ObjectAction::Truncate => kind == ObjectKind::Table,
    }
}

/// Lo que se pregunta antes de `action`, en el orden que espera [`action_plan`].
pub fn action_queries(
    dialect: Dialect,
    object: &ObjectRef,
    action: &ObjectAction,
    backslash_escapes: bool,
) -> Vec<(Fact, SourceQuery)> {
    let text = |value: &str| dialect.string_literal_with(value, backslash_escapes);
    let (schema, name) = (text(&object.schema), text(&object.name));
    let here = qualified(dialect, &object.schema, &object.name);
    let table = object.kind == ObjectKind::Table;
    let drops = *action == ObjectAction::Drop;
    let renames = matches!(action, ObjectAction::Rename { .. });
    let empties = *action == ObjectAction::Truncate;
    let mut queries = Vec::new();
    let mut ask = |fact, sql: String, optional| queries.push((fact, SourceQuery { sql, optional }));

    if table && !renames {
        ask(
            Fact::Counted,
            format!(
                "SELECT COUNT(*) FROM (SELECT 1 FROM {here} LIMIT {}) counted",
                COUNTED_ROWS + 1
            ),
            true,
        );
    }
    match dialect.definition().tables.catalog {
        Catalog::ShowCreate => {
            if table && !renames {
                ask(
                    Fact::Estimated,
                    format!(
                        "SELECT CAST(TABLE_ROWS AS CHAR) FROM information_schema.TABLES \
                         WHERE TABLE_SCHEMA = {schema} AND TABLE_NAME = {name}"
                    ),
                    true,
                );
            }
            if table && (drops || empties) {
                ask(
                    Fact::UsedBy,
                    format!(
                        "SELECT DISTINCT CONSTRAINT_SCHEMA, TABLE_NAME \
                         FROM information_schema.REFERENTIAL_CONSTRAINTS \
                         WHERE UNIQUE_CONSTRAINT_SCHEMA = {schema} AND REFERENCED_TABLE_NAME = {name} \
                           AND NOT (CONSTRAINT_SCHEMA = {schema} AND TABLE_NAME = {name}) \
                         ORDER BY 1, 2"
                    ),
                    true,
                );
            }
            if (drops || renames) && object.kind != ObjectKind::Trigger {
                // Las vistas guardan cada tabla con su schema, entre `...`; una
                // funcion de su mismo schema, como se escribio.
                let uses = if is_relation(object.kind) {
                    format!("LOCATE({}, VIEW_DEFINITION) > 0", text(&here))
                } else {
                    let call = format!("{}(", dialect.quote_identifier(&object.name));
                    format!(
                        "(LOCATE({}, VIEW_DEFINITION) > 0 OR (TABLE_SCHEMA = {schema} \
                           AND LOCATE({}, REPLACE(VIEW_DEFINITION, {}, '')) > 0))",
                        text(&format!("{here}(")),
                        text(&call),
                        text(&format!(".{call}"))
                    )
                };
                ask(
                    Fact::Breaks,
                    format!(
                        "SELECT TABLE_SCHEMA, TABLE_NAME FROM information_schema.VIEWS \
                         WHERE {uses} AND NOT (TABLE_SCHEMA = {schema} AND TABLE_NAME = {name}) \
                         ORDER BY 1, 2"
                    ),
                    true,
                );
            }
            if renames {
                let of = format!("WHERE Db = {schema} AND Table_name = {name} ORDER BY User, Host");
                ask(
                    Fact::Grants,
                    format!(
                        "SELECT User, Host, CAST(Table_priv AS CHAR) FROM mysql.tables_priv {of}"
                    ),
                    true,
                );
                ask(
                    Fact::ColumnGrants,
                    format!(
                        "SELECT User, Host, CAST(Column_priv AS CHAR), Column_name \
                         FROM mysql.columns_priv {of}, Column_name"
                    ),
                    true,
                );
            }
            if matches!(action, ObjectAction::Duplicate { rows: true, .. }) {
                ask(
                    Fact::Columns,
                    format!(
                        "SELECT COLUMN_NAME, '' FROM information_schema.COLUMNS \
                         WHERE TABLE_SCHEMA = {schema} AND TABLE_NAME = {name} \
                           AND COALESCE(GENERATION_EXPRESSION, '') = '' ORDER BY ORDINAL_POSITION"
                    ),
                    false,
                );
            }
        }
        Catalog::PgCatalog => {
            if object.kind == ObjectKind::Trigger {
                return queries;
            }
            if !is_relation(object.kind) {
                let arguments = text(&object.arguments);
                let found = format!(
                    "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace \
                     WHERE n.nspname = {schema} AND p.proname = {name} \
                       AND (pg_get_function_arguments(p.oid) = {arguments} \
                         OR pg_get_function_identity_arguments(p.oid) = {arguments})"
                );
                ask(
                    Fact::Exists,
                    format!("SELECT pg_get_function_identity_arguments(p.oid) {found}"),
                    false,
                );
                if drops {
                    ask(
                        Fact::UsedBy,
                        format!(
                            "WITH o AS (SELECT p.oid {found}) \
                             SELECT DISTINCT n.nspname::text, c.relname::text FROM ( \
                               SELECT t.tgrelid AS rel FROM pg_trigger t JOIN o ON o.oid = t.tgfoid WHERE NOT t.tgisinternal \
                               UNION SELECT r.ev_class FROM pg_depend d JOIN o ON o.oid = d.refobjid \
                                 JOIN pg_rewrite r ON r.oid = d.objid \
                                 WHERE d.refclassid = 'pg_proc'::regclass AND d.classid = 'pg_rewrite'::regclass) u \
                             JOIN pg_class c ON c.oid = u.rel JOIN pg_namespace n ON n.oid = c.relnamespace ORDER BY 1, 2"
                        ),
                        false,
                    );
                }
                return queries;
            }
            let tree = format!(
                "WITH RECURSIVE o AS (SELECT c.oid, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
                   WHERE n.nspname = {schema} AND c.relname = {name}), \
                 tree(oid) AS (SELECT oid FROM o UNION SELECT i.inhrelid FROM pg_inherits i JOIN tree ON tree.oid = i.inhparent)"
            );
            let named = "JOIN pg_class c ON c.oid = u.rel JOIN pg_namespace n ON n.oid = c.relnamespace ORDER BY 1, 2";
            ask(Fact::Exists, format!("{tree} SELECT '' FROM o"), false);
            if table && !renames {
                ask(
                    Fact::Estimated,
                    format!(
                        "{tree} SELECT SUM(GREATEST(c.reltuples, 0))::bigint::text \
                         FROM pg_class c JOIN tree ON tree.oid = c.oid WHERE c.relkind <> 'p'"
                    ),
                    true,
                );
            }
            if drops || empties {
                let others = if drops {
                    "UNION SELECT r.ev_class FROM pg_depend d JOIN o ON o.oid = d.refobjid \
                       JOIN pg_rewrite r ON r.oid = d.objid \
                       WHERE d.refclassid = 'pg_class'::regclass AND d.classid = 'pg_rewrite'::regclass \
                         AND r.ev_class <> o.oid \
                     UNION SELECT i.inhrelid FROM pg_inherits i JOIN o ON o.oid = i.inhparent \
                       JOIN pg_class p ON p.oid = i.inhrelid WHERE NOT p.relispartition"
                } else {
                    ""
                };
                ask(
                    Fact::UsedBy,
                    format!(
                        "{tree} SELECT DISTINCT n.nspname::text, c.relname::text FROM ( \
                           SELECT k.conrelid AS rel FROM pg_constraint k JOIN tree ON tree.oid = k.confrelid \
                             WHERE k.contype = 'f' AND k.conrelid NOT IN (SELECT oid FROM tree) \
                           {others}) u {named}"
                    ),
                    false,
                );
                let which = if drops { "WHERE p.relispartition" } else { "" };
                ask(
                    Fact::Includes,
                    format!(
                        "{tree} SELECT n.nspname::text, c.relname::text FROM ( \
                           SELECT i.inhrelid AS rel FROM pg_inherits i JOIN tree ON tree.oid = i.inhparent \
                           JOIN pg_class p ON p.oid = i.inhrelid {which}) u {named}"
                    ),
                    false,
                );
            }
            if let ObjectAction::Duplicate { to, rows } = action {
                let (to, copy) = (text(to), text(&object.schema));
                if *rows {
                    ask(
                        Fact::Columns,
                        format!(
                            "{tree} SELECT a.attname::text, a.attidentity::text FROM pg_attribute a \
                             JOIN o ON o.oid = a.attrelid \
                             WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' ORDER BY a.attnum"
                        ),
                        false,
                    );
                }
                // Con `LIKE`, un serial de la copia usaria la secuencia de la
                // original.
                let owned = format!(
                    "{tree}, owned AS (SELECT a.attname, a.attnum, a.attidentity, q.*, \
                       format('%I.%I', sn.nspname, sc.relname) AS original, \
                       format('%I.%I', {copy}::text, {to}::text) AS target, \
                       format('%I.%I', {copy}::text, left({to}::text || '_' || a.attname, 59) || '_seq') AS fresh \
                     FROM o JOIN pg_depend d ON d.refobjid = o.oid AND d.refclassid = 'pg_class'::regclass \
                       AND d.classid = 'pg_class'::regclass AND d.deptype IN ('a', 'i') \
                     JOIN pg_sequence q ON q.seqrelid = d.objid \
                     JOIN pg_class sc ON sc.oid = q.seqrelid JOIN pg_namespace sn ON sn.oid = sc.relnamespace \
                     JOIN pg_attribute a ON a.attrelid = o.oid AND a.attnum = d.refobjsubid \
                     WHERE a.attidentity <> '' OR EXISTS (SELECT 1 FROM pg_attrdef f JOIN pg_depend u \
                       ON u.objid = f.oid AND u.classid = 'pg_attrdef'::regclass AND u.refobjid = q.seqrelid \
                       WHERE f.adrelid = o.oid AND f.adnum = a.attnum))"
                );
                ask(
                    Fact::Sequences,
                    format!(
                        "{owned} SELECT format('CREATE SEQUENCE %s AS %s INCREMENT BY %s MINVALUE %s MAXVALUE %s START WITH %s CACHE %s%s OWNED BY %s.%I', \
                           fresh, seqtypid::regtype, seqincrement, seqmin, seqmax, seqstart, seqcache, \
                           CASE WHEN seqcycle THEN ' CYCLE' ELSE '' END, target, attname), \
                         format('ALTER TABLE %s ALTER COLUMN %I SET DEFAULT nextval(%L::regclass)', target, attname, fresh) \
                         FROM owned WHERE attidentity = '' ORDER BY attnum"
                    ),
                    false,
                );
                if *rows {
                    ask(
                        Fact::SequenceValues,
                        format!(
                            "{owned} SELECT format('SELECT setval(pg_get_serial_sequence(%L, %L), last_value, is_called) FROM %s', \
                               target, attname, original) FROM owned ORDER BY attnum"
                        ),
                        false,
                    );
                }
            }
        }
    }
    queries
}

/// El plan, con las filas de [`action_queries`] (`None`: una opcional que
/// fallo).
pub fn action_plan(
    dialect: Dialect,
    object: &ObjectRef,
    action: &ObjectAction,
    facts: &[(Fact, Option<Rows>)],
    backslash_escapes: bool,
) -> Result<ActionPlan, ActionProblem> {
    if !supported(dialect, object.kind, action) {
        return Err(ActionProblem::Unsupported);
    }
    let rules = &dialect.definition().sources;
    if let (ObjectAction::Rename { to } | ObjectAction::Duplicate { to, .. }, Some(longest)) =
        (action, rules.cuts_names_at)
        && to.len() > longest
    {
        return Err(ActionProblem::NameTooLong { longest });
    }
    let known = |fact| {
        facts
            .iter()
            .find(|(other, _)| *other == fact)
            .and_then(|(_, rows)| rows.as_ref())
    };
    let rows_of = |fact| known(fact).into_iter().flatten();
    let asked = |fact| facts.iter().any(|(other, _)| *other == fact);
    if known(Fact::Exists).is_some_and(Vec::is_empty) {
        return Err(ActionProblem::Gone);
    }
    let names = |fact| -> Vec<String> {
        rows_of(fact)
            .map(|row| match cell(row, 0) {
                schema if schema == object.schema => cell(row, 1),
                schema => format!("{schema}.{}", cell(row, 1)),
            })
            .collect()
    };
    let number = |fact| -> Option<u64> { cell(known(fact)?.first()?, 0).parse().ok() };
    let (rows, precision) = match (number(Fact::Counted), number(Fact::Estimated)) {
        (Some(counted), _) if counted <= COUNTED_ROWS => (Some(counted), Precision::Exact),
        // La estimacion puede estar atrasada: al menos, lo contado.
        (Some(_), Some(estimated)) if estimated > COUNTED_ROWS => {
            (Some(estimated), Precision::Estimated)
        }
        (Some(_), _) => (Some(COUNTED_ROWS), Precision::AtLeast),
        (None, estimated) => (estimated.filter(|rows| *rows > 0), Precision::Estimated),
    };
    let mut plan = ActionPlan {
        rows,
        precision,
        used_by: names(Fact::UsedBy),
        breaks: names(Fact::Breaks),
        includes: names(Fact::Includes),
        ..ActionPlan::default()
    };

    let per_schema = dialect.definition().tables.catalog == Catalog::ShowCreate;
    let word = object.kind.keyword();
    let quoted = |name: &str| dialect.quote_identifier(name);
    let here = qualified(dialect, &object.schema, &object.name);
    // Una rutina se nombra con sus parametros donde admite sobrecargas; un
    // trigger, con su tabla.
    let target = match object.kind {
        ObjectKind::Trigger if !per_schema => format!(
            "{} ON {}",
            quoted(&object.name),
            qualified(dialect, &object.schema, &object.table)
        ),
        ObjectKind::Procedure | ObjectKind::Function if !per_schema => {
            let arguments = known(Fact::Exists).and_then(|rows| rows.first());
            format!("{here}({})", cell(arguments.ok_or(ActionProblem::Gone)?, 0))
        }
        _ => here.clone(),
    };
    let statements = &mut plan.statements;
    match action {
        ObjectAction::Drop => statements.push(format!("DROP {word} {target}")),
        ObjectAction::Truncate => statements.push(format!("TRUNCATE TABLE {here}")),
        ObjectAction::Rename { to } if per_schema => {
            let there = qualified(dialect, &object.schema, to);
            statements.push(format!("RENAME TABLE {here} TO {there}"));
            plan.done_after = 1;
            // Los permisos se quedan en el nombre viejo.
            plan.grants_unknown = asked(Fact::Grants) && known(Fact::Grants).is_none();
            let mut users: Vec<(String, String)> = Vec::new();
            for (fact, on_column) in [(Fact::Grants, false), (Fact::ColumnGrants, true)] {
                for row in rows_of(fact) {
                    let column = on_column.then(|| quoted(&cell(row, 3)));
                    statements.extend(grant(
                        dialect,
                        &there,
                        column.as_deref(),
                        row,
                        backslash_escapes,
                    ));
                    let user = (cell(row, 0), cell(row, 1));
                    if !users.contains(&user) {
                        users.push(user);
                    }
                }
            }
            for (user, host) in users {
                let who = crate::object_source::grantee(dialect, &user, &host, backslash_escapes);
                statements.push(format!("REVOKE ALL PRIVILEGES ON {here} FROM {who}"));
                let option = |row: &&Vec<Option<String>>| {
                    cell(row, 0) == user
                        && cell(row, 1) == host
                        && cell(row, 2)
                            .split(',')
                            .any(|one| one.eq_ignore_ascii_case("grant"))
                };
                if rows_of(Fact::Grants).any(|row| option(&row)) {
                    statements.push(format!("REVOKE GRANT OPTION ON {here} FROM {who}"));
                }
            }
        }
        ObjectAction::Rename { to } => {
            statements.push(format!("ALTER {word} {target} RENAME TO {}", quoted(to)));
        }
        ObjectAction::Duplicate { to, rows } => {
            let there = qualified(dialect, &object.schema, to);
            statements.push(if per_schema {
                format!("CREATE TABLE {there} LIKE {here}")
            } else {
                format!("CREATE TABLE {there} (LIKE {here} INCLUDING ALL)")
            });
            for row in rows_of(Fact::Sequences) {
                statements.extend([cell(row, 0), cell(row, 1)]);
            }
            let columns: Vec<String> = rows_of(Fact::Columns)
                .map(|row| quoted(&cell(row, 0)))
                .collect();
            if *rows && !columns.is_empty() {
                let columns = columns.join(", ");
                // Las filas ya estan asi: ni un 0 pide otro numero ni una
                // fecha vieja se rechaza.
                if per_schema {
                    statements.push("SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'".into());
                }
                let always = rows_of(Fact::Columns).any(|row| cell(row, 1) == "a");
                let overriding = if always {
                    " OVERRIDING SYSTEM VALUE"
                } else {
                    ""
                };
                statements.push(format!(
                    "INSERT INTO {there} ({columns}){overriding}\nSELECT {columns} FROM {here}"
                ));
            }
            statements.extend(rows_of(Fact::SequenceValues).map(|row| cell(row, 0)));
            if per_schema {
                plan.undo.push(format!("DROP TABLE {there}"));
            }
        }
    }
    if plan.done_after == 0 {
        plan.done_after = plan.statements.len();
    }
    if dialect.definition().tables.transactional_ddl && plan.statements.len() > 1 {
        plan.statements.insert(0, "BEGIN".into());
        plan.statements.push("COMMIT".into());
        plan.done_after = plan.statements.len();
    }
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn object(kind: ObjectKind, name: &str) -> ObjectRef {
        ObjectRef {
            kind,
            schema: "tienda".into(),
            name: name.into(),
            arguments: String::new(),
            table: "t".into(),
        }
    }

    fn rows(rows: &[&[&str]]) -> Option<Rows> {
        let text = |cells: &&[&str]| cells.iter().map(|cell| Some(cell.to_string())).collect();
        Some(rows.iter().map(text).collect())
    }

    fn rename(to: &str) -> ObjectAction {
        ObjectAction::Rename { to: to.into() }
    }

    #[test]
    fn a_renamed_table_takes_its_privileges_with_it() {
        let facts = [
            (
                Fact::Breaks,
                rows(&[&["tienda", "activos"], &["otra", "v"]]),
            ),
            (
                Fact::Grants,
                rows(&[&["lee", "%", "Select,Grant"], &["ve", "%", ""]]),
            ),
            (
                Fact::ColumnGrants,
                rows(&[&["ve", "%", "Update", "nombre"]]),
            ),
        ];
        let table = object(ObjectKind::Table, "c");
        let plan = action_plan(Dialect::MySql, &table, &rename("d"), &facts, true).unwrap();
        assert_eq!(plan.breaks, ["activos", "otra.v"]);
        assert_eq!(plan.done_after, 1);
        assert_eq!(
            plan.statements,
            [
                "RENAME TABLE `tienda`.`c` TO `tienda`.`d`",
                "GRANT SELECT ON `tienda`.`d` TO 'lee'@'%' WITH GRANT OPTION",
                "GRANT UPDATE (`nombre`) ON `tienda`.`d` TO 've'@'%'",
                "REVOKE ALL PRIVILEGES ON `tienda`.`c` FROM 'lee'@'%'",
                "REVOKE GRANT OPTION ON `tienda`.`c` FROM 'lee'@'%'",
                "REVOKE ALL PRIVILEGES ON `tienda`.`c` FROM 've'@'%'",
            ]
        );
        let unread = [(Fact::Grants, None)];
        let plan = action_plan(Dialect::MySql, &table, &rename("d"), &unread, true).unwrap();
        assert!(plan.grants_unknown);
    }

    #[test]
    fn what_an_engine_cannot_do_is_refused() {
        let refused = |dialect, kind, action: &ObjectAction| {
            action_plan(dialect, &object(kind, "x"), action, &[], true)
                == Err(ActionProblem::Unsupported)
        };
        for dialect in [Dialect::MySql, Dialect::MariaDb] {
            assert!(refused(dialect, ObjectKind::Trigger, &rename("y")));
            assert!(refused(dialect, ObjectKind::Function, &rename("y")));
        }
        assert!(!refused(
            Dialect::Postgres,
            ObjectKind::Trigger,
            &rename("y")
        ));
        assert!(refused(
            Dialect::Postgres,
            ObjectKind::MaterializedView,
            &ObjectAction::Truncate
        ));
        // PostgreSQL recortaria el nombre sin avisar.
        assert_eq!(
            action_plan(
                Dialect::Postgres,
                &object(ObjectKind::Table, "x"),
                &rename(&"ñ".repeat(32)),
                &[],
                false
            ),
            Err(ActionProblem::NameTooLong { longest: 63 })
        );
    }

    #[test]
    fn the_rows_are_counted_when_they_are_few_and_estimated_when_not() {
        let count = |counted: Option<Rows>, estimated: &str| {
            let facts = [
                (Fact::Counted, counted),
                (Fact::Estimated, rows(&[&[estimated]])),
            ];
            let table = object(ObjectKind::Table, "c");
            let plan = action_plan(
                Dialect::MySql,
                &table,
                &ObjectAction::Truncate,
                &facts,
                true,
            )
            .unwrap();
            (plan.rows, plan.precision)
        };
        assert_eq!(count(rows(&[&["3"]]), "900"), (Some(3), Precision::Exact));
        assert_eq!(
            count(rows(&[&["10001"]]), "48210"),
            (Some(48210), Precision::Estimated)
        );
        assert_eq!(
            count(rows(&[&["10001"]]), "0"),
            (Some(10_000), Precision::AtLeast)
        );
        assert_eq!(count(None, "0"), (None, Precision::Estimated));
    }

    #[test]
    fn a_routine_is_named_with_its_parameters_and_never_cascades() {
        let facts = [(Fact::Exists, rows(&[&["a integer"]]))];
        let function = object(ObjectKind::Function, "f");
        let drop = ObjectAction::Drop;
        let plan = action_plan(Dialect::Postgres, &function, &drop, &facts, false).unwrap();
        assert_eq!(
            plan.statements,
            ["DROP FUNCTION \"tienda\".\"f\"(a integer)"]
        );
        let gone = [(Fact::Exists, rows(&[]))];
        assert_eq!(
            action_plan(Dialect::Postgres, &function, &drop, &gone, false),
            Err(ActionProblem::Gone)
        );
        let trigger = object(ObjectKind::Trigger, "g");
        let plan = action_plan(Dialect::Postgres, &trigger, &drop, &[], false).unwrap();
        assert_eq!(plan.statements, ["DROP TRIGGER \"g\" ON \"tienda\".\"t\""]);
        let plan = action_plan(Dialect::MySql, &trigger, &drop, &[], true).unwrap();
        assert_eq!(plan.statements, ["DROP TRIGGER `tienda`.`g`"]);
    }
}
