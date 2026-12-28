import type { ExplorerForeignKey, ExplorerTable, SchemaObjects } from "$lib/types";

// Una clave foranea vista desde una tabla: sus columnas y la otra tabla, con
// las columnas de alla solo si se llaman distinto.
export interface TableReference {
  columns: string;
  table: string;
  otherColumns: string | null;
}

// Con que tablas se relaciona una: a cuales apunta (`to`) y cuales la usan
// (`from`).
export interface TableReferences {
  to: TableReference[];
  from: TableReference[];
}

export function tableReferences(table: ExplorerTable, schemas: SchemaObjects[]): TableReferences {
  const named = (schema: string, name: string) => (schema === table.schema ? name : `${schema}.${name}`);
  const from = schemas.flatMap(({ tables }) =>
    tables.flatMap((other) =>
      grouped(other.foreignKeys)
        .filter((keys) => keys[0].referencedTable === table.name && keys[0].referencedSchema === table.schema)
        .map((keys) => reference(keys.map((key) => key.referencedColumn), named(other.schema, other.name), keys.map((key) => key.column))),
    ),
  );
  const to = grouped(table.foreignKeys).map((keys) =>
    reference(keys.map((key) => key.column), named(keys[0].referencedSchema, keys[0].referencedTable), keys.map((key) => key.referencedColumn)),
  );
  return { to, from };
}

function reference(columns: string[], table: string, others: string[]): TableReference {
  const own = columns.join(", ");
  const other = others.join(", ");
  return { columns: own, table, otherColumns: other === own ? null : other };
}

// Una clave de varias columnas llega como una fila por columna.
function grouped(keys: ExplorerForeignKey[]): ExplorerForeignKey[][] {
  const byName = new Map<string, ExplorerForeignKey[]>();
  for (const key of keys) byName.set(key.name, [...(byName.get(key.name) ?? []), key]);
  return [...byName.values()];
}
