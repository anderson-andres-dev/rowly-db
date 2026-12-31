// Que tramos del cuerpo del grid tienen que estar montados (ver la
// virtualizacion en DataGrid.svelte).
//
// El cuerpo se divide en tramos de CHUNK_ROWS filas. Con "Filtrar filas"
// algunas filas no ocupan lugar: la posicion en pantalla es la fila
// "visual" (sin contar las ocultas), y `hiddenBefore[r]` dice cuantas
// ocultas hay antes de la fila r.

export const CHUNK_ROWS = 8;

// La primera fila real cuya posicion visual es >= `visual`.
export function rowAtVisual(visual: number, rowCount: number, hiddenBefore: Int32Array | null): number {
  if (!hiddenBefore) return Math.min(Math.max(visual, 0), rowCount);
  let low = 0;
  let high = rowCount;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (mid - hiddenBefore[mid] < visual) low = mid + 1;
    else high = mid;
  }
  return low;
}

// La fila que ocupa un lugar en pantalla, nunca una oculta: la anterior a la
// primera del lugar siguiente. null si no hay ninguna ahi.
export function shownRowAt(visual: number, rowCount: number, hiddenBefore: Int32Array | null): number | null {
  const shown = hiddenBefore ? rowCount - hiddenBefore[rowCount] : rowCount;
  if (visual < 0 || visual >= shown) return null;
  return rowAtVisual(visual + 1, rowCount, hiddenBefore) - 1;
}

// Las filas nuevas van debajo y son pocas, salvo al pegar miles: a partir de
// aqui solo se montan las que estan cerca de la vista. `top`: lo desplazado
// desde la primera nueva (negativo si aun no se llega). Por tramos, para que
// un paso de scroll no toque el DOM y las bandas no cambien de fila.
const ALL_INSERTED = 100;

export function insertedWindow(options: { top: number; height: number; rowHeight: number; count: number }): { from: number; to: number } {
  const { top, height, rowHeight, count } = options;
  if (count <= ALL_INSERTED || rowHeight <= 0) return { from: 0, to: count };
  const chunk = (px: number) => Math.floor(px / rowHeight / CHUNK_ROWS) * CHUNK_ROWS;
  const from = Math.min(Math.max(0, chunk(top - height)), count - 1 - ((count - 1) % CHUNK_ROWS));
  return { from, to: Math.min(count, Math.max(from, chunk(top + height * 2)) + CHUNK_ROWS) };
}

export interface ChunkWindow {
  // Tramos que tocan lo visible: se montan ya, antes de pintar.
  visible: { from: number; to: number };
  // Con el margen: se completan en los frames siguientes.
  wanted: { from: number; to: number };
  // Fuera de esto se desmonta (histeresis: nunca en el borde de la vista).
  kept: { from: number; to: number };
}

// `top`/`height`: lo visible del cuerpo, en px desde su primera fila.
// `margin` y `keep`: cuanto mas alla de lo visible montar y conservar, en
// px. Tramos [from, to] inclusivos; null si no hay filas.
export function chunkWindow(options: {
  top: number;
  height: number;
  rowHeight: number;
  rowCount: number;
  hiddenBefore: Int32Array | null;
  margin: number;
  keep: number;
}): ChunkWindow | null {
  const { top, height, rowHeight, rowCount, hiddenBefore, margin, keep } = options;
  if (rowCount === 0 || rowHeight <= 0) return null;
  const visibleCount = hiddenBefore ? rowCount - hiddenBefore[rowCount] : rowCount;
  if (visibleCount <= 0) return null;
  const lastChunk = Math.floor((rowCount - 1) / CHUNK_ROWS);

  const range = (fromPx: number, toPx: number) => {
    const firstVisual = Math.min(visibleCount - 1, Math.max(0, Math.floor(fromPx / rowHeight)));
    const lastVisual = Math.min(visibleCount - 1, Math.max(firstVisual, Math.ceil(toPx / rowHeight)));
    const rowIn = (visual: number) => shownRowAt(visual, rowCount, hiddenBefore) ?? 0;
    const firstRow = rowIn(firstVisual);
    const lastRow = Math.max(firstRow, rowIn(lastVisual));
    return {
      from: Math.min(lastChunk, Math.floor(firstRow / CHUNK_ROWS)),
      to: Math.min(lastChunk, Math.floor(lastRow / CHUNK_ROWS)),
    };
  };

  return {
    visible: range(top, top + height),
    wanted: range(top - margin, top + height + margin),
    kept: range(top - keep, top + height + keep),
  };
}

// Un filtro que deja una fila cada muchas: entre la primera y la ultima a la
// vista hay tramos enteros ocultos, que no se montan.
export function chunkHasRows(chunk: number, rowCount: number, hiddenBefore: Int32Array | null): boolean {
  if (!hiddenBefore) return true;
  const from = chunk * CHUNK_ROWS;
  const to = Math.min(rowCount, from + CHUNK_ROWS);
  return hiddenBefore[to] - hiddenBefore[from] < to - from;
}

// Columnas: el mismo esquema en horizontal. Cada tramo de filas se divide
// en grupos de GROUP_COLS columnas; se montan los grupos que tocan lo
// visible (mas un margen).
export const GROUP_COLS = 4;

export function groupCount(columnCount: number): number {
  return Math.ceil(columnCount / GROUP_COLS);
}

// `left`/`width`: lo visible de las columnas, en px desde la primera.
// `lefts`/`widths`: posicion y ancho de cada columna. Grupos [from, to]
// inclusivos; null si no hay columnas.
export function groupWindow(options: {
  left: number;
  width: number;
  lefts: readonly number[];
  widths: readonly number[];
  margin: number;
  keep: number;
}): ChunkWindow | null {
  const { left, width, lefts, widths, margin, keep } = options;
  const groups = groupCount(lefts.length);
  if (groups === 0) return null;
  const start = (group: number) => lefts[group * GROUP_COLS];
  const end = (group: number) => {
    const last = Math.min(lefts.length, (group + 1) * GROUP_COLS) - 1;
    return lefts[last] + widths[last];
  };

  const range = (fromPx: number, toPx: number) => {
    let from = 0;
    while (from < groups - 1 && end(from) <= fromPx) from++;
    let to = from;
    while (to < groups - 1 && start(to + 1) < toPx) to++;
    return { from, to };
  };

  return {
    visible: range(left, left + width),
    wanted: range(left - margin, left + width + margin),
    kept: range(left - keep, left + width + keep),
  };
}

// El ancho con que nace una columna: el de su encabezado o su contenido, con
// tope para que un texto largo no se lleve la vista. Ensanchar no lo tiene, ni
// una columna sola (un EXPLAIN), que no le quita sitio a nadie.
export const MAX_INITIAL_COLUMN_WIDTH = 280;

export function initialColumnWidth(header: number, body: number, min: number, alone = false): number {
  return Math.min(Math.max(header, body, min), alone ? Infinity : MAX_INITIAL_COLUMN_WIDTH);
}
