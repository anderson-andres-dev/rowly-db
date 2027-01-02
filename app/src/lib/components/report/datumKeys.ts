import type { Built } from "$lib/report/charts/view";

export function datumKey(event: KeyboardEvent, index: number, count: number, move: (index: number) => void, pick: () => void) {
  if (!count || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  const next = event.key === "Home" ? 0 : event.key === "End" ? count - 1 : step ? (index + step + count) % count : null;
  if (next === null && event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  event.stopPropagation();
  if (next !== null) move(next);
  else if (!event.repeat) pick();
}

interface ChartDatum {
  name: string;
  value: unknown;
  month?: string;
}

interface DatumOption {
  name?: string;
  value?: unknown;
  children?: unknown[];
}

interface AxisOption {
  type?: string;
  data?: unknown[];
}

interface SeriesOption {
  type?: string;
  encode?: { x?: number | number[]; y?: number | number[] };
  silent?: boolean;
  data?: unknown[];
  links?: { id?: string; source: string; target: string; value?: number }[];
}

// Recorre las series dibujadas, con sus nombres y los meses seleccionables.
export function chartData(built: Partial<Built>, pickMonths: boolean): ChartDatum[] {
  const option = built.option as {
    xAxis?: AxisOption;
    yAxis?: AxisOption;
    angleAxis?: AxisOption;
    series?: SeriesOption[];
  } | undefined;
  const axis = [option?.xAxis, option?.yAxis, option?.angleAxis].find((axis) => axis?.type === "category");
  const result: ChartDatum[] = [];
  const months = new Set<string>();

  for (const series of option?.series ?? []) {
    if (series.silent) continue;
    const axisDimension = axis === option?.yAxis ? series.encode?.y ?? 1 : series.encode?.x ?? 0;
    const dimension = Array.isArray(axisDimension) ? axisDimension[0] : axisDimension;
    const visit = (raw: unknown, index: number, useAxis = true) => {
      const item = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as DatumOption : null;
      const value = item ? item.value : raw;
      const coords = Array.isArray(value) ? value : null;
      const indexed = series.type === "custom" || series.type === "heatmap" || series.type === "themeRiver";
      const coord = indexed ? coords?.[dimension] : null;
      const category = useAxis ? axis?.data?.[typeof coord === "number" ? coord : index] : undefined;
      const specialName = series.type === "themeRiver" ? coords?.[2] : series.type === "heatmap" && !axis ? coords?.[0] : null;
      const axisName = typeof category === "string" ? category.trim() : "";
      const name = item?.name?.trim() || axisName || (typeof specialName === "string" ? specialName : "");
      const shown = series.type === "heatmap" ? coords?.[axis ? 2 : 1] :
        series.type === "themeRiver" || option?.xAxis?.type === "time" && coords?.length === 2 ? coords?.[1] : value;
      const month = useAxis && pickMonths ? built.months?.[index] : null;
      if (month && value != null && (!coords || coords[1] != null)) {
        if (!months.has(month)) {
          months.add(month);
          result.push({ name: name || month, value: shown, month });
        }
      } else if (name && (value != null || !useAxis || !axis)) {
        result.push({ name, value: shown });
      }
      item?.children?.forEach((child, at) => visit(child, at, false));
    };
    series.data?.forEach((item, index) => visit(item, index));
    for (const link of series.links ?? []) {
      result.push({ name: link.id ?? `${link.source} > ${link.target}`, value: link.value });
    }
  }
  return result;
}
