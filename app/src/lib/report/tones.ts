// Los colores de los nombres en un reporte entero. Sin echarts.
import type { translate } from "$lib/i18n";
import { tonesOf } from "./charts/shape";
import type { ChartNode } from "./schema";
import type { Surface } from "./surfaces";

export function reportTones({ definition, data }: Pick<Surface, "definition" | "data">, t: typeof translate, locale: string): Map<string, number> {
  const charts = definition.nodes.filter((node): node is ChartNode => node.type === "chart" && !!data[node.dataset]);
  return tonesOf(charts.map((node) => ({ node, data: data[node.dataset], t, locale })));
}
