import type { CellValue, RowRange } from "$lib/results/resultEditing";

// Lo que dice la barra del resultado sobre la seleccion: cuantas filas y
// celdas (las ocultas por "Filtrar filas" no cuentan, y lo que se solapa con
// Ctrl+clic no cuenta dos veces) y la suma y el promedio de las celdas
// numericas. Se suma en decimal exacto: 0.1 + 0.2 da 0.3 y un DECIMAL(18,2) no
// pierde centavos. Las claves (primaria o foranea) no se mezclan con las
// cantidades: solo se suman si no hay otra columna numerica.

export interface SelectionSummary {
  rows: number;
  cells: number;
  // La suma exacta como texto ("1234.50"), o null si no hay celdas
  // numericas en columnas numericas.
  sum: string | null;
  // El promedio, redondeado a los decimales de la suma (dos como minimo). null
  // con menos de dos valores.
  average: string | null;
  // Cifras decimales de la suma (las del valor con mas decimales).
  scale: number;
}

// Por el nombre del tipo, como lo da cada driver ("int unsigned",
// "decimal(12,2)", "double precision", "bigint"): el primer nombre, sin
// parentesis ni modificadores. Por nombre exacto: "interval" o "point" no son
// numeros aunque contengan "int".
const NUMERIC_TYPES = new Set([
  "tinyint",
  "smallint",
  "mediumint",
  "int",
  "integer",
  "bigint",
  "int2",
  "int4",
  "int8",
  "decimal",
  "numeric",
  "dec",
  "fixed",
  "float",
  "float4",
  "float8",
  "double",
  "real",
  "money",
  "serial",
  "smallserial",
  "bigserial",
]);

export function isNumericType(type: string): boolean {
  const name = type.trim().toLowerCase().split(/[\s(]/, 1)[0];
  return NUMERIC_TYPES.has(name);
}

const DECIMAL = /^\s*([+-])?(\d+)(?:\.(\d*))?\s*$/;

// Suma exacta: enteros escalados a la mayor cantidad de decimales vista.
class DecimalSum {
  private total = 0n;
  // Los valores cortos se juntan aqui, sin perder cifras: sumar cada uno como
  // BigInt cuesta varias veces mas.
  private pending = 0;
  scale = 0;
  count = 0;

  add(text: string): boolean {
    const match = DECIMAL.exec(text);
    if (!match) return false;
    const [, sign, whole, fraction = ""] = match;
    if (fraction.length > this.scale) {
      this.settle();
      this.total *= 10n ** BigInt(fraction.length - this.scale);
      this.scale = fraction.length;
    }
    const digits = whole + fraction.padEnd(this.scale, "0");
    if (digits.length <= 14) {
      this.pending += sign === "-" ? -Number(digits) : Number(digits);
      if (Math.abs(this.pending) > 1e15) this.settle();
    } else this.total += sign === "-" ? -BigInt(digits) : BigInt(digits);
    this.count++;
    return true;
  }

  private settle() {
    this.total += BigInt(this.pending);
    this.pending = 0;
  }

  toString(): string {
    this.settle();
    return decimalText(this.total, this.scale);
  }

  average(): string {
    this.settle();
    const scale = Math.max(this.scale, 2);
    const total = this.total * 10n ** BigInt(scale - this.scale);
    const count = BigInt(this.count);
    // Al mas cercano; la division de BigInt trunca hacia cero.
    const half = total < 0n ? -count : count;
    const text = decimalText((2n * total + half) / (2n * count), scale);
    // Los decimales que la suma no tenia solo quedan si dicen algo.
    return this.scale === 0 ? text.replace(/\.?0+$/, "") : text;
  }
}

function decimalText(value: bigint, scale: number): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale);
  return `${negative ? "-" : ""}${whole}${scale > 0 ? `.${fraction}` : ""}`;
}

export interface SummaryInput {
  ranges: readonly RowRange[];
  columnTypes: readonly string[];
  // Columnas de clave primaria o foranea.
  isKey?: (col: number) => boolean;
  totalRows: number;
  value: (row: number, col: number) => CellValue;
  hidden: (row: number) => boolean;
}

// Filas seguidas con las mismas columnas elegidas, sin solapes.
interface Band {
  from: number;
  to: number;
  cols: { from: number; to: number }[];
}

function bandsOf(ranges: readonly RowRange[], totalRows: number, totalCols: number): Band[] {
  const clipped = ranges
    .map((range) => ({
      minRow: Math.max(0, range.minRow),
      maxRow: Math.min(range.maxRow, totalRows - 1),
      from: Math.max(0, range.minCol),
      to: Math.min(range.maxCol, totalCols - 1),
    }))
    .filter((range) => range.minRow <= range.maxRow && range.from <= range.to)
    .sort((a, b) => a.from - b.from);
  const edges = [...new Set(clipped.flatMap((range) => [range.minRow, range.maxRow + 1]))].sort((a, b) => a - b);
  return edges.slice(1).flatMap((next, index) => {
    const from = edges[index];
    const cols: Band["cols"] = [];
    for (const range of clipped) {
      if (range.minRow > from || range.maxRow < from) continue;
      const last = cols.at(-1);
      if (last && range.from <= last.to + 1) last.to = Math.max(last.to, range.to);
      else cols.push({ from: range.from, to: range.to });
    }
    return cols.length > 0 ? [{ from, to: next - 1, cols }] : [];
  });
}

// Las cuentas salen al primer paso; la suma, que con millones de celdas tarda,
// al terminar. Quien la pide decide cuanto avanza en cada cuadro.
export function* selectionSummarySteps({ ranges, columnTypes, isKey, totalRows, value, hidden }: SummaryInput): Generator<SelectionSummary, SelectionSummary> {
  const bands = bandsOf(ranges, totalRows, columnTypes.length);
  let rows = 0;
  let cells = 0;
  for (const band of bands) {
    let visible = 0;
    for (let row = band.from; row <= band.to; row++) if (!hidden(row)) visible++;
    rows += visible;
    cells += visible * band.cols.reduce((sum, part) => sum + part.to - part.from + 1, 0);
  }
  const counted: SelectionSummary = { rows, cells, sum: null, average: null, scale: 0 };

  const numeric = columnTypes.map(isNumericType);
  const inSelection = (col: number) => bands.some((band) => band.cols.some((part) => col >= part.from && col <= part.to));
  const measures = numeric.map((is, col) => is && !isKey?.(col));
  const summed = measures.some((is, col) => is && inSelection(col)) ? measures : numeric;
  const sum = new DecimalSum();
  for (const band of bands) {
    const cols = band.cols.flatMap((part) => {
      const all = Array.from({ length: part.to - part.from + 1 }, (_, index) => part.from + index);
      return all.filter((col) => summed[col]);
    });
    if (cols.length === 0) continue;
    for (let row = band.from; row <= band.to; row++) {
      if (hidden(row)) continue;
      for (const col of cols) {
        const cell = value(row, col);
        if (cell.kind === "text") sum.add(cell.value);
      }
      yield counted;
    }
  }
  if (sum.count === 0) return counted;
  return { rows, cells, sum: sum.toString(), average: sum.count > 1 ? sum.average() : null, scale: sum.scale };
}

export function summarizeSelection(input: SummaryInput): SelectionSummary {
  const steps = selectionSummarySteps(input);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
