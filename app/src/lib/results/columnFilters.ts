import type { QueryColumn, QueryRow, ResultPage } from "$lib/types";

// Filtro por columna (el menu del encabezado). Por cada columna se guarda
// que valores pasan: todos menos unos desmarcados, o solo unos elegidos. Con
// solo los desmarcados no alcanzaria: de una columna con miles de valores no
// se conocen todos, y «solo este» dejaria pasar los que no se vieron.
//
// Si la consulta se puede paginar, se filtra en la base
// (pagination::filter_sql): la paginacion y el total son los de las filas
// filtradas y los valores del embudo salen de todo el resultado. Si no (un
// SHOW, nombres de columna repetidos, un error), sobre las filas cargadas:
// una pasada lineal por la pagina, con los conteos al abrir el embudo.

// NULL y el texto vacio son valores distintos de cualquier texto.
export const NULL_KEY = "\u0000null";

export interface ColumnFilter {
  // true: pasan solo estas claves; false: pasan todas menos estas.
  only: boolean;
  keys: ReadonlySet<string>;
}

export type ColumnFilters = ReadonlyMap<number, ColumnFilter>;

export const NO_FILTER: ColumnFilter = { only: false, keys: new Set() };

export const onlyThese = (keys: Iterable<string>): ColumnFilter => ({ only: true, keys: new Set(keys) });
export const allBut = (keys: Iterable<string>): ColumnFilter => ({ only: false, keys: new Set(keys) });

export function passes(filter: ColumnFilter, key: string): boolean {
  return filter.keys.has(key) === filter.only;
}

export function isActive(filter: ColumnFilter): boolean {
  return filter.only || filter.keys.size > 0;
}

export function valueKey(value: string | null): string {
  return value === null ? NULL_KEY : value;
}

export interface ValueCount {
  key: string;
  value: string | null;
  // Filas con este valor que pasan los filtros de las OTRAS columnas (y la
  // busqueda con "Filtrar filas"): lo que quedaria al marcarlo.
  count: number;
}

// Filas que ocultan los filtros, sin mirar la columna `except` (para contar
// los valores de esa columna como si su propio filtro no estuviera).
export function rowsHiddenByFilters(rows: readonly QueryRow[], filters: ColumnFilters, except = -1): Set<number> {
  const active = [...filters].filter(([column, filter]) => column !== except && isActive(filter));
  const hidden = new Set<number>();
  if (active.length === 0) return hidden;
  for (let row = 0; row < rows.length; row++) {
    for (const [column, filter] of active) {
      if (!passes(filter, valueKey(rows[row][column] ?? null))) {
        hidden.add(row);
        break;
      }
    }
  }
  return hidden;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// Todos los valores distintos de la columna (NULL y vacio primero, el resto
// en orden natural: 2 antes que 10), cada uno con cuantas filas quedan.
// `alsoHidden`: filas que ya oculta otra cosa (la busqueda).
export function columnValueCounts(
  rows: readonly QueryRow[],
  column: number,
  filters: ColumnFilters,
  alsoHidden: ReadonlySet<number> | null = null,
): ValueCount[] {
  const hiddenByOthers = rowsHiddenByFilters(rows, filters, column);
  const counts = new Map<string, ValueCount>();
  for (let row = 0; row < rows.length; row++) {
    const value = rows[row][column] ?? null;
    const key = valueKey(value);
    let entry = counts.get(key);
    if (!entry) {
      entry = { key, value, count: 0 };
      counts.set(key, entry);
    }
    if (!hiddenByOthers.has(row) && !alsoHidden?.has(row)) entry.count += 1;
  }
  return sortValueCounts([...counts.values()]);
}

function sortValueCounts(values: ValueCount[]): ValueCount[] {
  const rank = (value: string | null) => (value === null ? 0 : value === "" ? 1 : 2);
  return values.sort((a, b) => rank(a.value) - rank(b.value) || collator.compare(a.value ?? "", b.value ?? ""));
}

// Los filtros con el de esa columna reemplazado, o sin ella si ya no filtra.
export function withColumnFilter(filters: ColumnFilters, column: number, filter: ColumnFilter): ColumnFilters {
  const next = new Map(filters);
  if (isActive(filter)) next.set(column, filter);
  else next.delete(column);
  return next;
}

// Marcar o desmarcar un valor. Con todos marcados de nuevo deja de filtrar, si
// `values` son de verdad todos (`complete`).
export function toggleValue(filter: ColumnFilter, key: string, values: readonly ValueCount[], complete: boolean): ColumnFilter {
  const keys = new Set(filter.keys);
  if (!keys.delete(key)) keys.add(key);
  const next = { only: filter.only, keys };
  return complete && next.only && values.every((item) => keys.has(item.key)) ? NO_FILTER : next;
}

// Que dice la casilla de arriba. Sin buscar, si estan todos marcados. Al
// buscar, si lo encontrado es lo unico marcado.
export function headState(
  values: readonly ValueCount[],
  filter: ColumnFilter,
  found: readonly ValueCount[],
  searching: boolean,
): "true" | "false" | "mixed" {
  const marked = (items: readonly ValueCount[]) => items.filter((item) => passes(filter, item.key)).length;
  const checked = marked(found);
  if (checked === 0) return "false";
  if (checked < found.length) return "mixed";
  return (searching ? marked(values) : checked) === checked ? "true" : "mixed";
}

// Lo que queda al pulsarla. Al buscar deja solo lo encontrado y, si ya era
// asi, vuelve a mostrar todo: nunca quita lo que se acaba de buscar.
export function toggleHead(
  values: readonly ValueCount[],
  filter: ColumnFilter,
  found: readonly ValueCount[],
  searching: boolean,
): ColumnFilter {
  const done = headState(values, filter, found, searching) === "true";
  if (searching) return done ? NO_FILTER : onlyThese(found.map((item) => item.key));
  return done ? onlyThese([]) : NO_FILTER;
}

// Enter en el buscador: solo lo encontrado, o de eso lo que se dejo marcado a
// mano (`picked`).
export function confirmSearch(filter: ColumnFilter, found: readonly ValueCount[], picked: boolean): ColumnFilter {
  const chosen = picked ? found.filter((item) => passes(filter, item.key)) : [];
  return onlyThese((chosen.length > 0 ? chosen : found).map((item) => item.key));
}

// La condicion en una linea, como se escribiria en SQL: la dice el tooltip.
export function describeFilter(name: string, filter: ColumnFilter): string {
  const MAX = 4;
  const keys = [...filter.keys];
  const shown = keys.slice(0, MAX).map((key) => (key === NULL_KEY ? "NULL" : `'${key.length > 40 ? `${key.slice(0, 40)}…` : key}'`));
  if (keys.length === 1) {
    const isNull = keys[0] === NULL_KEY;
    return `${name} ${filter.only ? (isNull ? "IS" : "=") : isNull ? "IS NOT" : "<>"} ${shown[0]}`;
  }
  return `${name} ${filter.only ? "IN" : "NOT IN"} (${shown.join(", ")}${keys.length > MAX ? ", …" : ""})`;
}

// Un filtro como lo pide el backend: la columna por su nombre (y su tipo,
// que decide como se compara) y sus valores, null el NULL: los desmarcados o,
// si estan, los unicos que pasan.
export interface ColumnFilterRequest {
  name: string;
  dataType: string;
  excluded: (string | null)[];
  included?: (string | null)[];
}

// Se filtra en la base si la consulta se pagina ahi y cada columna se
// nombra sin ambiguedad (sin distinguir mayusculas: asi las compara MySQL).
export function canFilterOnServer(columns: readonly QueryColumn[], page: ResultPage | null | undefined): boolean {
  if (!page?.pageable) return false;
  const names = new Set(columns.map((column) => column.name.toLowerCase()));
  return names.size === columns.length;
}

export function filterRequests(columns: readonly QueryColumn[], filters: ColumnFilters): ColumnFilterRequest[] {
  const requests: ColumnFilterRequest[] = [];
  for (const [column, filter] of filters) {
    const info = columns[column];
    if (!info || !isActive(filter)) continue;
    const values = [...filter.keys].map((key) => (key === NULL_KEY ? null : key));
    requests.push({
      name: info.name,
      dataType: info.type,
      ...(filter.only ? { excluded: [], included: values } : { excluded: values }),
    });
  }
  return requests;
}

// Lo que devuelve la base para el embudo (backend column_values).
export interface ServerColumnValues {
  values: { value: string | null; remaining: number; rows: number }[];
  truncated: boolean;
}

// Los valores de una columna; `complete` si no hay mas que esos.
export interface ColumnValues {
  values: ValueCount[];
  complete: boolean;
}

// Los valores de la base en el orden del menu. Uno del filtro que no vino
// (fuera de los mas frecuentes) se agrega igual, para poder cambiarlo.
export function serverValueCounts(server: ServerColumnValues, filter: ColumnFilter): ValueCount[] {
  const counts = new Map<string, ValueCount>();
  for (const item of server.values) {
    const key = valueKey(item.value);
    counts.set(key, { key, value: item.value, count: item.remaining });
  }
  for (const key of filter.keys) {
    if (!counts.has(key)) counts.set(key, { key, value: key === NULL_KEY ? null : key, count: 0 });
  }
  return sortValueCounts([...counts.values()]);
}
