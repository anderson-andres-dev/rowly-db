//! De la tabla que hay a la del borrador: los `ALTER` y lo que el servidor
//! rechazaria. Lo que no cambio no se vuelve a escribir ni se revisa.

use super::{
    DraftColumn, DraftForeignKey, DraftIndex, Problem, ProblemKind, ReferenceKey, TableDraft,
    column_definition, constraint_definition, default_value, problems,
};
use crate::Dialect;
use crate::editing::quote_ident;

/// La columna del servidor de la que viene una del borrador.
fn before<'a>(original: &'a TableDraft, column: &DraftColumn) -> Option<&'a DraftColumn> {
    original
        .columns
        .iter()
        .find(|old| !column.origin.is_empty() && old.origin == column.origin)
}

/// Los nombres de columna con los que tenian en el servidor: renombrar una no
/// cambia sus indexes ni sus foreign keys.
fn origins(draft: &TableDraft, names: &[String]) -> Vec<String> {
    names
        .iter()
        .map(|name| {
            draft
                .columns
                .iter()
                .find(|column| column.name == *name)
                .map(|column| {
                    if column.origin.is_empty() {
                        format!("+{name}")
                    } else {
                        column.origin.clone()
                    }
                })
                .unwrap_or_default()
        })
        .collect()
}

fn same_index(original: &TableDraft, draft: &TableDraft, index: &DraftIndex) -> bool {
    original.indexes.iter().any(|old| {
        old.origin == index.origin
            && old.name == index.name
            && old.unique == index.unique
            && (index.locked || old.columns == origins(draft, &index.columns))
    })
}

fn same_foreign_key(original: &TableDraft, draft: &TableDraft, key: &DraftForeignKey) -> bool {
    original.foreign_keys.iter().any(|old| {
        old.origin == key.origin
            && (key.locked
                || (old.name == key.name
                    && old.columns == origins(draft, &key.columns)
                    && old.ref_schema == key.ref_schema
                    && old.ref_table == key.ref_table
                    && old.ref_columns == key.ref_columns
                    && old.on_delete == key.on_delete
                    && old.on_update == key.on_update))
    })
}

fn primary(draft: &TableDraft) -> Vec<String> {
    draft
        .columns
        .iter()
        .filter(|column| column.primary_key)
        .map(|column| column.name.clone())
        .collect()
}

/// Si la `PRIMARY KEY` son otras columnas, sin mirar el orden.
fn primary_changed(original: &TableDraft, draft: &TableDraft) -> bool {
    let mut old = primary(original);
    let mut new = origins(draft, &primary(draft));
    old.sort();
    new.sort();
    old != new
}

/// Lo que rechazaria el servidor al aplicar los cambios.
pub fn alter_problems(
    dialect: Dialect,
    original: &TableDraft,
    draft: &TableDraft,
    keys: &[ReferenceKey],
) -> Vec<Problem> {
    use ProblemKind as Kind;
    let rules = &dialect.definition().tables;
    let unchanged = |at: usize| {
        draft.columns.get(at).is_some_and(|column| {
            column.locked || before(original, column).is_some_and(|old| old == column)
        })
    };
    let keys_unchanged = !primary_changed(original, draft)
        && original.indexes.len() == draft.indexes.len()
        && draft
            .indexes
            .iter()
            .all(|index| same_index(original, draft, index));
    let mut out: Vec<Problem> = problems(dialect, draft, keys)
        .into_iter()
        .filter(|problem| {
            if problem.kind == Kind::Semicolon {
                return false;
            }
            if let Some(at) = problem.at.foreign_key {
                return !same_foreign_key(original, draft, &draft.foreign_keys[at]);
            }
            if let Some(at) = problem.at.index {
                return !same_index(original, draft, &draft.indexes[at]);
            }
            match problem.kind {
                Kind::ColumnRepeated | Kind::ColumnUnnamed => true,
                Kind::AutoNumberNeedsKey => {
                    !(keys_unchanged && problem.at.column.is_some_and(unchanged))
                }
                _ => !problem.at.column.is_some_and(unchanged),
            }
        })
        .collect();

    // El `;` solo importa en lo que se va a escribir.
    let written = TableDraft {
        schema: draft.schema.clone(),
        name: draft.name.clone(),
        columns: draft
            .columns
            .iter()
            .filter(|column| before(original, column) != Some(*column))
            .cloned()
            .collect(),
        foreign_keys: draft
            .foreign_keys
            .iter()
            .filter(|key| !same_foreign_key(original, draft, key))
            .cloned()
            .collect(),
        ..TableDraft::default()
    };
    let table = [draft.collation.as_str(), draft.storage_engine.as_str()];
    let semicolon = problems(dialect, &written, keys)
        .into_iter()
        .find(|problem| problem.kind == Kind::Semicolon)
        .or_else(|| {
            table
                .iter()
                .any(|text| text.contains(';'))
                .then(|| Problem {
                    kind: Kind::Semicolon,
                    params: vec![],
                    at: Default::default(),
                })
        });
    out.extend(semicolon);

    // Una foreign key que se queda necesita un index que empiece por sus
    // columnas; MySQL no deja quitar el ultimo.
    if rules.redefines_columns {
        for (at, key) in draft.foreign_keys.iter().enumerate() {
            if !same_foreign_key(original, draft, key) {
                continue;
            }
            let columns = origins(draft, &key.columns);
            let covered = std::iter::once(origins(draft, &primary(draft)))
                .chain(
                    draft
                        .indexes
                        .iter()
                        .map(|index| origins(draft, &index.columns)),
                )
                .any(|index| index.starts_with(&columns));
            let was_covered = std::iter::once(primary(original))
                .chain(original.indexes.iter().map(|index| index.columns.clone()))
                .any(|index| index.starts_with(&columns));
            if was_covered && !covered {
                out.push(Problem {
                    kind: Kind::ForeignKeyNeedsIndex,
                    params: vec![("name", key.name.clone())],
                    at: super::ProblemAt {
                        foreign_key: Some(at),
                        ..Default::default()
                    },
                });
            }
        }
    }
    out
}

/// Las columnas que se quedan en su sitio al reordenar: la serie mas larga
/// que ya esta en orden.
fn in_order(positions: &[usize]) -> Vec<bool> {
    let mut best: Vec<(usize, Option<usize>)> = Vec::new();
    for (at, position) in positions.iter().enumerate() {
        let previous = (0..at)
            .filter(|other| positions[*other] < *position)
            .max_by_key(|other| best[*other].0);
        best.push((previous.map_or(1, |other| best[other].0 + 1), previous));
    }
    let mut stays = vec![false; positions.len()];
    let mut at = (0..positions.len()).max_by_key(|at| best[*at].0);
    while let Some(current) = at {
        stays[current] = true;
        at = best[current].1;
    }
    stays
}

/// Las sentencias que llevan `original` a `draft`; ninguna si no cambia nada.
pub fn alter_statements(
    dialect: Dialect,
    original: &TableDraft,
    draft: &TableDraft,
    backslash_escapes: bool,
) -> Vec<String> {
    let rules = &dialect.definition().tables;
    if draft.name.trim().is_empty() || draft.columns.iter().any(|c| c.name.trim().is_empty()) {
        return Vec::new();
    }
    let ident = |name: &str| quote_ident(dialect, name);
    let text = |value: &str| dialect.string_literal_with(value, backslash_escapes);
    let list = |names: &[String]| {
        names
            .iter()
            .map(|name| ident(name))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let qualified = |name: &str| {
        if original.schema.is_empty() {
            ident(name)
        } else {
            format!("{}.{}", ident(&original.schema), ident(name))
        }
    };
    let table = qualified(&original.name);
    let alter = |clause: String| format!("ALTER TABLE {table} {clause};");

    // Lo que no cambio conserva el `DEFAULT` del servidor tal cual.
    let columns: Vec<DraftColumn> = draft
        .columns
        .iter()
        .map(|column| {
            let mut column = column.clone();
            if before(original, &column).is_none_or(|old| old.default != column.default) {
                column.default_sql.clear();
            }
            column
        })
        .collect();

    let dropped_keys: Vec<&DraftForeignKey> = original
        .foreign_keys
        .iter()
        .filter(|old| {
            !draft
                .foreign_keys
                .iter()
                .any(|key| key.origin == old.origin && same_foreign_key(original, draft, key))
        })
        .collect();
    let added_keys: Vec<&DraftForeignKey> = draft
        .foreign_keys
        .iter()
        .filter(|key| {
            !same_foreign_key(original, draft, key)
                && !key.ref_table.is_empty()
                && !key.columns.is_empty()
                && !key.ref_columns.is_empty()
        })
        .collect();
    let dropped_indexes: Vec<&DraftIndex> = original
        .indexes
        .iter()
        .filter(|old| {
            !draft
                .indexes
                .iter()
                .any(|index| index.origin == old.origin && same_index(original, draft, index))
        })
        .collect();
    let added_indexes: Vec<&DraftIndex> = draft
        .indexes
        .iter()
        .filter(|index| {
            !same_index(original, draft, index)
                && !index.name.trim().is_empty()
                && !index.columns.is_empty()
        })
        .collect();
    let dropped_columns: Vec<&DraftColumn> = original
        .columns
        .iter()
        .filter(|old| !draft.columns.iter().any(|c| c.origin == old.origin))
        .collect();
    let new_primary = primary_changed(original, draft);
    let drops_primary = new_primary && !original.primary_key_name.is_empty();
    let adds_primary = new_primary && !primary(draft).is_empty();

    let mut statements = Vec::new();
    if rules.redefines_columns {
        // Aparte: quitar y crear una con el mismo nombre no va en un `ALTER`.
        if !dropped_keys.is_empty() {
            let clauses: Vec<String> = dropped_keys
                .iter()
                .map(|key| format!("DROP FOREIGN KEY {}", ident(&key.name)))
                .collect();
            statements.push(alter(clauses.join(",\n  ")));
        }
        let mut clauses = Vec::new();
        for index in &dropped_indexes {
            clauses.push(format!("DROP INDEX {}", ident(&index.name)));
        }
        if drops_primary {
            clauses.push("DROP PRIMARY KEY".into());
        }
        for column in &dropped_columns {
            clauses.push(format!("DROP COLUMN {}", ident(&column.name)));
        }
        let kept: Vec<usize> = columns
            .iter()
            .filter_map(|column| {
                original
                    .columns
                    .iter()
                    .position(|old| !column.origin.is_empty() && old.origin == column.origin)
            })
            .collect();
        let mut stays = in_order(&kept).into_iter();
        for (at, column) in columns.iter().enumerate() {
            let place = match at {
                0 => " FIRST".to_string(),
                _ => format!(" AFTER {}", ident(&columns[at - 1].name)),
            };
            let definition = column_definition(dialect, column, backslash_escapes);
            match before(original, column) {
                None => {
                    // Al final no hace falta decir donde.
                    let last = columns[at + 1..].iter().all(|c| c.origin.is_empty());
                    let place = if last { String::new() } else { place };
                    clauses.push(format!("ADD COLUMN {definition}{place}"));
                }
                Some(old) => {
                    let moved = !stays.next().unwrap_or(true);
                    let mut now = column.clone();
                    // La clave se cambia aparte.
                    now.primary_key = old.primary_key;
                    let mut was = old.clone();
                    if was.default != draft.columns[at].default {
                        was.default_sql.clear();
                    }
                    if now == was && !moved {
                        continue;
                    }
                    let place = if moved { place } else { String::new() };
                    clauses.push(if old.name == column.name {
                        format!("MODIFY COLUMN {definition}{place}")
                    } else {
                        format!("CHANGE COLUMN {} {definition}{place}", ident(&old.name))
                    });
                }
            }
        }
        if adds_primary {
            clauses.push(format!("ADD PRIMARY KEY ({})", list(&primary(draft))));
        }
        for index in &added_indexes {
            let unique = if index.unique { "UNIQUE " } else { "" };
            clauses.push(format!(
                "ADD {unique}INDEX {} ({})",
                ident(&index.name),
                list(&index.columns)
            ));
        }
        for key in &added_keys {
            clauses.push(format!(
                "ADD {}",
                constraint_definition(dialect, &draft.name, key)
            ));
        }
        if draft.comment != original.comment {
            clauses.push(format!("COMMENT = {}", text(&draft.comment)));
        }
        if !draft.storage_engine.is_empty()
            && !draft
                .storage_engine
                .eq_ignore_ascii_case(&original.storage_engine)
        {
            clauses.push(format!("ENGINE = {}", draft.storage_engine));
        }
        if !draft.collation.is_empty() && draft.collation != original.collation {
            clauses.push(format!("COLLATE = {}", draft.collation));
        }
        if !clauses.is_empty() {
            statements.push(format!("ALTER TABLE {table}\n  {};", clauses.join(",\n  ")));
        }
    } else {
        for key in &dropped_keys {
            statements.push(alter(format!("DROP CONSTRAINT {}", ident(&key.name))));
        }
        // Antes de quitar columnas: con ellas se irian solos.
        for index in &dropped_indexes {
            statements.push(if index.constraint {
                alter(format!("DROP CONSTRAINT {}", ident(&index.name)))
            } else {
                format!("DROP INDEX {};", qualified(&index.name))
            });
        }
        if drops_primary {
            statements.push(alter(format!(
                "DROP CONSTRAINT {}",
                ident(&original.primary_key_name)
            )));
        }
        for column in &dropped_columns {
            statements.push(alter(format!("DROP COLUMN {}", ident(&column.name))));
        }
        for column in &columns {
            if let Some(old) = before(original, column)
                && old.name != column.name
            {
                statements.push(alter(format!(
                    "RENAME COLUMN {} TO {}",
                    ident(&old.name),
                    ident(&column.name)
                )));
            }
        }
        for (column, edited) in columns.iter().zip(&draft.columns) {
            let name = ident(&column.name);
            let change = |clause: String| alter(format!("ALTER COLUMN {name} {clause}"));
            let comment = || {
                format!(
                    "COMMENT ON COLUMN {table}.{name} IS {};",
                    if column.comment.is_empty() {
                        "NULL".to_string()
                    } else {
                        text(&column.comment)
                    }
                )
            };
            let Some(old) = before(original, column) else {
                statements.push(alter(format!(
                    "ADD COLUMN {}",
                    column_definition(dialect, column, backslash_escapes)
                )));
                if !column.comment.is_empty() {
                    statements.push(comment());
                }
                continue;
            };
            let retyped = old.data_type != column.data_type || old.collation != column.collation;
            let redefaulted = old.default != edited.default;
            let new_default = default_value(rules, dialect, column, backslash_escapes);
            // El `DEFAULT` anterior puede no convertirse al tipo nuevo.
            let lifted = retyped && !old.default_sql.is_empty();
            if lifted || (redefaulted && new_default.is_none() && !old.default_sql.is_empty()) {
                statements.push(change("DROP DEFAULT".into()));
            }
            if old.auto_number && !column.auto_number {
                statements.push(change("DROP IDENTITY".into()));
            }
            if retyped {
                let data_type = column.data_type.trim();
                let collate = if column.collation.is_empty() {
                    String::new()
                } else {
                    format!(" COLLATE {}", dialect.quote_identifier(&column.collation))
                };
                statements.push(change(format!(
                    "TYPE {data_type}{collate} USING {name}::{data_type}"
                )));
            }
            let required = column.not_null || column.primary_key;
            if required != old.not_null && (required || !new_primary || !old.primary_key) {
                statements.push(change(
                    if required {
                        "SET NOT NULL"
                    } else {
                        "DROP NOT NULL"
                    }
                    .into(),
                ));
            } else if !required && old.not_null {
                statements.push(change("DROP NOT NULL".into()));
            }
            if !old.auto_number && column.auto_number {
                if !redefaulted && !lifted && !old.default_sql.is_empty() {
                    statements.push(change("DROP DEFAULT".into()));
                }
                statements.push(change("ADD GENERATED BY DEFAULT AS IDENTITY".into()));
            } else if redefaulted {
                if let Some(value) = new_default {
                    statements.push(change(format!("SET DEFAULT {value}")));
                }
            } else if lifted {
                statements.push(change(format!("SET DEFAULT {}", old.default_sql)));
            }
            if old.comment != column.comment {
                statements.push(comment());
            }
        }
        if adds_primary {
            statements.push(alter(format!(
                "ADD PRIMARY KEY ({})",
                list(&primary(draft))
            )));
        }
        for index in &added_indexes {
            let unique = if index.unique { "UNIQUE " } else { "" };
            statements.push(format!(
                "CREATE {unique}INDEX {} ON {table} ({});",
                ident(&index.name),
                list(&index.columns)
            ));
        }
        for key in &added_keys {
            statements.push(alter(format!(
                "ADD {}",
                constraint_definition(dialect, &draft.name, key)
            )));
        }
        if draft.comment != original.comment {
            let comment = if draft.comment.is_empty() {
                "NULL".to_string()
            } else {
                text(&draft.comment)
            };
            statements.push(format!("COMMENT ON TABLE {table} IS {comment};"));
        }
    }
    if draft.name != original.name {
        let name = if rules.redefines_columns {
            qualified(&draft.name)
        } else {
            ident(&draft.name)
        };
        statements.push(alter(format!("RENAME TO {name}")));
    }
    statements
}
