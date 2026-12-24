// Lo mismo que se ve, en palabras, para quien no lo ve. Sin echarts.
import { column, monthOf, numeric, type Dataset } from "../data";
import { formatNumber } from "../labels";
import { monthName } from "../periods";
import type { ChartNode } from "../schema";

const MAX_SPOKEN = 36;

export function describeChart(node: ChartNode, data: Dataset, label: string, locale: string): string {
  const names = [...Object.entries(node.fields ?? {}).flatMap(([role, name]) => (role === "geometry" ? [] : [name])), ...(node.columns ?? [])];
  const at = names.map((name) => column(data, name)).filter((index) => index !== -1);
  const months = new Set(data.rows.flatMap((row) => at.map((index) => monthOf(row[index] ?? "")).filter((month) => month !== null)));
  const years = new Set([...months].map((month) => month!.slice(0, 4))).size > 1;
  const say = (value: string | null) => {
    if (value === null) return "–";
    const month = monthOf(value);
    if (month) return monthName(month, locale, "long", years);
    const number = numeric(value);
    return number === null ? value : formatNumber(number, locale);
  };
  const spoken = data.rows.slice(0, MAX_SPOKEN).map((row) => at.map((index) => say(row[index])).join(" "));
  return `${label}: ${spoken.join(", ")}`;
}
