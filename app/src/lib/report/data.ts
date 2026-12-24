// De las filas de un dataset a lo que pinta cada pieza. Los numeros llegan
// como texto; un nulo no cuenta.
import { isMonth, monthsBetween } from "./periods";
import type { Aggregate, CategoryNode, LineChartNode, Measure, ReportNode } from "./schema";

export interface Dataset {
  columns: string[];
  rows: (string | null)[][];
  // Llegaron solo las primeras; `total`, cuantas hay, si se pudo contar.
  truncated: boolean;
  total: number | null;
}

export function column(data: Dataset, name: string): number {
  const exact = data.columns.indexOf(name);
  return exact !== -1 ? exact : data.columns.findIndex((other) => other.toLowerCase() === name.toLowerCase());
}

export function numeric(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function measure(data: Dataset, { value, aggregate = "sum" }: { value?: string; aggregate?: Aggregate }): number | null {
  if (aggregate === "count" && value === undefined) return data.rows.length;
  const at = column(data, value!);
  if (aggregate === "count") return data.rows.filter((row) => row[at] !== null).length;
  const numbers = data.rows.map((row) => numeric(row[at])).filter((item): item is number => item !== null);
  if (numbers.length === 0) return null;
  if (aggregate === "max") return numbers.reduce((a, b) => Math.max(a, b));
  if (aggregate === "min") return numbers.reduce((a, b) => Math.min(a, b));
  const sum = numbers.reduce((a, b) => a + b, 0);
  return aggregate === "average" ? sum / numbers.length : sum;
}

export interface Category {
  // null: la fila no tenia categoria.
  name: string | null;
  value: number;
}

export function categories(data: Dataset, node: Pick<CategoryNode, "category" | "value">): Category[] {
  const [name, value] = [column(data, node.category), column(data, node.value)];
  const sums = new Map<string | null, number>();
  for (const row of data.rows) sums.set(row[name], (sums.get(row[name]) ?? 0) + (numeric(row[value]) ?? 0));
  return [...sums].map(([key, sum]) => ({ name: key, value: sum })).sort((a, b) => b.value - a.value);
}

export interface Point {
  // El valor tal cual; `month` si es un mes, para rotularlo y elegirlo.
  x: string;
  month: string | null;
  value: number | null;
}

const MAX_YEARS = 30;

// "2026-01" tambien si llega como el primer dia del mes.
export function monthOf(text: string): string | null {
  const match = /^(\d{4}-\d{2})(?:-01(?:[ T]00:00(?::00)?.*)?)?$/.exec(text);
  return match && isMonth(match[1]) ? match[1] : null;
}

// Una fecha "2026-01-05", con o sin hora, como instante sin zona horaria.
export function dateOf(text: string | null): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text?.trim() ?? "");
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match.map(Number);
  const time = Date.UTC(year, month - 1, day, hour || 0, minute || 0, second || 0);
  return new Date(time).getUTCDate() === day ? time : null;
}

// "lon,lat" de una ruta.
export function lonLatOf(text: string | null): [number, number] | null {
  const parts = text?.split(",") ?? [];
  if (parts.length !== 2) return null;
  const [lon, lat] = parts.map((part) => numeric(part.trim()));
  return lon !== null && lat !== null && Math.abs(lon) <= 180 && Math.abs(lat) <= 90 ? [lon, lat] : null;
}

// La geometria GeoJSON de una fila, o la de un Feature entero.
export function geometryOf(text: string | null): { type: string; coordinates: unknown } | null {
  if (text === null) return null;
  try {
    const parsed = JSON.parse(text);
    const geometry = parsed?.type === "Feature" ? parsed.geometry : parsed;
    return (geometry?.type === "Polygon" || geometry?.type === "MultiPolygon") && Array.isArray(geometry.coordinates) ? geometry : null;
  } catch {
    return null;
  }
}

// Meses seguidos aunque falten filas: un hueco no se dibuja como si los
// extremos fueran vecinos.
export function points(data: Dataset, node: Pick<LineChartNode, "x" | "value">): Point[] {
  const [x, value] = [column(data, node.x), column(data, node.value)];
  const found = data.rows
    .filter((row) => row[x] !== null)
    .map((row) => ({ x: row[x]!, value: numeric(row[value]) }));
  const months = found.map((point) => monthOf(point.x));
  if (found.length === 0 || months.some((month) => month === null) || new Set(months).size !== months.length) {
    return found.map((point) => ({ ...point, month: null }));
  }
  const values = new Map(found.map((point, index) => [months[index]!, point.value]));
  const sorted = [...values.keys()].sort();
  const years = Number(sorted.at(-1)!.slice(0, 4)) - Number(sorted[0].slice(0, 4));
  // Una fecha de relleno (1900-01) no llena la linea de siglos vacios.
  if (years > MAX_YEARS) return sorted.map((month) => ({ x: month, month, value: values.get(month)! }));
  return monthsBetween(sorted[0], sorted.at(-1)!).map((month) => ({ x: month, month, value: values.get(month) ?? null }));
}

export function options(data: Dataset, name: string): string[] {
  const at = column(data, name);
  return [...new Set(data.rows.map((row) => row[at]).filter((value): value is string => value !== null && value !== ""))];
}

// Los graficos cuyos x e y son numeros.
const COORDINATES = new Set(["scatter", "bubble", "pointMap"]);

// Lo que un nodo pide de su dataset y no esta, o no es un numero.
export function bindingErrors(node: ReportNode, data: Record<string, Dataset>): string[] {
  const errors: string[] = [];
  const check = (dataset: string, name: string, needsNumber: boolean) => {
    const found = data[dataset];
    if (!found) return;
    const at = column(found, name);
    if (at === -1) errors.push(`nodes.${node.id}: the dataset "${dataset}" has no column "${name}". It returned: ${found.columns.join(", ")}.`);
    // Sin decir el valor: el agente no tiene permiso para verlo.
    else if (needsNumber && found.rows.some((row) => row[at] !== null && numeric(row[at]) === null)) {
      errors.push(`nodes.${node.id}: "${name}" is not a number in every row.`);
    }
  };
  // La forma se comprueba sin repetir el valor: el agente no puede verlo.
  const form = (dataset: string, name: string, read: (value: string) => unknown, wanted: string) => {
    const found = data[dataset];
    if (!found) return;
    const at = column(found, name);
    if (at !== -1 && found.rows.some((row) => row[at] !== null && read(row[at]) === null)) errors.push(`nodes.${node.id}: "${name}" is not ${wanted} in every row.`);
  };
  const measures: Measure[] = node.type === "metric" ? [node] : node.type === "figures" ? node.items : [];
  for (const item of measures) if (item.value) check(item.dataset, item.value, item.aggregate !== "count");
  if (node.type === "chart") {
    for (const [role, name] of Object.entries(node.fields ?? {})) {
      const numbers = ["value", "value2", "size", "open", "high", "low", "close", "goal"].includes(role) || ((role === "x" || role === "y") && COORDINATES.has(node.kind));
      check(node.dataset, name, numbers);
      if (role === "start" || role === "end" || (role === "x" && node.kind === "calendar")) form(node.dataset, name, dateOf, "a date as 2026-01-31");
      else if (role === "geometry") form(node.dataset, name, geometryOf, "a GeoJSON Polygon or MultiPolygon");
      else if (node.kind === "routes" && (role === "source" || role === "target")) form(node.dataset, name, lonLatOf, 'a point as "longitude,latitude"');
    }
    for (const name of node.columns ?? []) check(node.dataset, name, true);
  } else if (node.type === "barList" || node.type === "stackedBar") {
    check(node.dataset, node.category, false);
    check(node.dataset, node.value, true);
  } else if (node.type === "lineChart") {
    check(node.dataset, node.x, false);
    check(node.dataset, node.value, true);
  }
  return errors;
}

// Sin nada que mostrar: ni filas, ni un valor distinto de cero en una sola
// fila de totales.
export function isBlank(data: Dataset): boolean {
  if (data.rows.length === 0) return true;
  return data.rows.length === 1 && data.rows[0].every((value) => value === null || numeric(value) === 0);
}

// Lo que se ve de un ranking antes de «+N mas».
const TOP = 5;
// Esconder una o dos filas ocupa lo mismo que mostrarlas.
export const topOf = <T>(all: T[]): T[] => (all.length <= TOP + 2 ? all : all.slice(0, TOP));
const PARTS = 6;

// Un ranking y, si se compara, lo del mes anterior a la misma escala.
export function ranking(data: Dataset, previous: Dataset | null, node: CategoryNode) {
  const all = categories(data, node);
  const old = previous ? new Map(categories(previous, node).map((item) => [item.name, item.value])) : null;
  const max = [...all.map((item) => item.value), ...(old?.values() ?? [])].reduce((a, b) => Math.max(a, b), 0) || 1;
  return { all, old, share: (value: number) => Math.max(0, value / max) };
}

// Las partes de un total. Una negativa no es parte; las que sobran van juntas.
// Un solo tono, repartido segun cuantas haya.
export function partsOf(data: Dataset, node: CategoryNode) {
  const positive = categories(data, node).filter((item) => item.value > 0);
  const kept = positive.length <= PARTS ? positive : positive.slice(0, PARTS - 1);
  const parts = kept.map((item) => ({ ...item, rest: false }));
  if (kept.length < positive.length) {
    parts.push({ name: null, value: positive.slice(PARTS - 1).reduce((sum, item) => sum + item.value, 0), rest: true });
  }
  return parts.map((part, index) => ({ ...part, opacity: parts.length <= 3 ? [1, 0.62, 0.34][index] : 1 - (index * 0.72) / (parts.length - 1) }));
}
