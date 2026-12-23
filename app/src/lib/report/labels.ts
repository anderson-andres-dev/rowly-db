// Los rotulos de un reporte, iguales en pantalla y exportado.
import type { translate } from "$lib/i18n";
import type { Dataset } from "./data";
import { monthName, shiftMonth } from "./periods";
import type { Parameter } from "./schema";
import { monthParameter, type Surface } from "./surfaces";

type Text = typeof translate;

// Los numeros de un reporte: enteros a partir de mil, con decimales si no.
// Siempre con separador: el español no lo pone en 1954 y si en 13.559.
export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { useGrouping: "always", maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2 }).format(value);
}

export const withUnit = (label: string, unit?: string) => (unit ? `${label} (${unit})` : label);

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

// La variacion de la cifra contra el mes anterior, de 0 a 1.
export function variation(value: number | null, before: number | null): number | null {
  return value === null || before === null || before <= 0 ? null : value / before - 1;
}

export function variationText(change: number, month: string, t: Text, locale: string): string {
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(Math.abs(change));
  return t("report.versus", { change: `${change < 0 ? "▼" : "▲"} ${percent}`, month: monthName(shiftMonth(month, -1), locale, "short") });
}
