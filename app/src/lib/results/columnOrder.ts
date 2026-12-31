// El orden en que se ven las columnas de una grilla, arrastradas por su
// encabezado. Es solo de presentacion: la grilla trabaja por posicion vista y
// lo de afuera, por indice de la columna en el resultado. `order[vista]` es ese
// indice; null, el orden del resultado.
import type { PasteBlock } from "$lib/results/gridClipboard";
import type { PendingEdits, RowRange } from "$lib/results/resultEditing";

// Se recuerda mientras la app este abierta, por nombres: otra pagina, otro
// orden de filas o volver a ejecutar conservan el de las columnas.
const remembered = new Map<string, string[]>();
const keyOf = (names: readonly string[]) => [...names].sort().join("\u0001");

// Con nombres repetidos (un join) cada columna es el nombre y cual de ellos es.
const identities = (names: readonly string[]) => {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const nth = seen.get(name) ?? 0;
    seen.set(name, nth + 1);
    return `${name}\u0002${nth}`;
  });
};

// `order[vista]`: indice de la columna en el resultado.
export function rememberOrder(names: readonly string[], order: readonly number[]) {
  const ids = identities(names);
  remembered.set(keyOf(names), order.map((index) => ids[index]));
}

export function rememberedOrder(names: readonly string[]): number[] | null {
  const wanted = remembered.get(keyOf(names));
  if (!wanted) return null;
  const ids = identities(names);
  const order = wanted.map((id) => ids.indexOf(id));
  return order.every((index, at) => index === at) ? null : order;
}

export function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export const inverse = (order: readonly number[]): number[] => order.reduce<number[]>((at, index, view) => ((at[index] = view), at), []);

// Las columnas de un rango, pasadas por `map`: un rango seguido de un lado
// puede quedar partido en varios del otro.
export function mappedRanges(range: RowRange, map: readonly number[]): RowRange[] {
  const columns = [];
  for (let col = range.minCol; col <= range.maxCol; col++) columns.push(map[col] ?? col);
  columns.sort((a, b) => a - b);
  const ranges: RowRange[] = [];
  for (const col of columns) {
    const last = ranges.at(-1);
    if (last && col === last.maxCol + 1) last.maxCol = col;
    else ranges.push({ ...range, minCol: col, maxCol: col });
  }
  return ranges;
}

export function viewEdits(edits: PendingEdits, order: readonly number[]): PendingEdits {
  const at = inverse(order);
  return {
    deleted: edits.deleted,
    updates: new Map([...edits.updates].map(([row, cols]) => [row, new Map([...cols].map(([col, value]) => [at[col], value]))])),
    inserted: edits.inserted.map((values) => order.map((index) => values[index])),
  };
}

// Un bloque pegado desde `anchor` (posicion vista), puesto en las columnas del
// resultado: las que quedan en medio van vacias y no se tocan.
export function dataPaste(block: PasteBlock, anchor: number, order: readonly number[]): { anchor: number; block: PasteBlock } {
  const width = Math.max(...block.rows.map((row) => row.length));
  const targets = order.slice(anchor, anchor + width);
  if (targets.length === 0) return { anchor, block };
  const first = Math.min(...targets);
  const rows = block.rows.map((row) => {
    const placed: PasteBlock["rows"][number] = Array(Math.max(...targets) - first + 1).fill(undefined);
    targets.forEach((target, index) => (placed[target - first] = row[index]));
    return placed;
  });
  return { anchor: first, block: { ...block, rows } };
}
