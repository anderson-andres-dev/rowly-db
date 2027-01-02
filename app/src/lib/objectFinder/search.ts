import type { DatabaseExplorer, NamedObject, ObjectRef } from "$lib/types";

// Buscar un objeto por su nombre: lo que se ofrece y en que orden. Puro; lo
// pinta components/ObjectFinder.svelte.

export interface FoundObject {
  profileId: string;
  kind: NamedObject["kind"] | "column";
  schema: string;
  name: string;
  arguments: string;
  // De una columna: la tabla o vista que la tiene.
  owner: FoundObject | null;
}

export interface Match {
  object: FoundObject;
  // Las letras del nombre que coinciden.
  hits: number[];
}

export const isRoutine = (object: FoundObject) => object.kind === "procedure" || object.kind === "function";

// Lo que se abre por el: una columna, por su tabla.
export const holderOf = (object: FoundObject): FoundObject => object.owner ?? object;

// El codigo que se abre en una pestaña; el de una tabla es su definicion.
export function sourceOf(object: FoundObject): ObjectRef | null {
  const { kind, schema, name } = object;
  return kind === "table" || kind === "column" ? null : { kind, schema, name, arguments: object.arguments, table: "" };
}

// Una tabla y una vista no pueden llamarse igual, pero una rutina si.
export const objectKey = (object: Pick<FoundObject, "kind" | "schema" | "name" | "arguments">): string =>
  JSON.stringify([object.kind === "procedure" || object.kind === "function" ? object.kind : "relation", object.schema, object.name, object.arguments]);

function expand(profileId: string, { columns, ...named }: NamedObject): FoundObject[] {
  const object: FoundObject = { profileId, ...named, owner: null };
  return [object, ...columns.map((name): FoundObject => ({ profileId, kind: "column", schema: named.schema, name, arguments: "", owner: object }))];
}

// El catalogo no cambia: se recorre una vez, no con cada letra.
const shown = new WeakMap<DatabaseExplorer, FoundObject[]>();
export function shownObjects(profileId: string, explorer: DatabaseExplorer): FoundObject[] {
  let found = shown.get(explorer);
  if (!found) {
    found = explorer.schemas.flatMap((objects) => [
      ...objects.tables.flatMap((table) => expand(profileId, { schema: table.schema, name: table.name, kind: table.kind, arguments: "", columns: table.columns.map((column) => column.name) })),
      ...objects.routines.flatMap((routine) => expand(profileId, { schema: objects.schema, name: routine.name, kind: routine.kind, arguments: routine.arguments, columns: [] })),
    ]);
    shown.set(explorer, found);
  }
  return found;
}

// Lo de los schemas que el explorador no muestra.
export function hiddenObjects(profileId: string, explorer: DatabaseExplorer, names: NamedObject[]): FoundObject[] {
  const visible = new Set(explorer.schemas.map(({ schema }) => schema));
  return names.filter(({ schema }) => !visible.has(schema)).flatMap((named) => expand(profileId, named));
}

const isWordStart = (name: string, at: number) =>
  at === 0 || !/[\p{L}\p{N}]/u.test(name[at - 1]) || (/\p{Lu}/u.test(name[at]) && !/\p{Lu}/u.test(name[at - 1]));

// Trozos en orden: cada letra sigue a la anterior o empieza una palabra.
function pieces(name: string, lower: string, query: string, from = 0, at = 0): number[] | null {
  if (at === query.length) return [];
  for (let index = from; index < lower.length; index++) {
    if (lower[index] !== query[at] || !((at > 0 && index === from) || isWordStart(name, index))) continue;
    const rest = pieces(name, lower, query, index + 1, at + 1);
    if (rest) return [index, ...rest];
  }
  return null;
}

// 0 igual, 1 empieza, 2 empieza una palabra, 3 contiene, 4 trozos.
function rank(name: string, query: string): { rank: number; hits: number[] } | null {
  const lower = name.toLowerCase();
  // Hay letras que cambian de largo al pasarlas a minuscula.
  if (lower.length !== name.length) return lower.includes(query) ? { rank: 3, hits: [] } : null;
  let at = lower.indexOf(query);
  if (at < 0) {
    const hits = query.length > 1 && query.length <= 32 ? pieces(name, lower, query) : null;
    return hits && { rank: 4, hits };
  }
  for (let next = at; next >= 0; next = lower.indexOf(query, next + 1)) {
    if (!isWordStart(name, next)) continue;
    at = next;
    break;
  }
  const hits = Array.from(query, (_, offset) => at + offset);
  return { rank: lower === query ? 0 : at === 0 ? 1 : isWordStart(name, at) ? 2 : 3, hits };
}

// Lo que se pinta: mas abajo nadie busca, escribe otra letra.
export const MAX_FOUND = 100;
// Un objeto va antes que una columna parecida, pero «correo» exacta gana a una
// tabla que solo lo contiene.
const COLUMN_RANK = 2.5;

export function findObjects(objects: readonly FoundObject[], text: string): Match[] {
  const query = text.trim().toLowerCase();
  if (!query) return [];
  // «ventas.» los de ese schema, «clientes.cor» las columnas de esa tabla.
  const dot = query.lastIndexOf(".");
  const scope = query.slice(0, Math.max(0, dot)).split(".");
  const inside = scope.pop() ?? "";
  const schema = scope.pop();
  const name = query.slice(dot + 1);
  const groups = new Map<number, Match[]>();
  for (const object of objects) {
    // Con una sola letra, las columnas serian casi todas.
    if (object.owner && dot < 0 && name.length < 2) continue;
    if (dot >= 0) {
      const holder = object.owner?.name ?? object.schema;
      if (!holder.toLowerCase().startsWith(inside)) continue;
      if (schema !== undefined && !(object.owner && object.schema.toLowerCase().startsWith(schema))) continue;
    }
    const found = name ? rank(object.name, name) : { rank: 0, hits: [] };
    if (!found) continue;
    const order = found.rank + (object.owner ? COLUMN_RANK : 0);
    const group = groups.get(order);
    if (group) group.push({ object, hits: found.hits });
    else groups.set(order, [{ object, hits: found.hits }]);
  }
  const first: Match[] = [];
  for (const order of [...groups.keys()].sort((a, b) => a - b)) {
    // Sin nombre que comparar, las columnas van como estan en su tabla.
    const group = groups.get(order)!;
    if (name) group.sort((a, b) => a.object.name.length - b.object.name.length || (a.object.name < b.object.name ? -1 : a.object.name > b.object.name ? 1 : 0));
    first.push(...group.slice(0, MAX_FOUND - first.length));
    if (first.length >= MAX_FOUND) break;
  }
  return first;
}

// El nombre en tramos, para resaltar lo que coincide.
export function pieceText(name: string, hits: readonly number[]): { text: string; hit: boolean }[] {
  const on = new Set(hits);
  const out: { text: string; hit: boolean }[] = [];
  for (let at = 0; at < name.length; at++) {
    const last = out.at(-1);
    if (last && last.hit === on.has(at)) last.text += name[at];
    else out.push({ text: name[at], hit: on.has(at) });
  }
  return out;
}
