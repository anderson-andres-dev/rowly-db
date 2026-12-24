// Que cambio entre dos resultados de una misma grilla, para mostrarlo en vez de
// reemplazarla de golpe. Sin estado.
import type { QueryColumn, QueryRow } from "$lib/types";

export interface Page {
  columns: readonly QueryColumn[];
  rows: readonly QueryRow[];
  // Hay mas filas que estas.
  truncated?: boolean;
}

export interface Transition {
  // Indices en el resultado nuevo.
  addedColumns: number[];
  addedRows: number[];
  changedCells: { row: number; col: number }[];
  // Indices en el anterior.
  removedColumns: number[];
  removedRows: number[];
  // De donde viene cada fila y cada columna del nuevo; -1, no estaba.
  rowFrom: number[];
  colFrom: number[];
  // Columnas del nuevo que solo cambiaron de nombre.
  renamedColumns: number[];
  // Alguno de los dos no trae todas sus filas: una fila que aparece pudo estar
  // en otra pagina.
  partial: boolean;
}

// Animar mas celdas no se veria: solo caben unas decenas en pantalla.
const MAX_CELLS = 2000;

const nameOf = (column: QueryColumn) => column.name.toLowerCase();

// null: no tienen nada en comun, es otra cosa.
export function transition(before: Page, after: Page): Transition | null {
  const old = new Map(before.columns.map((column, index) => [nameOf(column), index]));
  const kept: [number, number][] = [];
  const addedColumns: number[] = [];
  after.columns.forEach((column, index) => {
    const previous = old.get(nameOf(column));
    if (previous === undefined) addedColumns.push(index);
    else {
      kept.push([previous, index]);
      old.delete(nameOf(column));
    }
  });
  if (kept.length === 0) return null;

  // Una fila es la misma si coincide la primera columna que no se repite; si
  // todas se repiten (un join), todo lo que tienen en comun.
  const unique = ({ rows }: Page, col: number) => new Set(rows.map((row) => row[col])).size === rows.length;
  const key = kept.find(([a, b]) => unique(before, a) && unique(after, b));
  const picked = key ? [key] : kept;
  const keyOf = (row: QueryRow, side: 0 | 1) => JSON.stringify(picked.map((pair) => row[pair[side]]));
  const previous = new Map(before.rows.map((row, index) => [keyOf(row, 0), index]));
  const seen = new Set<string>();
  const addedRows: number[] = [];
  const rowFrom: number[] = [];
  const changedCells: { row: number; col: number }[] = [];
  after.rows.forEach((row, index) => {
    const id = keyOf(row, 1);
    seen.add(id);
    const was = previous.get(id);
    rowFrom.push(was ?? -1);
    if (was === undefined) addedRows.push(index);
    else if (key) {
      for (const [a, b] of kept) {
        if (changedCells.length < MAX_CELLS && before.rows[was][a] !== row[b]) changedCells.push({ row: index, col: b });
      }
    }
  });
  const removedRows = before.rows.flatMap((row, index) => (seen.has(keyOf(row, 0)) ? [] : [index]));
  // Otro nombre y los mismos valores: es la misma columna.
  const renamedColumns: number[] = [];
  for (const index of addedColumns) {
    const same = [...old].find(([, was]) => sameValues(before, was, after, index, rowFrom));
    if (!same) continue;
    renamedColumns.push(index);
    kept.push([same[1], index]);
    old.delete(same[0]);
  }
  const colFrom = after.columns.map(() => -1);
  for (const [was, index] of kept) colFrom[index] = was;
  return {
    addedColumns: addedColumns.filter((index) => colFrom[index] < 0),
    addedRows,
    changedCells,
    removedColumns: [...old.values()],
    removedRows,
    rowFrom,
    colFrom,
    renamedColumns,
    partial: !!before.truncated || !!after.truncated,
  };
}

// Con un solo valor repetido, dos columnas distintas coinciden por casualidad.
function sameValues(before: Page, was: number, after: Page, now: number, rowFrom: readonly number[]): boolean {
  const seen = new Set<unknown>();
  for (const [index, from] of rowFrom.entries()) {
    if (from < 0) continue;
    if (before.rows[from][was] !== after.rows[index][now]) return false;
    seen.add(after.rows[index][now]);
  }
  return seen.size > 1;
}
