import { invoke } from "$lib/backend";
import type { QueryRow } from "$lib/types";
import { localValue } from "./localFormats";

// Edicion del resultado desde el grid. Los cambios se acumulan como
// pendientes (nada toca la base) hasta que el usuario los aplica; el
// backend genera y ejecuta el SQL a partir de estos cambios estructurados,
// validandolos contra el catalogo (ver result_editing.rs).

export type CellValue = { kind: "null" } | { kind: "default" } | { kind: "text"; value: string };

export interface EditTarget {
  schema: string;
  table: string;
}

export interface EditableColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  defaultValue: string | null;
  generated: boolean;
  // SQL no deja escribirla: calculada o identity ALWAYS.
  locked?: "computed" | "identity" | null;
}

export interface ResultEditInfo {
  target: EditTarget;
  // Una entrada por columna del resultado; null = solo lectura.
  columns: (EditableColumn | null)[];
  keyColumns: string[];
}

// Cambios pendientes sobre la pagina visible. Se reemplazan enteros en cada
// cambio (inmutables) para que Svelte los vea; son pocos, copiarlos es
// barato.
export interface PendingEdits {
  // fila de la pagina -> columna -> valor nuevo
  updates: ReadonlyMap<number, ReadonlyMap<number, CellValue>>;
  deleted: ReadonlySet<number>;
  // Filas nuevas (van despues de las de la pagina): un valor por columna.
  inserted: readonly (readonly CellValue[])[];
}

export const EMPTY_EDITS: PendingEdits = { updates: new Map(), deleted: new Set(), inserted: [] };

// El borrador sin lo que cambia esa fila; una nueva desaparece.
export function withoutRow(edits: PendingEdits, rowCount: number, row: number): PendingEdits {
  if (row >= rowCount) return { ...edits, inserted: edits.inserted.filter((_, index) => index !== row - rowCount) };
  const updates = new Map(edits.updates);
  const deleted = new Set(edits.deleted);
  updates.delete(row);
  deleted.delete(row);
  return { ...edits, updates, deleted };
}

export function pendingCount(edits: PendingEdits): number {
  let count = edits.deleted.size + edits.inserted.length;
  for (const [row] of edits.updates) if (!edits.deleted.has(row)) count++;
  return count;
}

export function sameValue(a: CellValue, b: CellValue): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== "text" || a.value === (b as { value: string }).value;
}

// Lo que va a una celda: un valor, o una regla que lo decide por columna y
// segun la fila sea nueva (escribir NULL, Supr; ver typedCell y clearedCell).
export type CellInput = CellValue | ((column: EditableColumn, isNewRow: boolean) => CellValue);

export function resolveCell(input: CellInput, column: EditableColumn, isNewRow: boolean): CellValue {
  return typeof input === "function" ? input(column, isNewRow) : input;
}

// Lo escrito en el editor (#104). En una columna que admite NULL, `NULL` es
// NULL y `'NULL'` es el texto NULL; en cualquier otra, el texto tal cual.
export function typedCell(text: string): CellInput {
  return (column) => {
    if (!column.nullable) return { kind: "text", value: localValue(text, column.dataType) };
    if (/^null$/i.test(text)) return { kind: "null" };
    if (/^'null'$/i.test(text)) return { kind: "text", value: text.slice(1, -1) };
    return { kind: "text", value: localValue(text, column.dataType) };
  };
}

// Supr sobre una celda (#104): NULL, o DEFAULT en una fila nueva cuya
// columna tiene un valor por defecto (lo que tenia al agregarla).
export function clearedCell(): CellInput {
  return (column, isNewRow) => (isNewRow && column.defaultValue !== null ? { kind: "default" } : { kind: "null" });
}

export function originalValue(raw: string | null): CellValue {
  return raw === null ? { kind: "null" } : { kind: "text", value: raw };
}

// El valor vigente de una celda: el pendiente si lo hay, si no el original.
// Mas alla de las filas de la pagina estan las filas nuevas.
export function currentValue(edits: PendingEdits, rows: readonly QueryRow[], row: number, col: number): CellValue {
  if (row >= rows.length) return edits.inserted[row - rows.length]?.[col] ?? { kind: "null" };
  return edits.updates.get(row)?.get(col) ?? originalValue(rows[row][col]);
}

// Por que una celda no se puede editar, como clave de i18n (`grid.*`) y sus
// parametros; null si se puede. La rejilla y la vista de registro la usan
// igual: un solo criterio.
export interface CellBlock {
  key: "blocked.result" | "blocked.computedColumn" | "blocked.lockedComputed" | "blocked.lockedIdentity" | "blocked.deletedRow";
  params?: { column: string };
}

export function cellBlock(
  info: ResultEditInfo | null,
  edits: PendingEdits,
  rowCount: number,
  row: number,
  col: number,
  columnName: string,
): CellBlock | null {
  if (!info) return { key: "blocked.result" };
  const column = info.columns[col];
  if (!column) return { key: "blocked.computedColumn", params: { column: columnName } };
  if (column.locked) return { key: column.locked === "computed" ? "blocked.lockedComputed" : "blocked.lockedIdentity", params: { column: column.name } };
  if (row < rowCount && edits.deleted.has(row)) return { key: "blocked.deletedRow" };
  return null;
}

// Fija el valor de una celda. Volver al valor original la saca de los
// pendientes; en una fila nueva simplemente se reemplaza.
export function setCellValue(
  edits: PendingEdits,
  rows: readonly QueryRow[],
  row: number,
  col: number,
  value: CellValue,
): PendingEdits {
  if (row >= rows.length) {
    const index = row - rows.length;
    const inserted = edits.inserted.map((values, i) =>
      i === index ? values.map((current, c) => (c === col ? value : current)) : values,
    );
    return { ...edits, inserted };
  }
  const updates = new Map(edits.updates);
  const rowUpdates = new Map(updates.get(row) ?? []);
  if (sameValue(value, originalValue(rows[row][col]))) rowUpdates.delete(col);
  else rowUpdates.set(col, value);
  if (rowUpdates.size === 0) updates.delete(row);
  else updates.set(row, rowUpdates);
  return { ...edits, updates };
}

// Escribir con varias celdas seleccionadas: el mismo valor (o la misma regla,
// resuelta por columna) en todas, en un solo paso de deshacer. Se saltan las columnas de solo lectura o generadas,
// las filas marcadas para eliminar (como al pegar) y las `hidden` (ocultas
// por "Filtrar filas": como al copiar, lo que no se ve no se toca).
export function fillCells(
  edits: PendingEdits,
  info: ResultEditInfo,
  rows: readonly QueryRow[],
  ranges: readonly RowRange[],
  input: CellInput,
  hidden: ReadonlySet<number> | null = null,
): PendingEdits {
  const updates = new Map<number, Map<number, CellValue>>(
    [...edits.updates].map(([row, cols]) => [row, new Map(cols)]),
  );
  const inserted = edits.inserted.map((values) => [...values]);
  const base = rows.length;
  const total = base + inserted.length;
  for (const range of ranges) {
    for (let row = range.minRow; row <= Math.min(range.maxRow, total - 1); row++) {
      if (row < base && (edits.deleted.has(row) || hidden?.has(row))) continue;
      for (let col = range.minCol; col <= Math.min(range.maxCol, info.columns.length - 1); col++) {
        const column = info.columns[col];
        if (!column || column.locked || (row >= base && column.generated)) continue;
        const value = resolveCell(input, column, row >= base);
        if (row >= base) {
          inserted[row - base][col] = value;
          continue;
        }
        const rowUpdates = updates.get(row) ?? new Map<number, CellValue>();
        if (sameValue(value, originalValue(rows[row][col]))) rowUpdates.delete(col);
        else rowUpdates.set(col, value);
        if (rowUpdates.size === 0) updates.delete(row);
        else updates.set(row, rowUpdates);
      }
    }
  }
  return { updates, deleted: edits.deleted, inserted };
}

// Valor inicial de cada columna en una fila nueva: lo que DataGrip muestra
// como <generated>, <default> o <null>.
export function newRowValues(info: ResultEditInfo): CellValue[] {
  return info.columns.map((column) =>
    column && (column.generated || column.defaultValue !== null) ? { kind: "default" } : { kind: "null" },
  );
}

export function addRow(edits: PendingEdits, info: ResultEditInfo): PendingEdits {
  return { ...edits, inserted: [...edits.inserted, newRowValues(info)] };
}

export interface RowRange {
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
}

// Marca como eliminadas las filas de los rangos. Las nuevas, directamente se
// quitan (nunca existieron en la base). Las ocultas por "Filtrar filas" no se
// tocan: quien elige el rango no las ve.
//
// Todos los rangos a la vez: quitar una nueva corre los indices de las que
// siguen, y uno solapado alcanzaria a una que nadie eligio.
export function deleteRows(edits: PendingEdits, rowCount: number, ranges: readonly RowRange[], hidden: ReadonlySet<number> | null = null): PendingEdits {
  const deleted = new Set(edits.deleted);
  for (const range of ranges)
    for (let row = range.minRow; row <= Math.min(range.maxRow, rowCount - 1); row++) if (!hidden?.has(row)) deleted.add(row);
  const inserted = edits.inserted.filter((_, index) => {
    const row = rowCount + index;
    return !ranges.some((range) => row >= range.minRow && row <= range.maxRow);
  });
  return { ...edits, deleted, inserted };
}

// Deshace lo pendiente dentro del rango: celdas editadas, filas marcadas
// para eliminar y filas nuevas. Sin rango, deshace todo.
export function revert(edits: PendingEdits, rowCount: number, range: RowRange | null): PendingEdits {
  if (!range) return EMPTY_EDITS;
  const updates = new Map(edits.updates);
  for (const [row, cols] of edits.updates) {
    if (row < range.minRow || row > range.maxRow) continue;
    const remaining = new Map([...cols].filter(([col]) => col < range.minCol || col > range.maxCol));
    if (remaining.size === 0) updates.delete(row);
    else updates.set(row, remaining);
  }
  const deleted = new Set([...edits.deleted].filter((row) => row < range.minRow || row > range.maxRow));
  const inserted = edits.inserted.filter((_, index) => {
    const row = rowCount + index;
    return row < range.minRow || row > range.maxRow;
  });
  return { updates, deleted, inserted };
}

// --- Hacia el backend ---------------------------------------------------

export interface ColumnValue {
  column: string;
  value: CellValue;
}

export type ChangeKind = keyof ResultChanges;

export interface ResultChanges {
  // `was`: lo que mostraba la grilla en el resto de la fila.
  deletes: { key: ColumnValue[]; was: ColumnValue[] }[];
  // `was`: lo que mostraba la grilla en las columnas de `set`.
  updates: { key: ColumnValue[]; set: ColumnValue[]; was: ColumnValue[] }[];
  inserts: ColumnValue[][];
}

export function buildChanges(edits: PendingEdits, info: ResultEditInfo, rows: readonly QueryRow[]): ResultChanges {
  const keyIndexes = info.keyColumns.map((key) =>
    info.columns.findIndex((column) => column?.name.toLowerCase() === key.toLowerCase()),
  );
  const keyOf = (row: number): ColumnValue[] =>
    info.keyColumns.map((key, i) => ({ column: key, value: originalValue(rows[row][keyIndexes[i]]) }));

  const restOf = (row: number): ColumnValue[] =>
    info.columns.flatMap((column, col) => (column && !keyIndexes.includes(col) ? [{ column: column.name, value: originalValue(rows[row][col]) }] : []));

  const deletes = [...edits.deleted].sort((a, b) => a - b).map((row) => ({ key: keyOf(row), was: restOf(row) }));
  const updates = [...edits.updates]
    .filter(([row]) => !edits.deleted.has(row))
    .sort(([a], [b]) => a - b)
    .map(([row, cols]) => {
      const cells = [...cols].sort(([a], [b]) => a - b).filter(([col]) => info.columns[col]);
      return {
        key: keyOf(row),
        set: cells.map(([col, value]) => ({ column: info.columns[col]!.name, value })),
        was: cells.map(([col]) => ({ column: info.columns[col]!.name, value: originalValue(rows[row][col]) })),
      };
    });
  const inserts = edits.inserted.map((values) =>
    values.flatMap((value, col) => {
      const column = info.columns[col];
      // Las bloqueadas nunca se escriben, ni las que llena el servidor si
      // nadie puso un valor; las demas van aunque sean DEFAULT
      // (el backend omite las DEFAULT del INSERT). Un NULL en una obligatoria
      // es que nadie la lleno: se omite, y la completa la base si sabe.
      if (!column || column.locked || (column.generated && (value.kind === "default" || value.kind === "null"))) return [];
      return [{ column: column.name, value: value.kind === "null" && !column.nullable ? { kind: "default" as const } : value }];
    }),
  );
  return { deletes, updates, inserts };
}

// Cuantas de las filas guardadas ya no estan entre las que se ven.
export function rowsGone(updates: ResultChanges["updates"], info: ResultEditInfo, rows: readonly QueryRow[]): number {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const at = info.keyColumns.map((key) => info.columns.findIndex((column) => column !== null && same(column.name, key)));
  const found = new Set(rows.map((row) => JSON.stringify(at.map((col) => row[col]))));
  return updates.filter(({ key, set }) => {
    const now = info.keyColumns.map((name) => {
      const { value } = (set.find((item) => same(item.column, name)) ?? key.find((item) => same(item.column, name)))!;
      return value.kind === "text" ? value.value : null;
    });
    return !found.has(JSON.stringify(now));
  }).length;
}

// Lo contrario de lo que se aplico, para devolverlo. Solo ediciones: una fila
// borrada o nueva no vuelve igual (su clave la pone la base).
export function inverseOf(changes: ResultChanges): ResultChanges | null {
  if (changes.deletes.length > 0 || changes.inserts.length > 0 || changes.updates.length === 0) return null;
  const same = (a: ColumnValue, b: ColumnValue) => a.column.toLowerCase() === b.column.toLowerCase();
  if (changes.updates.some(({ key, set }) => set.some((item) => item.value.kind === "default" || key.some((part) => same(part, item))))) return null;
  return { deletes: [], inserts: [], updates: changes.updates.map(({ key, set, was }) => ({ key, set: was, was: set })) };
}

export interface ChangeError {
  statementIndex: number | null;
  message: string;
  code: string | null;
}

export async function fetchEditInfo(connection: number | null, sql: string, columnNames: string[]): Promise<ResultEditInfo> {
  return await invoke<ResultEditInfo>("result_edit_info", { connection, sql, columnNames });
}

export async function previewChanges(connection: number | null, target: EditTarget, changes: ResultChanges): Promise<string[]> {
  return await invoke<string[]>("preview_result_changes", { connection, target, changes });
}

// Resuelve con las filas afectadas; rechaza con un ChangeError (todo se
// revirtio: nada quedo aplicado). En produccion el backend exige
// `confirmed`: que el usuario confirmo estos cambios en la vista previa.
export async function applyChanges(
  connection: number | null,
  target: EditTarget,
  changes: ResultChanges,
  confirmed: boolean,
): Promise<number> {
  return await invoke<number>("apply_result_changes", { connection, target, changes, confirmed });
}

// --- Pegar --------------------------------------------------------------

export interface PasteResult {
  edits: PendingEdits;
  // Area que cubrio el pegado (para deshacer, animar y seleccionar).
  range: RowRange;
  // Primera fila nueva creada para que entrara todo (null si no hizo falta).
  firstNewRow: number | null;
}

// Pega un bloque de valores desde (anchorRow, anchorCol). Las filas que no
// existen se crean al final (copiar 3 filas con espacio para 1 agrega las 2
// que faltan). Se saltan las columnas de solo lectura, las generadas por el
// servidor y las filas marcadas para eliminar. `undefined` en el bloque =
// no tocar esa celda.
//
// Con un solo valor y `fill` (varias celdas seleccionadas), ese valor se
// copia en todas, como en una planilla.
//
// Las filas ocultas por "Filtrar filas" no se tocan: el bloque sigue en la
// siguiente que se ve.
//
// En lote: los Maps se construyen una vez aunque se peguen miles de celdas.
export function pasteBlock(
  edits: PendingEdits,
  info: ResultEditInfo,
  rows: readonly QueryRow[],
  anchorRow: number,
  anchorCol: number,
  block: readonly (readonly (CellValue | undefined)[])[],
  fill: RowRange | null = null,
  hidden: ReadonlySet<number> | null = null,
  // Con las columnas movidas, lo pegado puede no ser todo el rango.
  only: ReadonlySet<number> | null = null,
): PasteResult | null {
  if (block.length === 0) return null;
  const base = rows.length;
  const isHidden = (row: number) => row < base && !!hidden?.has(row);
  const single = block.length === 1 && block[0].length === 1 && block[0][0] !== undefined;
  // Las filas donde cae el bloque, en orden.
  const targets: number[] = [];
  if (single && fill) {
    for (let row = fill.minRow; row <= fill.maxRow; row++) if (!isHidden(row)) targets.push(row);
  } else {
    for (let row = anchorRow; targets.length < block.length; row++) if (!isHidden(row)) targets.push(row);
  }
  if (targets.length === 0) return null;
  const area: RowRange = {
    minRow: targets[0],
    maxRow: targets[targets.length - 1],
    minCol: single && fill ? fill.minCol : anchorCol,
    maxCol: single && fill ? fill.maxCol : anchorCol + Math.max(...block.map((row) => row.length)) - 1,
  };
  const valueFor = (index: number, col: number): CellValue | undefined =>
    single && fill ? block[0][0] : block[index][col - area.minCol];

  const updates = new Map<number, Map<number, CellValue>>(
    [...edits.updates].map(([row, cols]) => [row, new Map(cols)]),
  );
  const inserted = edits.inserted.map((values) => [...values]);
  let firstNewRow: number | null = null;
  while (base + inserted.length <= area.maxRow) {
    if (firstNewRow === null) firstNewRow = base + inserted.length;
    inserted.push(newRowValues(info));
  }

  const lastCol = Math.min(area.maxCol, info.columns.length - 1);
  for (const [index, row] of targets.entries()) {
    if (row < base && edits.deleted.has(row)) continue;
    for (let col = area.minCol; col <= lastCol; col++) {
      const column = info.columns[col];
      const value = valueFor(index, col);
      if (!column || column.locked || (row >= base && column.generated) || value === undefined || (only && !only.has(col))) continue;
      if (row >= base) {
        inserted[row - base][col] = value;
        continue;
      }
      const rowUpdates = updates.get(row) ?? new Map<number, CellValue>();
      if (sameValue(value, originalValue(rows[row][col]))) rowUpdates.delete(col);
      else rowUpdates.set(col, value);
      if (rowUpdates.size === 0) updates.delete(row);
      else updates.set(row, rowUpdates);
    }
  }

  return {
    edits: { updates, deleted: edits.deleted, inserted },
    range: { ...area, maxCol: Math.max(area.minCol, lastCol) },
    firstNewRow,
  };
}
