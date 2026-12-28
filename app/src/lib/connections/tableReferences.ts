import type { ExplorerForeignKey, ExplorerTable, SchemaObjects } from "$lib/types";

// Con que tablas se relaciona una: a cuales apunta (`to`) y cuales la usan
// (`from`), una linea por clave foranea.
export interface TableReferences {
  to: string[];
  from: string[];
}

export function tableReferences(table: ExplorerTable, schemas: SchemaObjects[]): TableReferences {
  const named = (schema: string, name: string) => (schema === table.schema ? name : `${schema}.${name}`);
  const from = schemas.flatMap(({ tables }) =>
    tables.flatMap((other) =>
      grouped(other.foreignKeys)
        .filter((keys) => keys[0].referencedTable === table.name && keys[0].referencedSchema === table.schema)
        .map((keys) => `${named(other.schema, other.name)}.${list(keys.map((key) => key.column))}`),
    ),
  );
  const to = grouped(table.foreignKeys).map(
    (keys) => `${list(keys.map((key) => key.column))} → ${named(keys[0].referencedSchema, keys[0].referencedTable)}.${list(keys.map((key) => key.referencedColumn))}`,
  );
  return { to, from };
}

const list = (names: string[]) => (names.length === 1 ? names[0] : `(${names.join(", ")})`);

// Una clave de varias columnas llega como una fila por columna.
function grouped(keys: ExplorerForeignKey[]): ExplorerForeignKey[][] {
  const byName = new Map<string, ExplorerForeignKey[]>();
  for (const key of keys) byName.set(key.name, [...(byName.get(key.name) ?? []), key]);
  return [...byName.values()];
}
