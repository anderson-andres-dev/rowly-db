// Que tramos de una lista larga del explorador tienen que estar pintados. Con
// miles de tablas, cada fila de mas la paga toda la app: cualquier cambio de
// estilo las recorre. Todas las filas miden lo mismo, asi que el sitio de un
// tramo sin pintar se sabe sin medirlo (ver components/TreeChunks.svelte).

export const CHUNK_ITEMS = 20;
// Por debajo de esto se pinta entera.
export const LONG_LIST = 150;

export interface TreeChunk<T> {
  items: T[];
  // Indice del primero en la lista.
  start: number;
  // Filas que ocupa, con lo que haya desplegado dentro, y las que van antes.
  rows: number;
  before: number;
}

export function treeChunks<T>(items: readonly T[], rowsOf: (item: T) => number): TreeChunk<T>[] {
  const chunks: TreeChunk<T>[] = [];
  let before = 0;
  for (let start = 0; start < items.length; start += CHUNK_ITEMS) {
    const part = items.slice(start, start + CHUNK_ITEMS);
    const rows = part.reduce((sum, item) => sum + rowsOf(item), 0);
    chunks.push({ items: part, start, rows, before });
    before += rows;
  }
  return chunks;
}

// El tramo que ocupa la fila `row` (contando desde el principio de la lista).
export function chunkAt(chunks: readonly TreeChunk<unknown>[], row: number): number {
  let low = 0;
  let high = chunks.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (chunks[mid].before <= row) low = mid;
    else high = mid - 1;
  }
  return low;
}

// Los tramos entre dos filas; ninguno (`to` < `from`) si la lista queda fuera.
export function chunksBetween(chunks: readonly TreeChunk<unknown>[], top: number, bottom: number): { from: number; to: number } {
  const last = chunks[chunks.length - 1];
  if (!last || bottom < 0 || top >= last.before + last.rows) return { from: 0, to: -1 };
  return { from: chunkAt(chunks, top), to: chunkAt(chunks, bottom) };
}

// El elemento de ese tramo que ocupa la fila `row`, tambien si es una de las
// desplegadas dentro.
export function itemAt<T>(chunk: TreeChunk<T> | undefined, rowsOf: (item: T) => number, row: number): T | undefined {
  let next = chunk?.before ?? 0;
  return chunk?.items.find((item) => row < (next += rowsOf(item)));
}

// Ademas de lo que se ve: el primero y el ultimo, a donde saltan Inicio y Fin,
// y los vecinos del que tiene el foco, para que ↑ y ↓ encuentren su fila aunque
// la vista se haya ido a otro lado. Sin `edges`, los extremos aun no hacen falta.
export function isPainted(index: number, count: number, view: { from: number; to: number }, focused: number | null, edges = true): boolean {
  if (edges && (index === 0 || index === count - 1)) return true;
  if (index >= view.from && index <= view.to) return true;
  return focused !== null && Math.abs(index - focused) <= 1;
}
