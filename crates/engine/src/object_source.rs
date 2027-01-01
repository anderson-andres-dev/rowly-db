//! El codigo de una rutina, un trigger o una vista: con que consultas se lee,
//! que se ejecuta para cambiarlo y que se conserva al hacerlo.
//!
//! El nombre y los parametros no se cambian desde aqui: en unos motores
//! crearian otro objeto y en otros el `DROP` borraria el original. Lo que
//! cambia de un motor a otro es el [`SourceRules`] de su definicion
//! (dialects/). Comprobado contra servidores reales (`crates/server-tests`,
//! `object_source`).

use crate::Dialect;
use crate::table_design::Catalog;
use serde::{Deserialize, Serialize};
use sqlparser::tokenizer::{Location, Token, Tokenizer};

/// Como se reemplaza el codigo en un motor.
#[derive(Debug, Clone, Copy)]
pub struct SourceRules {
    /// `CREATE OR REPLACE` en rutinas y triggers. Sin el, `DROP` y `CREATE`.
    pub replaces: bool,
    /// El permiso que deja ver el codigo de una rutina ajena, y desde que
    /// version existe.
    pub routine_privilege: &'static str,
    pub routine_privilege_since: &'static [u32],
    /// El que hacia falta antes.
    pub older_routine_privilege: &'static str,
    /// `ALTER ... RENAME TO` en rutinas y triggers.
    pub renames_routines: bool,
    /// Un nombre mas largo, en bytes, se recorta sin avisar.
    pub cuts_names_at: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ObjectKind {
    Procedure,
    Function,
    Trigger,
    View,
    MaterializedView,
    /// Solo para las acciones del arbol (`object_actions`): su definicion se
    /// cambia en el diseñador de tablas.
    Table,
}

impl ObjectKind {
    fn is_routine(self) -> bool {
        matches!(self, ObjectKind::Procedure | ObjectKind::Function)
    }

    fn is_view(self) -> bool {
        matches!(self, ObjectKind::View | ObjectKind::MaterializedView)
    }

    /// El permiso que falta cuando el servidor no deja leerlo, si siempre es
    /// el mismo.
    pub fn privilege(self) -> Option<&'static str> {
        match self {
            ObjectKind::Trigger => Some("TRIGGER"),
            ObjectKind::View | ObjectKind::MaterializedView => Some("SHOW VIEW"),
            ObjectKind::Procedure | ObjectKind::Function | ObjectKind::Table => None,
        }
    }

    pub(crate) fn keyword(self) -> &'static str {
        match self {
            ObjectKind::Procedure => "PROCEDURE",
            ObjectKind::Function => "FUNCTION",
            ObjectKind::Trigger => "TRIGGER",
            ObjectKind::View => "VIEW",
            ObjectKind::MaterializedView => "MATERIALIZED VIEW",
            ObjectKind::Table => "TABLE",
        }
    }
}

/// Que objeto es. `arguments` distingue las sobrecargas de PostgreSQL;
/// `table` es la del trigger.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectRef {
    pub kind: ObjectKind,
    pub schema: String,
    pub name: String,
    #[serde(default)]
    pub arguments: String,
    #[serde(default)]
    pub table: String,
}

/// El objeto como esta en el servidor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectSource {
    pub object: ObjectRef,
    /// `None`: el usuario de la conexion no puede verlo.
    pub source: Option<String>,
    /// El permiso que falta, si no se ve.
    pub missing_privilege: Option<String>,
    /// La funcion que ejecuta un trigger, si es un objeto aparte.
    pub function: Option<ObjectRef>,
    /// Se borra y se vuelve a crear: un momento no existe.
    pub recreated: bool,
    /// Sus permisos no se pudieron leer: recrearlo los pierde.
    pub grants_unknown: bool,
    /// Las vistas que la usan, donde el servidor no avisa si dejan de servir.
    pub dependents: Vec<String>,
    /// Lo que se ejecuta antes del `CREATE`, para que valga lo mismo que antes.
    before: Vec<String>,
    /// Lo que se vuelve a poner despues.
    after: Vec<String>,
    /// El lugar del trigger entre los de su misma tabla y momento.
    order: String,
    /// Aqui una funcion tiene que declarar como usa los datos.
    declares_data_use: bool,
}

/// Una consulta de la lectura. `optional`: si falla, se sigue sin ella.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceQuery {
    pub sql: String,
    pub optional: bool,
}

pub type Rows = Vec<Vec<Option<String>>>;

/// Lo que se ejecuta para cambiar el codigo.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourcePlan {
    /// Cada una en orden, en una sesion propia. Lo que se revisa.
    pub statements: Vec<String>,
    /// La del `CREATE`: antes de ella nada se perdio; despues, ya esta.
    pub create_at: usize,
    /// Lo que se intenta antes de borrar: no cambia nada.
    pub rehearsal: Option<Rehearsal>,
    /// Lo que devuelve la version anterior si el `CREATE` falla.
    pub undo: Vec<String>,
    /// El texto agregado al del usuario, en caracteres: desde donde y cuanto.
    pub inserted: (usize, usize),
}

/// El mismo `CREATE` con el objeto todavia en su sitio. El servidor revisa la
/// sintaxis y los permisos antes de negarse por `expected`; cualquier otro
/// error es el que habria dado despues del `DROP`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rehearsal {
    pub statements: Vec<String>,
    pub expected: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SourceProblem {
    /// El nombre, los parametros o la tabla no son los del objeto.
    Signature { expected: String },
    /// No se lee como una sola definicion completa.
    Incomplete,
    /// Falta `DETERMINISTIC`, `NO SQL` o `READS SQL DATA`, y el servidor la
    /// rechazaria con la original ya borrada.
    DataUseUndeclared,
}

/// "Ya existe" (una rutina) y "el trigger de referencia no existe".
const ROUTINE_EXISTS: &str = "1304";
const NO_REFERENCED_TRIGGER: &str = "3011";
/// Los errores que dicen que no se puede ver el objeto, no que no este.
const DENIED: [&str; 2] = ["1227", "1142"];

/// Si `code` al leer significa que falta un permiso.
pub fn is_denied(code: Option<&str>) -> bool {
    code.is_some_and(|code| DENIED.contains(&code))
}

/// `CREATE OR REPLACE VIEW` no quita, renombra ni cambia el tipo de columnas.
const COLUMNS_FIXED: &str = "42P16";
const UNDEFINED_COLUMN: &str = "42703";

/// Si el servidor no reemplaza esta vista, pero si deja recrearla.
pub fn needs_recreating(original: &ObjectSource, code: Option<&str>) -> bool {
    original.object.kind == ObjectKind::View && !original.recreated && code == Some(COLUMNS_FIXED)
}

/// Si lo que fallo despues del `CREATE` era de una columna que ya no esta.
pub fn lost_its_column(original: &ObjectSource, code: Option<&str>) -> bool {
    original.object.kind.is_view() && original.recreated && code == Some(UNDEFINED_COLUMN)
}

impl ObjectSource {
    /// El mismo, para borrarlo y volverlo a crear aunque se pueda reemplazar.
    /// Solo donde las dos cosas van en una transaccion.
    pub fn recreating(mut self, dialect: Dialect) -> Self {
        self.recreated |=
            self.object.kind == ObjectKind::View && dialect.definition().tables.transactional_ddl;
        self
    }
}

pub(crate) fn qualified(dialect: Dialect, schema: &str, name: &str) -> String {
    format!(
        "{}.{}",
        dialect.quote_identifier(schema),
        dialect.quote_identifier(name)
    )
}

/// Las consultas que leen `object`, en el orden que espera [`read_source`].
pub fn source_queries(
    dialect: Dialect,
    object: &ObjectRef,
    backslash_escapes: bool,
) -> Vec<SourceQuery> {
    let text = |value: &str| dialect.string_literal_with(value, backslash_escapes);
    let needed = |sql: String| SourceQuery {
        sql,
        optional: false,
    };
    let (schema, name) = (text(&object.schema), text(&object.name));
    match dialect.definition().tables.catalog {
        Catalog::ShowCreate => {
            let mut queries = vec![
                needed(format!(
                    "SHOW CREATE {} {}",
                    object.kind.keyword(),
                    qualified(dialect, &object.schema, &object.name)
                )),
                needed(
                    "SELECT @@session.sql_mode, @@session.collation_connection, DATABASE(), \
                     CAST(@@global.log_bin AS CHAR), \
                     CAST(@@global.log_bin_trust_function_creators AS CHAR), VERSION()"
                        .into(),
                ),
            ];
            if object.kind == ObjectKind::Trigger {
                // Los de su misma tabla, momento y evento, en orden.
                queries.push(needed(format!(
                    "SELECT o.TRIGGER_NAME, t.EVENT_OBJECT_TABLE, t.ACTION_TIMING, t.EVENT_MANIPULATION \
                     FROM information_schema.TRIGGERS t JOIN information_schema.TRIGGERS o \
                       ON o.TRIGGER_SCHEMA = t.TRIGGER_SCHEMA \
                      AND o.EVENT_OBJECT_TABLE = t.EVENT_OBJECT_TABLE \
                      AND o.ACTION_TIMING = t.ACTION_TIMING \
                      AND o.EVENT_MANIPULATION = t.EVENT_MANIPULATION \
                     WHERE t.TRIGGER_SCHEMA = {schema} AND t.TRIGGER_NAME = {name} \
                     ORDER BY o.ACTION_ORDER"
                )));
            } else if object.kind.is_view() {
                // El servidor guarda cada tabla con su schema, entre `...`.
                queries.push(SourceQuery {
                    sql: format!(
                        "SELECT TABLE_SCHEMA, TABLE_NAME FROM information_schema.VIEWS \
                         WHERE LOCATE({}, VIEW_DEFINITION) > 0 \
                           AND NOT (TABLE_SCHEMA = {schema} AND TABLE_NAME = {name}) \
                         ORDER BY TABLE_SCHEMA <> {schema}, TABLE_SCHEMA, TABLE_NAME",
                        text(&qualified(dialect, &object.schema, &object.name))
                    ),
                    optional: true,
                });
            } else if !dialect.definition().sources.replaces {
                queries.push(SourceQuery {
                    sql: format!(
                        "SELECT User, Host, CAST(Proc_priv AS CHAR) FROM mysql.procs_priv \
                         WHERE Db = {schema} AND Routine_name = {name} AND Routine_type = {} \
                         ORDER BY User, Host",
                        text(object.kind.keyword())
                    ),
                    optional: true,
                });
            }
            queries
        }
        Catalog::PgCatalog if object.kind == ObjectKind::Trigger => vec![needed(format!(
            "SELECT pg_get_triggerdef(t.oid), t.tgenabled::text, obj_description(t.oid, 'pg_trigger'), \
             fn.nspname::text, p.proname::text, pg_get_function_arguments(p.oid), \
             CASE WHEN t.tgconstraint <> 0 THEN '1' ELSE '' END, \
             current_setting('server_version_num') \
             FROM pg_trigger t \
             JOIN pg_class c ON c.oid = t.tgrelid \
             JOIN pg_namespace n ON n.oid = c.relnamespace \
             JOIN pg_proc p ON p.oid = t.tgfoid \
             JOIN pg_namespace fn ON fn.oid = p.pronamespace \
             WHERE n.nspname = {schema} AND c.relname = {} AND t.tgname = {name} \
               AND NOT t.tgisinternal",
            text(&object.table)
        ))],
        Catalog::PgCatalog if object.kind.is_view() => {
            let view = format!(
                "WITH o AS (SELECT c.*, format('%I.%I', n.nspname, c.relname) AS named, \
                   CASE c.relkind WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'VIEW' END AS word \
                 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
                 WHERE n.nspname = {schema} AND c.relname = {name} AND c.relkind = '{}')",
                if object.kind == ObjectKind::View {
                    "v"
                } else {
                    "m"
                }
            );
            vec![
                needed(format!("{view} {PG_VIEW}")),
                needed(format!("{view} {PG_VIEW_BELONGINGS}")),
            ]
        }
        Catalog::PgCatalog => {
            let arguments = text(&object.arguments);
            vec![needed(format!(
                "SELECT pg_get_functiondef(p.oid), pg_get_function_arguments(p.oid) \
                 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace \
                 WHERE n.nspname = {schema} AND p.proname = {name} \
                   AND (pg_get_function_arguments(p.oid) = {arguments} \
                     OR pg_get_function_identity_arguments(p.oid) = {arguments}) \
                   AND NOT EXISTS (SELECT 1 FROM pg_aggregate a WHERE a.aggfnoid = p.oid)"
            ))]
        }
    }
}

/// Una vista no guarda su `CREATE`: se arma con todo lo que `OR REPLACE`
/// quitaria si no se vuelve a escribir.
const PG_VIEW: &str = "SELECT concat( \
      CASE o.relkind WHEN 'm' THEN 'CREATE ' ELSE 'CREATE OR REPLACE ' END, o.word, ' ', o.named, \
      (SELECT E'\\nUSING ' || quote_ident(am.amname) FROM pg_am am \
        WHERE am.oid = o.relam AND am.amname <> 'heap'), \
      (SELECT E'\\nWITH (' || string_agg(opt, ', ') || ')' FROM ( \
         SELECT unnest(o.reloptions) AS opt UNION ALL \
         SELECT 'toast.' || unnest(t.reloptions) FROM pg_class t WHERE t.oid = o.reltoastrelid) opts), \
      (SELECT E'\\nTABLESPACE ' || quote_ident(s.spcname) FROM pg_tablespace s WHERE s.oid = o.reltablespace), \
      E' AS\\n', regexp_replace(pg_get_viewdef(o.oid, true), '^\\s+|;\\s*$', '', 'g'), \
      CASE WHEN o.relkind = 'm' AND NOT o.relispopulated THEN E'\\nWITH NO DATA' END) \
    FROM o";

/// Lo que se va con el `DROP`, como las sentencias que lo devuelven. El dueño,
/// al final: despues ya no se podria tocar.
const PG_VIEW_BELONGINGS: &str = "SELECT sql FROM o CROSS JOIN LATERAL ( \
      SELECT 1 AS step, a.attnum::int AS at, format('ALTER VIEW %s ALTER COLUMN %I SET DEFAULT %s', \
          o.named, a.attname, pg_get_expr(d.adbin, d.adrelid)) AS sql \
        FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum \
        WHERE d.adrelid = o.oid AND o.relkind = 'v' \
      UNION ALL SELECT 2, i.indexrelid::int, pg_get_indexdef(i.indexrelid) \
        FROM pg_index i WHERE i.indrelid = o.oid \
      UNION ALL SELECT 3, i.indexrelid::int, format('ALTER %s %s CLUSTER ON %I', o.word, o.named, x.relname) \
        FROM pg_index i JOIN pg_class x ON x.oid = i.indexrelid WHERE i.indrelid = o.oid AND i.indisclustered \
      UNION ALL SELECT 4, i.indexrelid::int, format('COMMENT ON INDEX %I.%I IS %L', n.nspname, x.relname, \
          obj_description(x.oid, 'pg_class')) \
        FROM pg_index i JOIN pg_class x ON x.oid = i.indexrelid JOIN pg_namespace n ON n.oid = x.relnamespace \
        WHERE i.indrelid = o.oid AND obj_description(x.oid, 'pg_class') IS NOT NULL \
      UNION ALL SELECT 5, r.oid::int, rtrim(pg_get_ruledef(r.oid), ';') \
        FROM pg_rewrite r WHERE r.ev_class = o.oid AND r.rulename <> '_RETURN' \
      UNION ALL SELECT 6, t.oid::int, pg_get_triggerdef(t.oid) \
        FROM pg_trigger t WHERE t.tgrelid = o.oid AND NOT t.tgisinternal \
      UNION ALL SELECT 7, t.oid::int, format('COMMENT ON TRIGGER %I ON %s IS %L', t.tgname, o.named, \
          obj_description(t.oid, 'pg_trigger')) \
        FROM pg_trigger t WHERE t.tgrelid = o.oid AND NOT t.tgisinternal \
          AND obj_description(t.oid, 'pg_trigger') IS NOT NULL \
      UNION ALL SELECT 8, 0, format('COMMENT ON %s %s IS %L', o.word, o.named, obj_description(o.oid, 'pg_class')) \
        WHERE obj_description(o.oid, 'pg_class') IS NOT NULL \
      UNION ALL SELECT 9, a.attnum::int, format('COMMENT ON COLUMN %s.%I IS %L', o.named, a.attname, \
          col_description(o.oid, a.attnum)) \
        FROM pg_attribute a WHERE a.attrelid = o.oid AND a.attnum > 0 AND NOT a.attisdropped \
          AND col_description(o.oid, a.attnum) IS NOT NULL \
      UNION ALL SELECT 10, 0, format('REVOKE ALL ON %s FROM %s', o.named, string_agg(DISTINCT \
          CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(g.grantee)) END, ', ')) \
        FROM pg_default_acl d, aclexplode(d.defaclacl) g \
        WHERE d.defaclobjtype = 'r' AND d.defaclnamespace IN (0, o.relnamespace) \
          AND pg_get_userbyid(d.defaclrole) = current_user AND g.grantee <> d.defaclrole \
        HAVING count(*) > 0 \
      UNION ALL SELECT 11, g.grantee::int, format('GRANT %s ON %s TO %s%s', \
          string_agg(g.privilege_type, ', ' ORDER BY g.privilege_type), o.named, \
          CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(g.grantee)) END, \
          CASE WHEN g.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END) \
        FROM (SELECT DISTINCT grantee, privilege_type, is_grantable FROM aclexplode(o.relacl)) g \
        WHERE g.grantee <> o.relowner GROUP BY g.grantee, g.is_grantable \
      UNION ALL SELECT 12, a.attnum::int, format('GRANT %s (%I) ON %s TO %s%s', g.privilege_type, a.attname, o.named, \
          CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(g.grantee)) END, \
          CASE WHEN g.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END) \
        FROM pg_attribute a, aclexplode(a.attacl) g \
        WHERE a.attrelid = o.oid AND a.attnum > 0 AND NOT a.attisdropped AND g.grantee <> o.relowner \
      UNION ALL SELECT 13, 0, format('ALTER %s %s OWNER TO %I', o.word, o.named, pg_get_userbyid(o.relowner)) \
        WHERE pg_get_userbyid(o.relowner) <> current_user \
    ) belongings ORDER BY step, at, sql";

pub(crate) fn cell(row: &[Option<String>], at: usize) -> String {
    row.get(at).cloned().flatten().unwrap_or_default()
}

/// El objeto, con las filas de [`source_queries`] (`None`: una opcional que
/// fallo). `None` si no esta.
pub fn read_source(
    dialect: Dialect,
    object: &ObjectRef,
    results: &[Option<Rows>],
    backslash_escapes: bool,
) -> Option<ObjectSource> {
    let first = results.first()?.as_ref()?.first()?;
    let mut found = unseen(object.clone(), None);
    match dialect.definition().tables.catalog {
        Catalog::ShowCreate => {
            let session = results.get(1)?.as_ref()?.first()?;
            let rules = &dialect.definition().sources;
            if object.kind.is_view() {
                found.source = first.get(1).cloned().flatten();
                if object.schema != cell(session, 2) {
                    found
                        .before
                        .push(format!("USE {}", dialect.quote_identifier(&object.schema)));
                }
                // Otro juego de caracteres perderia lo que no cabe en el.
                let (theirs, ours) = (cell(first, 3), cell(session, 1));
                let charset = |name: &str| name.split('_').next().unwrap_or("").to_string();
                if theirs != ours && charset(&theirs) == charset(&ours) {
                    found.before.push(format!(
                        "SET SESSION collation_connection = {}",
                        dialect.string_literal_with(&theirs, backslash_escapes)
                    ));
                }
                found.dependents = results
                    .get(2)
                    .and_then(Option::as_ref)
                    .into_iter()
                    .flatten()
                    .map(|row| match cell(row, 0) {
                        schema if schema == object.schema => cell(row, 1),
                        schema => format!("{schema}.{}", cell(row, 1)),
                    })
                    .collect();
                return Some(found);
            }
            found.source = first.get(2).cloned().flatten();
            found.recreated = !rules.replaces;
            if found.source.is_none() {
                found.missing_privilege = Some(routine_privilege(rules, &cell(session, 5)).into());
                return Some(found);
            }
            let text = |value: &str| dialect.string_literal_with(value, backslash_escapes);
            let (mode, collation) = (cell(first, 1), cell(first, 4));
            if mode != cell(session, 0) {
                found
                    .before
                    .push(format!("SET SESSION sql_mode = {}", text(&mode)));
            }
            if !collation.is_empty() && collation != cell(session, 1) {
                found.before.push(format!(
                    "SET SESSION collation_connection = {}",
                    text(&collation)
                ));
            }
            if object.schema != cell(session, 2) {
                found
                    .before
                    .push(format!("USE {}", dialect.quote_identifier(&object.schema)));
            }
            found.declares_data_use = object.kind == ObjectKind::Function
                && !rules.replaces
                && cell(session, 3) == "1"
                && cell(session, 4) == "0";
            if object.kind == ObjectKind::Trigger {
                let siblings = results.get(2)?.as_ref()?;
                found.object.table = cell(siblings.first()?, 1);
                found.order = order_clause(dialect, siblings, &object.name);
            } else if !rules.replaces {
                match results.get(2).and_then(Option::as_ref) {
                    Some(rows) => {
                        let on = format!(
                            "{} {}",
                            object.kind.keyword(),
                            qualified(dialect, &object.schema, &object.name)
                        );
                        found.after = rows
                            .iter()
                            .filter_map(|row| grant(dialect, &on, None, row, backslash_escapes))
                            .collect();
                    }
                    None => found.grants_unknown = true,
                }
            }
        }
        Catalog::PgCatalog if object.kind == ObjectKind::Trigger => {
            let table = qualified(dialect, &object.schema, &object.table);
            let name = dialect.quote_identifier(&object.name);
            found.source = Some(broken_before_for_each(dialect, &cell(first, 0)));
            // `OR REPLACE` en un trigger: PostgreSQL 14, y nunca en uno CONSTRAINT.
            let version: u32 = cell(first, 7).parse().unwrap_or(0);
            found.recreated = cell(first, 6) == "1" || version < 140_000;
            let state = match cell(first, 1).as_str() {
                "D" => Some("DISABLE"),
                "R" => Some("ENABLE REPLICA"),
                "A" => Some("ENABLE ALWAYS"),
                _ => None,
            };
            if let Some(state) = state {
                found
                    .after
                    .push(format!("ALTER TABLE {table} {state} TRIGGER {name}"));
            }
            let comment = cell(first, 2);
            if found.recreated && !comment.is_empty() {
                found.after.push(format!(
                    "COMMENT ON TRIGGER {name} ON {table} IS {}",
                    dialect.string_literal_with(&comment, backslash_escapes)
                ));
            }
            found.function = Some(ObjectRef {
                kind: ObjectKind::Function,
                schema: cell(first, 3),
                name: cell(first, 4),
                arguments: cell(first, 5),
                table: String::new(),
            });
        }
        Catalog::PgCatalog if object.kind.is_view() => {
            found.source = Some(cell(first, 0));
            found.recreated = object.kind == ObjectKind::MaterializedView;
            let belongings = results.get(1)?.as_ref()?;
            found.after = belongings.iter().map(|row| cell(row, 0)).collect();
        }
        Catalog::PgCatalog => {
            found.source = Some(cell(first, 0).trim_end().to_string());
            found.object.arguments = cell(first, 1);
        }
    }
    Some(found)
}

/// El objeto cuando el servidor no deja leerlo.
pub fn unseen(object: ObjectRef, missing_privilege: Option<String>) -> ObjectSource {
    ObjectSource {
        object,
        source: None,
        missing_privilege,
        function: None,
        recreated: false,
        grants_unknown: false,
        dependents: Vec::new(),
        before: Vec::new(),
        after: Vec::new(),
        order: String::new(),
        declares_data_use: false,
    }
}

fn routine_privilege(rules: &SourceRules, version: &str) -> &'static str {
    let numbers = crate::lines::numbers(version.split(['-', '+']).next().unwrap_or(""));
    if numbers.as_slice() >= rules.routine_privilege_since {
        rules.routine_privilege
    } else {
        rules.older_routine_privilege
    }
}

/// `FOLLOWS` el anterior o `PRECEDES` el siguiente: recreado sin eso, el
/// trigger pasa a ser el ultimo.
fn order_clause(dialect: Dialect, siblings: &Rows, name: &str) -> String {
    let names: Vec<String> = siblings.iter().map(|row| cell(row, 0)).collect();
    let Some(at) = names.iter().position(|sibling| sibling == name) else {
        return String::new();
    };
    // El ultimo ya queda ultimo.
    if at + 1 == names.len() {
        return String::new();
    }
    match at.checked_sub(1) {
        Some(before) => format!("FOLLOWS {}", dialect.quote_identifier(&names[before])),
        None => format!("PRECEDES {}", dialect.quote_identifier(&names[at + 1])),
    }
}

/// Una cuenta; un rol de MariaDB no tiene host.
pub(crate) fn grantee(dialect: Dialect, user: &str, host: &str, backslash_escapes: bool) -> String {
    let text = |value: &str| dialect.string_literal_with(value, backslash_escapes);
    if host.is_empty() {
        text(user)
    } else {
        format!("{}@{}", text(user), text(host))
    }
}

/// El `GRANT` de una fila de permisos: cuenta, host y privilegios. `on`: el
/// objeto; `column`: si es solo de una columna.
pub(crate) fn grant(
    dialect: Dialect,
    on: &str,
    column: Option<&str>,
    row: &[Option<String>],
    backslash_escapes: bool,
) -> Option<String> {
    let (mut privileges, mut option) = (Vec::new(), "");
    for privilege in cell(row, 2).split(',') {
        let name = match privilege.to_ascii_uppercase().as_str() {
            "GRANT" => {
                option = " WITH GRANT OPTION";
                continue;
            }
            "" => continue,
            // MariaDB lo guarda con un nombre y lo concede con otro.
            "DELETE VERSIONING ROWS" => "DELETE HISTORY".to_string(),
            other => other.to_string(),
        };
        privileges.push(match column {
            Some(column) => format!("{name} ({column})"),
            None => name,
        });
    }
    if privileges.is_empty() {
        if option.is_empty() {
            return None;
        }
        privileges.push("USAGE".into());
    }
    Some(format!(
        "GRANT {} ON {on} TO {}{option}",
        privileges.join(", "),
        grantee(dialect, &cell(row, 0), &cell(row, 1), backslash_escapes),
    ))
}

/// PostgreSQL da el trigger en una sola linea.
fn broken_before_for_each(dialect: Dialect, source: &str) -> String {
    let broken = tokens(dialect, source).and_then(|tokens| {
        let at = (0..tokens.len())
            .find(|at| tokens[*at].is("FOR") && tokens.get(at + 1).is_some_and(|t| t.is("EACH")))?;
        let (before, after) = source.split_at(tokens[at].start);
        Some(format!("{}\n{after}", before.trim_end()))
    });
    broken.unwrap_or_else(|| source.to_string())
}

struct Piece {
    token: Token,
    start: usize,
    end: usize,
}

impl Piece {
    fn is(&self, word: &str) -> bool {
        matches!(&self.token, Token::Word(value)
            if value.quote_style.is_none() && value.value.eq_ignore_ascii_case(word))
    }
}

/// Los tokens con su lugar en el texto, en bytes, sin espacios ni comentarios.
fn tokens(dialect: Dialect, sql: &str) -> Option<Vec<Piece>> {
    let all = Tokenizer::new(&*dialect.as_sqlparser_dialect(), sql)
        .tokenize_with_location()
        .ok()?;
    let mut lines = vec![0];
    lines.extend(sql.match_indices('\n').map(|(at, _)| at + 1));
    let offset = |location: Location| {
        let line = lines.get((location.line as usize).saturating_sub(1))?;
        let rest = &sql[*line..];
        let column = (location.column as usize).saturating_sub(1);
        Some(
            line + rest
                .char_indices()
                .nth(column)
                .map_or(rest.len(), |(at, _)| at),
        )
    };
    all.into_iter()
        .filter(|token| !matches!(token.token, Token::Whitespace(_) | Token::EOF))
        .map(|token| {
            Some(Piece {
                start: offset(token.span.start)?,
                end: offset(token.span.end)?,
                token: token.token,
            })
        })
        .collect()
}

/// Lo que va antes del cuerpo.
struct Header {
    /// Donde termina `CREATE`, y si sigue `OR REPLACE`.
    create_end: usize,
    replaces: bool,
    kind: ObjectKind,
    name: Vec<String>,
    name_span: (usize, usize),
    /// Como se escribio el nombre con sus parametros, en una linea.
    label: String,
    /// Los parametros sin sus valores por defecto.
    parameters: String,
    /// Del trigger: la tabla, su momento con sus eventos, y donde termina
    /// `FOR EACH ROW`.
    table: Vec<String>,
    event: String,
    row_end: usize,
    /// Donde termina el `FOLLOWS` o `PRECEDES` que siga, si lo hay.
    order_end: usize,
    /// Declara como usa los datos.
    data_use: bool,
}

fn header(dialect: Dialect, sql: &str) -> Option<Header> {
    let pieces = tokens(dialect, sql)?;
    let is = |at: usize, word: &str| pieces.get(at).is_some_and(|piece| piece.is(word));
    if !is(0, "CREATE") {
        return None;
    }
    let replaces = is(1, "OR") && is(2, "REPLACE");
    let mut at = if replaces { 3 } else { 1 };
    // ALGORITHM, DEFINER = `quien`@`donde`, SQL SECURITY, CONSTRAINT.
    let kind = loop {
        if at > 20 || at >= pieces.len() {
            return None;
        }
        let kind = [
            ObjectKind::Procedure,
            ObjectKind::Function,
            ObjectKind::Trigger,
            ObjectKind::View,
        ]
        .into_iter()
        .find(|kind| is(at, kind.keyword()));
        at += 1;
        if let Some(kind) = kind {
            if kind == ObjectKind::View && is(at - 2, "MATERIALIZED") {
                break ObjectKind::MaterializedView;
            }
            break kind;
        }
    };
    let folds = dialect.folds_unquoted_to_lowercase();
    let word = |piece: &Piece| match &piece.token {
        Token::Word(value) if value.quote_style.is_none() && folds => {
            Some(value.value.to_lowercase())
        }
        Token::Word(value) => Some(value.value.clone()),
        // Creada con ANSI_QUOTES, MySQL devuelve sus nombres entre "...".
        Token::DoubleQuotedString(value) => Some(value.clone()),
        _ => None,
    };
    // `a.b`: las partes y donde sigue.
    let path = |mut at: usize| {
        let mut parts = vec![word(pieces.get(at)?)?];
        while pieces.get(at + 1).is_some_and(|p| p.token == Token::Period) {
            parts.push(word(pieces.get(at + 2)?)?);
            at += 2;
        }
        Some((parts, at + 1))
    };
    let (name, next) = path(at)?;
    let name_span = (pieces[at].start, pieces[next - 1].end);
    let mut found = Header {
        create_end: pieces[0].end,
        replaces,
        kind,
        name,
        name_span,
        label: sql[name_span.0..name_span.1].to_string(),
        parameters: String::new(),
        table: Vec::new(),
        event: String::new(),
        row_end: 0,
        order_end: 0,
        data_use: false,
    };
    if kind.is_view() {
        return Some(found);
    }
    if kind == ObjectKind::Trigger {
        let on = (next..pieces.len()).find(|at| is(*at, "ON"))?;
        found.event = canonical(&pieces[next..on]);
        found.table = path(on + 1)?.0;
        let row = (on + 1..pieces.len()).find(|at| is(*at, "EACH") && is(at + 1, "ROW"));
        if let Some(row) = row {
            found.row_end = pieces[row + 1].end;
            found.order_end = match pieces.get(row + 3) {
                Some(other) if is(row + 2, "FOLLOWS") || is(row + 2, "PRECEDES") => other.end,
                _ => found.row_end,
            };
        }
        return Some(found);
    }
    if pieces.get(next)?.token != Token::LParen {
        return None;
    }
    let mut depth = 0usize;
    let close = (next..pieces.len()).find(|at| {
        match pieces[*at].token {
            Token::LParen => depth += 1,
            Token::RParen => depth -= 1,
            _ => {}
        }
        depth == 0
    })?;
    let written: Vec<&str> = sql[pieces[next].start..pieces[close].end]
        .split_whitespace()
        .collect();
    found.label.push_str(&written.join(" "));
    found.parameters = canonical(&without_defaults(&pieces[next + 1..close]));
    let body = (close + 1..pieces.len())
        .find(|at| is(*at, "BEGIN") || is(*at, "RETURN") || is(*at, "AS"))
        .unwrap_or(pieces.len());
    found.data_use = (close + 1..body).any(|at| {
        (is(at, "DETERMINISTIC") && !is(at - 1, "NOT"))
            || (is(at, "NO") && is(at + 1, "SQL"))
            || (is(at, "READS") && is(at + 1, "SQL"))
    });
    Some(found)
}

/// Un valor por defecto si se puede cambiar: se quita de la comparacion.
fn without_defaults(pieces: &[Piece]) -> Vec<&Piece> {
    let (mut depth, mut skipping) = (0usize, false);
    let mut kept = Vec::new();
    for piece in pieces {
        match piece.token {
            Token::LParen => depth += 1,
            Token::RParen => depth = depth.saturating_sub(1),
            Token::Comma if depth == 0 => skipping = false,
            _ if depth == 0 && (piece.is("DEFAULT") || piece.token == Token::Eq) => skipping = true,
            _ => {}
        }
        if !skipping {
            kept.push(piece);
        }
    }
    kept
}

/// Los tokens separados por un espacio, lo que no va entre comillas en
/// mayusculas: dos textos iguales para el motor quedan iguales.
fn canonical<'a>(
    pieces: impl IntoIterator<Item = &'a (impl std::borrow::Borrow<Piece> + 'a)>,
) -> String {
    let words: Vec<String> = pieces
        .into_iter()
        .map(|piece| match &piece.borrow().token {
            Token::Word(value) if value.quote_style.is_none() => value.value.to_uppercase(),
            // `a` y a son el mismo nombre si no hay nada que distinguir.
            Token::Word(value)
                if value
                    .value
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c == '_') =>
            {
                value.value.to_uppercase()
            }
            other => other.to_string(),
        })
        .collect();
    words.join(" ")
}

/// Si `written` nombra lo mismo que `known` (un nombre, con su schema o sin
/// el). `loose`: sin distinguir mayusculas.
fn same_path(written: &[String], known: &[String], loose: bool, needs_schema: bool) -> bool {
    if needs_schema && known.len() == 2 && written.len() != 2 {
        return false;
    }
    let equal = |a: &String, b: &String| a == b || (loose && a.eq_ignore_ascii_case(b));
    written.len() <= known.len()
        && !written.is_empty()
        && written
            .iter()
            .rev()
            .zip(known.iter().rev())
            .all(|(a, b)| equal(a, b))
}

fn without_terminator(sql: &str) -> &str {
    sql.trim()
        .trim_end_matches(|c: char| c == ';' || c.is_whitespace())
}

/// Lo que se ejecuta para que el objeto quede con el codigo `draft`.
pub fn source_plan(
    dialect: Dialect,
    original: &ObjectSource,
    draft: &str,
) -> Result<SourcePlan, SourceProblem> {
    let object = &original.object;
    let rules = &dialect.definition().sources;
    let source = without_terminator(original.source.as_deref().unwrap_or_default());
    let leading = draft.chars().take_while(|c| c.is_whitespace()).count();
    let draft = without_terminator(draft);
    let known = header(dialect, source).ok_or(SourceProblem::Incomplete)?;
    let written = header(dialect, draft).ok_or(SourceProblem::Incomplete)?;

    // Donde el codigo leido nombra el schema, sin el iria a parar a otro.
    let qualifies = dialect.definition().tables.catalog == Catalog::PgCatalog;
    let routine = object.kind.is_routine();
    let trigger = object.kind == ObjectKind::Trigger;
    let mut name = vec![object.schema.clone(), object.name.clone()];
    if qualifies && trigger {
        name.remove(0);
    }
    let table = [object.schema.clone(), object.table.clone()];
    if written.kind != object.kind
        || !same_path(&written.name, &name, routine && !qualifies, qualifies)
        || written.parameters != known.parameters
        || (trigger && !same_path(&written.table, &table, false, qualifies))
    {
        let expected = if !trigger {
            known.label
        } else {
            format!("{} ON {}", known.label, object.table)
        };
        return Err(SourceProblem::Signature { expected });
    }
    // El guard lee el nombre como lo cita el motor sin modos.
    let plain = format!(
        "{}{}{}",
        &draft[..written.name_span.0],
        dialect.quote_identifier(&object.name),
        &draft[written.name_span.1..]
    );
    if crate::execution_guard::classify_destructive_sql(&plain, dialect).is_err() {
        return Err(SourceProblem::Incomplete);
    }
    if original.declares_data_use && !written.data_use {
        return Err(SourceProblem::DataUseUndeclared);
    }

    // Con otro momento u otro evento, sus vecinos ya no son esos.
    let order = if written.event == known.event {
        original.order.as_str()
    } else {
        ""
    };
    let with_order = |sql: &str, header: &Header, order: &str| {
        format!(
            "{} {order}{}",
            &sql[..header.row_end],
            &sql[header.order_end..]
        )
    };
    // El orden que escribio el usuario vale mas que el que tenia.
    let kept = |sql: &str, header: &Header, order: &str| {
        if order.is_empty() || header.row_end == 0 || header.order_end != header.row_end {
            sql.to_string()
        } else {
            with_order(sql, header, order)
        }
    };
    let ordered = kept(draft, &written, order);
    let mut inserted = (0, 0);
    let replaces = rules.replaces || object.kind == ObjectKind::View;
    let create = if replaces && !original.recreated && !written.replaces {
        let chars = draft[..written.create_end].chars().count();
        inserted = (leading + chars, " OR REPLACE".len());
        format!(
            "{} OR REPLACE{}",
            &ordered[..written.create_end],
            &ordered[written.create_end..]
        )
    } else {
        ordered
    };

    let mut statements = original.before.clone();
    if original.recreated {
        statements.push(if qualifies && trigger {
            format!(
                "DROP TRIGGER {} ON {}",
                dialect.quote_identifier(&object.name),
                qualified(dialect, &object.schema, &object.table)
            )
        } else {
            format!(
                "DROP {} {}",
                object.kind.keyword(),
                qualified(dialect, &object.schema, &object.name)
            )
        });
    }
    let mut create_at = statements.len();
    statements.push(create);
    // Reemplazada, una vista no pierde nada de lo suyo.
    if original.recreated || !object.kind.is_view() {
        statements.extend(original.after.iter().cloned());
    }

    if dialect.definition().tables.transactional_ddl {
        if statements.len() > 1 {
            statements.insert(0, "BEGIN".into());
            statements.push("COMMIT".into());
            create_at += 1;
        }
        return Ok(SourcePlan {
            statements,
            create_at,
            rehearsal: None,
            undo: Vec::new(),
            inserted,
        });
    }
    let (mut rehearsal, mut undo) = (None, Vec::new());
    if original.recreated {
        undo.extend(original.before.iter().cloned());
        undo.push(kept(source, &known, &original.order));
        undo.extend(original.after.iter().cloned());
        let mut check = original.before.clone();
        let expected = if routine {
            check.push(draft.to_string());
            ROUTINE_EXISTS
        } else if written.row_end == 0 {
            return Err(SourceProblem::Incomplete);
        } else {
            // Con su nombre, el servidor se niega antes de mirar los permisos.
            let (start, end) = written.name_span;
            let after = with_order(draft, &written, "FOLLOWS `rowly_none`");
            check.push(format!("{}`rowly_check`{}", &after[..start], &after[end..]));
            NO_REFERENCED_TRIGGER
        };
        rehearsal = Some(Rehearsal {
            statements: check,
            expected,
        });
    }
    Ok(SourcePlan {
        statements,
        create_at,
        rehearsal,
        undo,
        inserted,
    })
}

/// El lugar de un error en lo que escribio el usuario (caracteres desde 1),
/// a partir del que dio el servidor sobre el `CREATE`.
pub fn position_in_draft(inserted: (usize, usize), draft: &str, position: u64) -> u64 {
    let leading = draft.chars().take_while(|c| c.is_whitespace()).count() as u64;
    let (from, length) = (inserted.0 as u64, inserted.1 as u64);
    let position = position + leading;
    if length > 0 && position > from + length {
        position - length
    } else {
        position
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn object(kind: ObjectKind, name: &str, table: &str) -> ObjectRef {
        ObjectRef {
            kind,
            schema: "tienda".into(),
            name: name.into(),
            arguments: String::new(),
            table: table.into(),
        }
    }

    fn row(cells: &[&str]) -> Vec<Option<String>> {
        cells.iter().map(|cell| Some(cell.to_string())).collect()
    }

    const TOTAL: &str = "CREATE DEFINER=`app`@`%` FUNCTION `total`(p_id int, p_tasa decimal(4,2)) RETURNS int\n    READS SQL DATA\nBEGIN\n  RETURN 1;\nEND";

    fn function(dialect: Dialect, session: &[&str], grants: Option<Rows>) -> ObjectSource {
        let results = [
            Some(vec![row(&[
                "total",
                "STRICT",
                TOTAL,
                "utf8mb4",
                "utf8mb4_bin",
                "x",
            ])]),
            Some(vec![row(session)]),
            grants,
        ];
        read_source(
            dialect,
            &object(ObjectKind::Function, "total", ""),
            &results,
            true,
        )
        .unwrap()
    }

    const SAME: [&str; 6] = ["STRICT", "utf8mb4_bin", "tienda", "1", "1", "8.4.11"];

    fn trigger(dialect: Dialect, siblings: &[&str], name: &str) -> ObjectSource {
        let source = format!(
            "CREATE DEFINER=`a`@`%` TRIGGER `{name}` BEFORE INSERT ON `t` FOR EACH ROW SET NEW.v=1"
        );
        let results = [
            Some(vec![row(&[name, "STRICT", &source, "", "utf8mb4_bin", ""])]),
            Some(vec![row(&SAME)]),
            Some(
                siblings
                    .iter()
                    .map(|s| row(&[s, "t", "BEFORE", "INSERT"]))
                    .collect(),
            ),
        ];
        read_source(
            dialect,
            &object(ObjectKind::Trigger, name, "t"),
            &results,
            true,
        )
        .unwrap()
    }

    #[test]
    fn without_replace_it_is_rehearsed_dropped_created_and_its_grants_come_back() {
        let grants = vec![
            row(&["rep", "%", "Execute,Alter Routine,Grant"]),
            row(&["ana", "%", "Execute"]),
        ];
        let original = function(Dialect::MySql, &SAME, Some(grants));
        let draft = TOTAL.replace("RETURN 1", "RETURN 2") + ";\n";
        let plan = source_plan(Dialect::MySql, &original, &draft).unwrap();
        assert_eq!(
            plan.statements,
            [
                "DROP FUNCTION `tienda`.`total`",
                draft.trim_end().trim_end_matches(';'),
                "GRANT EXECUTE, ALTER ROUTINE ON FUNCTION `tienda`.`total` TO 'rep'@'%' WITH GRANT OPTION",
                "GRANT EXECUTE ON FUNCTION `tienda`.`total` TO 'ana'@'%'",
            ]
        );
        assert_eq!(plan.create_at, 1);
        assert_eq!(plan.undo[0], TOTAL);
        assert_eq!(plan.undo.len(), 3);
        let rehearsal = plan.rehearsal.unwrap();
        assert_eq!(rehearsal.expected, "1304");
        assert!(!rehearsal.statements.iter().any(|sql| sql.contains("DROP")));
    }

    #[test]
    fn the_session_it_was_created_with_is_kept_and_its_schema_chosen() {
        let original = function(
            Dialect::MySql,
            &["ANSI", "otra", "", "0", "1", "8.0.11"],
            None,
        );
        assert!(original.grants_unknown && original.recreated);
        let plan = source_plan(Dialect::MySql, &original, TOTAL).unwrap();
        assert_eq!(
            plan.statements[..4],
            [
                "SET SESSION sql_mode = 'STRICT'",
                "SET SESSION collation_connection = 'utf8mb4_bin'",
                "USE `tienda`",
                "DROP FUNCTION `tienda`.`total`",
            ]
        );
        assert_eq!(plan.create_at, 4);
        assert_eq!(plan.undo[..3], plan.statements[..3]);
    }

    #[test]
    fn mariadb_replaces_in_one_statement() {
        let original = function(Dialect::MariaDb, &SAME, None);
        assert!(!original.recreated && !original.grants_unknown);
        let plan = source_plan(Dialect::MariaDb, &original, TOTAL).unwrap();
        assert_eq!(
            plan.statements,
            [TOTAL.replacen("CREATE", "CREATE OR REPLACE", 1)]
        );
        assert!(plan.rehearsal.is_none() && plan.undo.is_empty());
    }

    #[test]
    fn another_name_or_other_parameters_are_refused() {
        let original = function(Dialect::MySql, &SAME, None);
        let plan = |draft: &str| source_plan(Dialect::MySql, &original, draft);
        for draft in [
            TOTAL.replace("`total`", "`otra`"),
            TOTAL.replace("`total`", "`almacen`.`total`"),
            TOTAL.replace("p_id int", "p_id bigint"),
            TOTAL.replace("p_id int, ", ""),
        ] {
            assert_eq!(
                plan(&draft),
                Err(SourceProblem::Signature {
                    expected: "`total`(p_id int, p_tasa decimal(4,2))".into()
                }),
                "{draft}"
            );
        }
        for draft in [
            TOTAL.replace("`total`(p_id int, ", "tienda.TOTAL( P_ID  INT,\n "),
            TOTAL.replace("RETURNS int", "RETURNS bigint"),
            TOTAL.replace('`', "\""),
        ] {
            assert!(plan(&draft).is_ok(), "{draft}");
        }
        for draft in [
            "",
            "SELECT 1",
            &format!("{TOTAL}; DROP TABLE t"),
            &TOTAL.replace("END", ""),
            &TOTAL.replace("`total`", "IF NOT EXISTS `total`"),
        ] {
            assert_eq!(plan(draft), Err(SourceProblem::Incomplete), "{draft}");
        }
    }

    #[test]
    fn a_function_the_server_would_refuse_after_the_drop_is_refused_before() {
        let original = function(
            Dialect::MySql,
            &["STRICT", "utf8mb4_bin", "tienda", "1", "0", "8.4"],
            None,
        );
        let undeclared = TOTAL.replace("READS SQL DATA", "NOT DETERMINISTIC");
        assert_eq!(
            source_plan(Dialect::MySql, &original, &undeclared),
            Err(SourceProblem::DataUseUndeclared)
        );
        assert!(source_plan(Dialect::MySql, &original, TOTAL).is_ok());
    }

    #[test]
    fn a_trigger_keeps_its_place_and_is_rehearsed_under_another_name() {
        let siblings = ["t1", "t2", "t3"];
        for (name, clause) in [
            ("t1", " PRECEDES `t2`"),
            ("t2", " FOLLOWS `t1`"),
            ("t3", ""),
        ] {
            let original = trigger(Dialect::MySql, &siblings, name);
            let draft = original.source.clone().unwrap();
            let plan = source_plan(Dialect::MySql, &original, &draft).unwrap();
            let expected = draft.replace("EACH ROW", &format!("EACH ROW{clause}"));
            assert_eq!(
                plan.statements,
                [format!("DROP TRIGGER `tienda`.`{name}`"), expected.clone()]
            );
            assert_eq!(plan.undo, [expected]);
            let rehearsal = plan.rehearsal.unwrap();
            assert_eq!(rehearsal.expected, "3011");
            assert_eq!(
                rehearsal.statements,
                [
                    "CREATE DEFINER=`a`@`%` TRIGGER `rowly_check` BEFORE INSERT ON `t` FOR EACH ROW FOLLOWS `rowly_none` SET NEW.v=1"
                ]
            );
            // Con otro evento, sus vecinos ya no son esos.
            let moved = source_plan(
                Dialect::MySql,
                &original,
                &draft.replace("INSERT", "UPDATE"),
            )
            .unwrap();
            assert!(
                !moved.statements[1].contains("FOLLOWS")
                    && !moved.statements[1].contains("PRECEDES")
            );
            // El orden que escribe el usuario vale mas.
            let own = source_plan(
                Dialect::MySql,
                &original,
                &draft.replace("EACH ROW", "EACH ROW FOLLOWS t9"),
            )
            .unwrap();
            assert!(own.statements[1].contains("EACH ROW FOLLOWS t9 SET"));
            assert!(
                own.rehearsal.unwrap().statements[0].contains("EACH ROW FOLLOWS `rowly_none` SET")
            );
        }
        let original = trigger(Dialect::MySql, &siblings, "t1");
        let other = original.source.clone().unwrap().replace("ON `t`", "ON `u`");
        assert!(matches!(
            source_plan(Dialect::MySql, &original, &other),
            Err(SourceProblem::Signature { .. })
        ));
    }

    fn pg_function() -> ObjectSource {
        let source = "CREATE OR REPLACE FUNCTION tienda.total(p_id integer DEFAULT 5)\n RETURNS integer\n LANGUAGE sql\nAS $function$ select 1; $function$\n";
        read_source(
            Dialect::Postgres,
            &object(ObjectKind::Function, "total", ""),
            &[Some(vec![row(&[source, "p_id integer DEFAULT 5"])])],
            false,
        )
        .unwrap()
    }

    #[test]
    fn postgres_replaces_a_function_only_in_its_schema() {
        let original = pg_function();
        assert_eq!(original.object.arguments, "p_id integer DEFAULT 5");
        let source = original.source.clone().unwrap();
        let plan = |draft: &str| source_plan(Dialect::Postgres, &original, draft);
        assert_eq!(
            plan(&source).unwrap().statements,
            std::slice::from_ref(&source)
        );
        assert!(plan(&source.replace("DEFAULT 5", "DEFAULT 6")).is_ok());
        assert!(plan(&source.replace("tienda.total", "Tienda.TOTAL")).is_ok());
        for draft in [
            source.replace("tienda.", ""),
            source.replace("p_id integer", "p_id text"),
        ] {
            assert!(
                matches!(plan(&draft), Err(SourceProblem::Signature { .. })),
                "{draft}"
            );
        }
        // Sin OR REPLACE se agrega, y el error del servidor se ubica igual.
        let draft = format!("\n{}", source.replace(" OR REPLACE", ""));
        let without = plan(&draft).unwrap();
        assert_eq!(without.statements, std::slice::from_ref(&source));
        let at = |text: &str| text.find("select").unwrap() as u64 + 1;
        assert_eq!(
            position_in_draft(without.inserted, &draft, at(&source)),
            at(&draft)
        );
        assert_eq!(position_in_draft(without.inserted, &draft, 1), 2);
    }

    fn pg_trigger(enabled: &str, constraint: &str, version: &str) -> ObjectSource {
        let source =
            "CREATE TRIGGER aud AFTER UPDATE ON tienda.t FOR EACH ROW EXECUTE FUNCTION f()";
        let cells = [
            source, enabled, "nota", "tienda", "f", "", constraint, version,
        ];
        read_source(
            Dialect::Postgres,
            &object(ObjectKind::Trigger, "aud", "t"),
            &[Some(vec![row(&cells)])],
            false,
        )
        .unwrap()
    }

    #[test]
    fn a_postgres_trigger_stays_disabled_and_keeps_its_comment() {
        let source =
            "CREATE TRIGGER aud AFTER UPDATE ON tienda.t\nFOR EACH ROW EXECUTE FUNCTION f()";
        let replaced = source.replace("CREATE", "CREATE OR REPLACE");
        let original = pg_trigger("O", "", "180000");
        assert_eq!(original.source.as_deref(), Some(source));
        assert_eq!(original.function.as_ref().unwrap().name, "f");
        let plan = source_plan(Dialect::Postgres, &original, source).unwrap();
        assert_eq!(plan.statements, std::slice::from_ref(&replaced));

        let plan = source_plan(Dialect::Postgres, &pg_trigger("D", "", "180000"), source).unwrap();
        assert_eq!(
            plan.statements,
            [
                "BEGIN",
                &replaced,
                "ALTER TABLE \"tienda\".\"t\" DISABLE TRIGGER \"aud\"",
                "COMMIT"
            ]
        );
        for original in [
            pg_trigger("O", "1", "180000"),
            pg_trigger("O", "", "130000"),
        ] {
            let plan = source_plan(Dialect::Postgres, &original, source).unwrap();
            assert_eq!(
                plan.statements,
                [
                    "BEGIN",
                    "DROP TRIGGER \"aud\" ON \"tienda\".\"t\"",
                    source,
                    "COMMENT ON TRIGGER \"aud\" ON \"tienda\".\"t\" IS 'nota'",
                    "COMMIT"
                ]
            );
            assert_eq!(plan.create_at, 2);
        }
    }

    #[test]
    fn a_routine_the_user_cannot_see_names_the_missing_privilege() {
        for (dialect, version, privilege) in [
            (Dialect::MySql, "8.4.11", "SHOW_ROUTINE"),
            (Dialect::MySql, "5.7.44-log", "SELECT ON mysql.proc"),
            (Dialect::MariaDb, "11.8.9-MariaDB", "SHOW CREATE ROUTINE"),
            (Dialect::MariaDb, "10.6.1-MariaDB", "SELECT ON mysql.proc"),
        ] {
            let mut shown = row(&["total", "", "", "", "", ""]);
            shown[2] = None;
            let session = row(&["", "", "", "", "", version]);
            let found = read_source(
                dialect,
                &object(ObjectKind::Function, "total", ""),
                &[Some(vec![shown]), Some(vec![session]), None],
                true,
            )
            .unwrap();
            assert_eq!(found.source, None);
            assert_eq!(
                found.missing_privilege.as_deref(),
                Some(privilege),
                "{version}"
            );
        }
    }

    const SHOWN: &str = "CREATE ALGORITHM=UNDEFINED DEFINER=`app`@`%` SQL SECURITY DEFINER VIEW `activos` AS select `c`.`id` AS `id` from `c`";

    fn mysql_view(collation: &str) -> ObjectSource {
        let results = [
            Some(vec![row(&["activos", SHOWN, "utf8mb4", collation])]),
            Some(vec![row(&["", "utf8mb4_0900_ai_ci", "otra"])]),
            Some(vec![row(&["tienda", "resumen"]), row(&["ventas", "top"])]),
        ];
        let object = object(ObjectKind::View, "activos", "");
        read_source(Dialect::MySql, &object, &results, true).unwrap()
    }

    fn pg_view(kind: ObjectKind, source: &str) -> ObjectSource {
        let results = [
            Some(vec![row(&[source])]),
            Some(vec![row(&["GRANT SELECT ON tienda.activos TO lee"])]),
        ];
        read_source(
            Dialect::Postgres,
            &object(kind, "activos", ""),
            &results,
            false,
        )
        .unwrap()
    }

    #[test]
    fn a_view_is_replaced_in_place_and_names_the_views_that_use_it() {
        let original = mysql_view("utf8mb4_bin");
        assert_eq!(original.dependents, ["resumen", "ventas.top"]);
        let plan = source_plan(Dialect::MySql, &original, SHOWN).unwrap();
        assert_eq!(
            plan.statements,
            [
                "USE `tienda`".to_string(),
                "SET SESSION collation_connection = 'utf8mb4_bin'".to_string(),
                SHOWN.replacen("CREATE", "CREATE OR REPLACE", 1),
            ]
        );
        assert!(plan.rehearsal.is_none() && plan.undo.is_empty());
        // latin1 perderia lo que no cabe en el.
        let plan = source_plan(Dialect::MySql, &mysql_view("latin1_swedish_ci"), SHOWN).unwrap();
        assert_eq!(plan.statements.len(), 2);
        // En MySQL no hay transaccion que lo devuelva: no se recrea.
        assert!(!original.recreating(Dialect::MySql).recreated);
    }

    #[test]
    fn a_view_is_recreated_in_a_transaction_only_when_asked() {
        let source = "CREATE OR REPLACE VIEW tienda.activos AS\nSELECT id, nombre FROM c";
        let original = pg_view(ObjectKind::View, source);
        assert!(needs_recreating(&original, Some("42P16")));
        let draft = source.replace(", nombre", "");
        let plan = source_plan(Dialect::Postgres, &original, &draft).unwrap();
        assert_eq!(plan.statements, std::slice::from_ref(&draft));

        let recreated = original.recreating(Dialect::Postgres);
        assert!(!needs_recreating(&recreated, Some("42P16")));
        let plan = source_plan(Dialect::Postgres, &recreated, &draft).unwrap();
        assert_eq!(
            plan.statements,
            [
                "BEGIN",
                "DROP VIEW \"tienda\".\"activos\"",
                &draft,
                "GRANT SELECT ON tienda.activos TO lee",
                "COMMIT"
            ]
        );
        assert_eq!(plan.create_at, 2);
    }

    #[test]
    fn a_materialized_view_is_always_recreated() {
        let source = "CREATE MATERIALIZED VIEW tienda.activos AS\nSELECT 1 AS n";
        let original = pg_view(ObjectKind::MaterializedView, source);
        let plan = source_plan(Dialect::Postgres, &original, source).unwrap();
        assert_eq!(
            plan.statements[1],
            "DROP MATERIALIZED VIEW \"tienda\".\"activos\""
        );
        assert_eq!(plan.statements[2], source);
    }

    #[test]
    fn a_view_keeps_its_name_its_kind_and_a_single_statement() {
        let source = "CREATE OR REPLACE VIEW tienda.activos AS\nSELECT 1 AS n";
        let original = pg_view(ObjectKind::View, source);
        for draft in [
            source.replace("activos", "otros"),
            source.replace("tienda.", ""),
            source.replace("OR REPLACE", "MATERIALIZED"),
        ] {
            assert!(
                matches!(
                    source_plan(Dialect::Postgres, &original, &draft),
                    Err(SourceProblem::Signature { .. })
                ),
                "{draft}"
            );
        }
        let two = format!("{source}; DROP TABLE tienda.c");
        assert!(matches!(
            source_plan(Dialect::Postgres, &original, &two),
            Err(SourceProblem::Incomplete)
        ));
        let two = format!("{SHOWN}; DROP TABLE c");
        assert!(matches!(
            source_plan(Dialect::MySql, &mysql_view("utf8mb4_bin"), &two),
            Err(SourceProblem::Incomplete)
        ));
    }
}
