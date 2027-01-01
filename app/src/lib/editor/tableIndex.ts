// Las tablas del catalogo y como se llega a una desde lo escrito.

import type { SqlCompletion } from "$lib/editor/completionDisplay";
import { tableKey } from "$lib/editor/joinConditions";
import type { StatementRelation } from "$lib/editor/relations";
import type { SqlProfile } from "$lib/engines";
import type { RelationKind } from "$lib/types";

export interface TableEntry {
  schema: string;
  name: string;
  kind: RelationKind;
  columns: SqlCompletion[];
}

// Las tablas del catalogo por schema y nombre exactos (en Postgres `users` y
// `"Users"` son dos tablas) y, para buscar lo escrito, por nombre en
// minusculas (todas las que se llaman igual sin mirar mayusculas).
export interface TableIndex {
  byKey: Map<string, TableEntry>;
  byName: Map<string, TableEntry[]>;
  defaultSchema?: string;
  // Las que define el WITH de la sentencia, por nombre en minusculas: tapan a
  // las de la base que se llaman igual.
  ctes?: ReadonlyMap<string, TableEntry>;
}

export const EMPTY_TABLE_INDEX: TableIndex = { byKey: new Map(), byName: new Map() };

// De varias con el nombre pedido: la del schema por defecto o la unica.
export function preferDefault(index: TableIndex, candidates: TableEntry[]): TableEntry | undefined {
  return candidates.find((entry) => entry.schema === index.defaultSchema) ?? (candidates.length === 1 ? candidates[0] : undefined);
}

// Una tabla por su nombre del catalogo (el de una FK, exacto).
export function catalogTable(index: TableIndex, name: string, schema?: string): TableEntry | undefined {
  if (schema) return index.byKey.get(tableKey(schema, name));
  return preferDefault(index, (index.byName.get(name.toLowerCase()) ?? []).filter((entry) => entry.name === name));
}

// La tabla que nombra lo escrito en la sentencia, como la resuelve el motor
// (`matches`: nameMatches del perfil): con schema, en ese; sin el, la del
// schema por defecto o la unica.
export function resolveTable(
  index: TableIndex,
  relation: Pick<StatementRelation, "table" | "quoted" | "schema" | "schemaQuoted">,
  matches: SqlProfile["nameMatches"],
): TableEntry | undefined {
  const cte = relation.schema === undefined ? index.ctes?.get(relation.table.toLowerCase()) : undefined;
  if (cte) return cte;
  const candidates = (index.byName.get(relation.table.toLowerCase()) ?? []).filter(
    (entry) =>
      matches(relation.table, relation.quoted, entry.name) &&
      (relation.schema === undefined || matches(relation.schema, !!relation.schemaQuoted, entry.schema)),
  );
  return preferDefault(index, candidates);
}
