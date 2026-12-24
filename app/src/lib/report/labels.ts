// Los rotulos de un reporte, iguales en pantalla y exportado.
import type { translate } from "$lib/i18n";
import type { Dataset } from "./data";
import { monthName, shiftMonth } from "./periods";
import type { Parameter } from "./schema";
import { monthParameter, type Surface } from "./surfaces";

type Text = typeof translate;

const decimals = (value: number) => (Number.isInteger(value) ? 0 : Number(value.toFixed(1)) === Number(value.toFixed(2)) ? 1 : 2);

// Los numeros de un reporte: enteros a partir de mil, con decimales si no.
// Siempre con separador: el español no lo pone en 1954 y si en 13.559.
// `among`: las de su lista, para que todas lleven los mismos decimales.
export function formatNumber(value: number, locale: string, among?: readonly number[]): string {
  if (among) {
    const digits = among.some((item) => Math.abs(item) >= 1000) ? 0 : Math.max(0, ...among.map(decimals));
    return new Intl.NumberFormat(locale, { useGrouping: "always", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  }
  return new Intl.NumberFormat(locale, { useGrouping: "always", maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2 }).format(value);
}

// Una moneda o un porcentaje van pegados a la cifra; lo demas, en el rotulo.
const isSign = (unit?: string) => unit !== undefined && /^(?:\p{Sc}|[A-Z]{1,3}\p{Sc}|%)$/u.test(unit.trim());
export const labelUnit = (label: string, unit?: string) => (isSign(unit) ? label : withUnit(label, unit));
export function valueUnit(text: string, unit?: string): string {
  if (!isSign(unit)) return text;
  return unit!.trim() === "%" ? `${text}\u00a0%` : `${unit!.trim()}${text}`;
}

export const withUnit = (label: string, unit?: string) => (unit ? `${label} (${unit})` : label);

// Lo que se lee al señalar un dato: con sus decimales, tambien pasado mil.
export const exactNumber = (value: number, locale: string) => new Intl.NumberFormat(locale, { useGrouping: "always", maximumFractionDigits: 2 }).format(value);

// Cuantas filas llegaron, si no fueron todas.
export function rowsNote(data: Dataset | undefined, t: Text, locale: string): string {
  if (!data?.truncated) return "";
  const count = formatNumber(data.rows.length, locale);
  return data.total === null ? t("report.partFirst", { count }) : t("report.partOf", { count, total: formatNumber(data.total, locale) });
}

// Lo que se suma o se ordena con filas de menos lo dice donde se lee.
export function rowsLabel(label: string, data: Dataset | undefined, t: Text, locale: string): string {
  const note = rowsNote(data, t, locale);
  return note ? `${label}, ${note}` : label;
}

const spansYears = (surface: Surface) => {
  const month = monthParameter(surface.definition);
  return !!month && month.from.slice(0, 4) !== month.to.slice(0, 4);
};

export function valueName(surface: Surface, parameter: Parameter, value: string | null, locale: string, style: "long" | "inline" = "long"): string {
  if (value === null) return parameter.label;
  return parameter.type === "month" ? monthName(value, locale, style, spansYears(surface)) : value;
}

// La cifra contra la del mes anterior: en porcentaje, o en puntos si ya es un
// porcentaje. null, no hay con que comparar.
export function variation(value: number | null, before: number | null, unit: string | undefined, month: string, t: Text, locale: string): { text: string; tone: "up" | "down" | "same" } | null {
  if (value === null || before === null || before <= 0) return null;
  const points = unit?.trim() === "%";
  const change = points ? value - before : (value / before - 1) * 100;
  const size = Math.abs(change);
  // Menos de uno se dice con su decimal: «0 %» no diria si subio.
  const digits = size < 1 || points ? 1 : 0;
  const amount = new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(size);
  const last = monthName(shiftMonth(month, -1), locale, "shortInline");
  if (Number(size.toFixed(digits)) === 0) return { text: t("report.sameAs", { month: last }), tone: "same" };
  const shown = points ? t("report.points", { count: amount }) : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: digits }).format(size / 100);
  return { text: t("report.versus", { change: `${change < 0 ? "▼" : "▲"} ${shown}`, month: last }), tone: change < 0 ? "down" : "up" };
}
