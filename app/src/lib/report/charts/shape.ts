// De las filas a series y ejes. Sin echarts.
import { column, dateOf, monthOf, numeric, type Dataset } from "../data";
import { monthName, monthsBetween } from "../periods";
import type { ChartNode, ChartRole } from "../schema";
import type { ChartView } from "./view";

export const MAX_SERIES = 6;
const MAX_MONTHS = 600;

export interface Series {
  name: string;
  values: (number | null)[];
  rest: boolean;
}

export interface Axis {
  // El valor tal cual, su rotulo corto, el largo (tooltip) y si es un mes.
  keys: string[];
  labels: string[];
  long: string[];
  months: (string | null)[];
}

export interface Table extends Axis {
  series: Series[];
  // Con un rango demasiado largo para una posicion por dia: el instante de
  // cada clave, para un eje proporcional.
  time?: number[];
  // Las posiciones que hay, si no se quedaron todas.
  of?: number;
}

const DAY = 86_400_000;
const isDay = (key: string) => /^\d{4}-\d{2}-\d{2}([ T]00:00(:00)?.*)?$/.test(key) && dateOf(key) !== null;

// Los dias que faltan entre filas diarias (o semanales): sin valor, para no
// dibujar como vecinos a los que no lo son. Con rango largo solo se marca un
// hueco en cada salto.
function calendarKeys(keys: string[], limit: number, proportional: boolean): { keys: string[]; time?: number[] } {
  const found = new Map(keys.map((key) => [dateOf(key)!, key]));
  const days = [...found.keys()].sort((a, b) => a - b);
  const steps = days.slice(1).map((day, index) => Math.round((day - days[index]) / DAY));
  const unit = steps.reduce((a, b) => Math.min(a, b), Infinity);
  const kept = () => days.map((day) => found.get(day)!);
  // Sin un paso comun no se sabe que falta.
  if (!Number.isFinite(unit) || unit < 1 || unit > 7 || steps.some((step) => step % unit !== 0)) return { keys: kept() };
  const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
  const length = Math.round((days.at(-1)! - days[0]) / DAY / unit) + 1;
  if (length <= limit || (!proportional && length <= MAX_MONTHS)) {
    return { keys: Array.from({ length }, (_, at) => found.get(days[0] + at * unit * DAY) ?? iso(days[0] + at * unit * DAY)) };
  }
  if (!proportional) return { keys: kept() };
  const time = days.flatMap((day, index) => (steps[index] > unit ? [day, day + unit * DAY] : [day]));
  return { keys: time.map((day) => found.get(day) ?? iso(day)), time };
}

// Las filas como registros por papel. Lo que no es numero queda null.
export function records({ data, node, t }: Pick<ChartView, "data" | "node" | "t">) {
  const at = Object.fromEntries(Object.entries(node.fields ?? {}).map(([role, name]) => [role, column(data, name)])) as Partial<Record<ChartRole, number>>;
  return data.rows.map((row) => {
    const text = (role: ChartRole): string | null => (at[role] === undefined ? null : row[at[role]]);
    return {
      row,
      text,
      name: (role: ChartRole) => text(role)?.trim() || t("report.noName"),
      number: (role: ChartRole) => numeric(text(role)),
    };
  });
}

// Un mes con una aclaracion detras: "2026-12 (al 24)". El rotulo corto es el
// mes con un asterisco; la aclaracion se lee en el tooltip.
const notedMonth = (key: string) => {
  const [, month, note] = /^(\d{4}-\d{2})(?:\s+(\(.+\)))?$/.exec(key.trim()) ?? [];
  return month && monthOf(month) ? { month, note } : null;
};

export function axisOf(keys: string[], locale: string): Axis {
  const months = keys.map((key) => monthOf(key) ?? notedMonth(key)?.month ?? null);
  if (keys.length > 0 && months.every((month) => month !== null)) {
    const years = new Set(months.map((month) => month!.slice(0, 4))).size > 1;
    const long = months.map((month, index) => {
      const note = notedMonth(keys[index])?.note;
      return `${monthName(month!, locale, "long", true)}${note ? ` ${note}` : ""}`;
    });
    // Solo un mes sin aclaracion es el valor de un parametro.
    return { keys, months: keys.map(monthOf), labels: months.map((month, index) => `${monthName(month!, locale, "short", years)}${notedMonth(keys[index])?.note ? "*" : ""}`), long };
  }
  const days = keys.map((key) => (isDay(key) ? dateOf(key) : null));
  const none = keys.map(() => null);
  if (keys.length > 0 && days.every((day) => day !== null)) {
    const show = (options: Intl.DateTimeFormatOptions) => {
      const format = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
      return days.map((day) => format.format(day!));
    };
    return { keys, months: none, labels: show({ day: "numeric", month: "short" }), long: show({ dateStyle: "medium" }) };
  }
  return { keys, months: none, labels: keys, long: keys };
}

const sum = (values: (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);
const magnitude = (values: (number | null)[]) => values.reduce<number>((total, value) => total + Math.abs(value ?? 0), 0);
const addInto = (values: (number | null)[], index: number, value: number | null) => {
  if (value !== null) values[index] = (values[index] ?? 0) + value;
};

// Como mucho seis series: las que mas pesan, y el resto junto. Cada una guarda
// su sitio, asi su color no cambia con los valores.
export function capSeries(series: Series[], others: string): Series[] {
  if (series.length <= MAX_SERIES) return series;
  const heavy = new Set([...series].sort((a, b) => magnitude(b.values) - magnitude(a.values)).slice(0, MAX_SERIES - 1));
  const rest = series.filter((item) => !heavy.has(item));
  return [
    ...series.filter((item) => heavy.has(item)),
    {
      name: others,
      rest: true,
      values: rest[0].values.map((_, index) => (rest.every((item) => item.values[index] === null) ? null : sum(rest.map((item) => item.values[index])))),
    },
  ];
}

// Lo que la tabla dejo fuera, para decirlo bajo el dibujo.
export const cutTable = (table: Table): { shown?: [number, number] } => (table.of ? { shown: [table.keys.length, table.of] } : {});

export interface TableOptions {
  // El papel del eje: `x` conserva el orden de las filas; `category`, ordena
  // por tamaño.
  by: "x" | "category";
  // Cuantas posiciones como mucho: en x se quedan las ultimas; en category,
  // las mayores y el resto junto.
  limit: number;
  // Las categorias en el orden de las filas (ejes de un radar, horas).
  keep?: boolean;
  // En category: lo que no cabe se deja fuera y se dice, en vez de juntarlo.
  drop?: boolean;
  // Si el dibujo admite un eje proporcional al tiempo.
  proportional?: boolean;
}

export function tableOf(view: Pick<ChartView, "data" | "node" | "t" | "locale">, { by, limit, keep = false, drop = false, proportional = false }: TableOptions): Table {
  const { data, node, t, locale } = view;
  const rows = records(view).filter((record) => record.text(by) !== null);
  let keys = [...new Set(rows.map((record) => record.name(by)))];
  // Meses seguidos aunque falten filas.
  const months = keys.map(monthOf);
  if (by === "x" && keys.length > 1 && months.every((month) => month !== null) && new Set(months).size === months.length) {
    const sorted = [...(months as string[])].sort();
    const all = monthsBetween(sorted[0], sorted.at(-1)!);
    const original = new Map(keys.map((key) => [monthOf(key)!, key]));
    keys = all.length >= MAX_MONTHS ? sorted.map((month) => original.get(month)!) : all.map((month) => original.get(month) ?? month);
  }
  let time: number[] | undefined;
  if (by === "x" && keys.length > 1 && !months.every((month) => month !== null) && keys.every(isDay)) {
    ({ keys, time } = calendarKeys(keys, limit, proportional));
  }
  const position = new Map(keys.map((key, index) => [key, index]));
  const blank = () => keys.map(() => null as number | null);

  const found = new Map<string, Series>();
  const serie = (name: string) => {
    let item = found.get(name);
    if (!item) found.set(name, (item = { name, values: blank(), rest: false }));
    return item;
  };
  if (node.columns?.length) {
    const at = node.columns.map((name) => [name, column(data, name)] as const);
    for (const record of rows) {
      for (const [name, index] of at) addInto(serie(name).values, position.get(record.name(by))!, numeric(record.row[index]));
    }
  } else if (node.fields?.series) {
    for (const record of rows) addInto(serie(record.name("series")).values, position.get(record.name(by))!, record.number("value"));
    const ordered = [...found].sort(([a], [b]) => a.localeCompare(b, locale, { numeric: true }));
    found.clear();
    for (const [name, item] of ordered) found.set(name, item);
  } else {
    for (const record of rows) addInto(serie(node.label).values, position.get(record.name(by))!, record.number("value"));
  }
  let series = capSeries([...found.values()], t("report.others"));

  if (by === "x") {
    if (time) return { ...axisOf(keys, locale), series, time };
    const from = Math.max(0, keys.length - limit);
    const of = from > 0 ? { of: keys.length } : {};
    keys = keys.slice(from);
    series = series.map((item) => ({ ...item, values: item.values.slice(from) }));
    return { ...axisOf(keys, locale), series, ...of };
  }
  let of: { of?: number } = {};
  if (!keep) {
    const weight = keys.map((_, index) => magnitude(series.map((item) => item.values[index])));
    const order = keys.map((_, index) => index).sort((a, b) => weight[b] - weight[a]);
    const top = order.length > limit ? order.slice(0, drop ? limit : limit - 1) : order;
    const rest = drop ? [] : order.slice(top.length);
    if (top.length + rest.length < keys.length) of = { of: keys.length };
    series = series.map((item) => ({
      ...item,
      values: [...top.map((index) => item.values[index]), ...(rest.length ? [sum(rest.map((index) => item.values[index]))] : [])],
    }));
    keys = [...top.map((index) => keys[index]), ...(rest.length ? [t("report.others")] : [])];
  } else if (keys.length > limit) {
    of = { of: keys.length };
    keys = keys.slice(0, limit);
    series = series.map((item) => ({ ...item, values: item.values.slice(0, limit) }));
  }
  return { keys, labels: keys, long: keys, months: keys.map(() => null), series, ...of };
}

export interface Part {
  name: string;
  value: number;
  rest: boolean;
}

// Los nombres que un grafico pinta cada uno de un color.
const BY_SERIES = new Set(["bar", "area", "line", "stepLine", "stackedArea", "stream", "groupedBar", "stackedBars", "percentBars", "horizontalBar", "radar"]);
export function colored({ node, data, t, locale }: Pick<ChartView, "data" | "node" | "t" | "locale">): string[] {
  if (node.kind === "donut" || node.kind === "rose") return partList({ node, data, t }, 6).filter((part) => !part.rest).map((part) => part.name);
  if (node.kind === "combo") return [roleName(node, "value"), roleName(node, "value2")];
  if (!BY_SERIES.has(node.kind)) return [];
  if (node.columns) return node.columns;
  if (!node.fields?.series) return node.fields?.value ? [node.fields.value] : [];
  return tableOf({ node, data, t, locale }, { by: node.fields.x ? "x" : "category", limit: 1000 }).series.filter((item) => !item.rest).map((item) => item.name);
}

// Que color lleva cada nombre en todo el reporte: el mismo en cada grafico
// donde salga. Un nombre solo no reserva: usa el suyo si otro grafico lo tiene.
export function tonesOf(charts: Pick<ChartView, "data" | "node" | "t" | "locale">[]): Map<string, number> {
  const tones = new Map<string, number>();
  for (const chart of charts) {
    const names = colored(chart);
    if (names.length < 2) continue;
    for (const name of names) if (!tones.has(name)) tones.set(name, tones.size);
  }
  return tones;
}

// Los colores del tema en el orden de las series de este grafico. Dos nombres
// del mismo grafico nunca comparten color.
export function tinted(view: Pick<ChartView, "data" | "node" | "t" | "locale" | "colors">, tones: Map<string, number> | undefined): string[] {
  if (!tones?.size) return view.colors;
  const names = colored(view);
  const free = new Set(view.colors.keys());
  const picked = names.slice(0, view.colors.length).map((name) => {
    const tone = tones.get(name);
    const at = tone === undefined ? -1 : tone % view.colors.length;
    return free.delete(at) ? at : null;
  });
  const order = picked.map((at) => {
    if (at !== null) return at;
    const [next] = free;
    free.delete(next);
    return next;
  });
  return [...order, ...free].map((at) => view.colors[at]);
}

// Las partes positivas de un total, de mayor a menor, y el resto junto.
export function partList(view: Pick<ChartView, "data" | "node" | "t">, limit: number): Part[] {
  const sums = new Map<string, number>();
  for (const record of records(view)) {
    const value = record.number("value");
    if (value !== null) sums.set(record.name("category"), (sums.get(record.name("category")) ?? 0) + value);
  }
  const all = [...sums].map(([name, value]) => ({ name, value, rest: false })).filter((part) => part.value > 0).sort((a, b) => b.value - a.value);
  if (all.length <= limit) return all;
  const kept = all.slice(0, limit - 1);
  return [...kept, { name: view.t("report.othersOf", { count: all.length - kept.length }), value: all.slice(limit - 1).reduce((total, part) => total + part.value, 0), rest: true }];
}

// Como se llama un papel para quien lee: el alias de su columna.
export const roleName = (node: ChartNode, role: ChartRole) => node.fields?.[role] ?? role;

export function quantile(sorted: number[], at: number): number {
  const position = (sorted.length - 1) * at;
  const low = Math.floor(position);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (position - low);
}

export function niceStep(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value || 1));
  return [1, 2, 2.5, 5, 10].map((step) => step * power).find((step) => step >= value - power * 1e-9)!;
}

