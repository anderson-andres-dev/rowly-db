// Los que viven sobre dos ejes: tiempo, comparacion y ranking.
import { alpha, amount, axisName, base, categoryAxis, colorOf, compact, cut, gap, gray, grid, inkOn, label, legend, mix, number, percent, ramp, shortNames, signed, timeLabel, tip, tooltip, truncate, valueAxis, wrapped } from "./base";
import { MAX_BARS } from "./catalog";
import { cutTable, niceStep, partList, quantile, records, roleName, tableOf, type Series, type Table } from "./shape";
import type { Builder, ChartView } from "./view";

const blank = (table: { keys: string[]; series: Series[] }) => table.keys.length === 0 || table.series.every((item) => item.values.every((value) => value === null));

const indexOfMax = (values: (number | null)[]) => values.reduce<number>((best, value, index) => (value !== null && (best === -1 || value > values[best]!) ? index : best), -1);
const lastIndex = (values: (number | null)[]) => values.reduce<number>((last, value, index) => (value !== null ? index : last), -1);

const axisTip = (view: ChartView, table: Table, format = (value: number | null) => amount(view, value)) =>
  tooltip(
    view,
    (items: { dataIndex: number; seriesName: string; color: string; seriesIndex: number }[]) => {
      const at = items[0]?.dataIndex;
      if (at === undefined) return "";
      const rows = table.series.map((item, index) => ({ label: table.series.length > 1 ? item.name : "", value: format(item.values[at]), color: table.series.length > 1 ? colorOf(view, index, item.rest) : undefined }));
      return tip(table.long[at], rows);
    },
    "axis",
  );

// Sobre un eje proporcional cada punto lleva su instante.
const placed = (table: Table, at: number, value: number | null) => (table.time ? [table.time[at], value] : value);

function timeAxis(view: ChartView, table: Table, label: Record<string, unknown> = {}) {
  if (!table.time) return null;
  const format = new Intl.DateTimeFormat(view.locale, { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
  return {
    type: "time",
    axisLine: { show: true, lineStyle: { color: view.palette.gridLine } },
    axisTick: { show: false },
    splitLine: { show: false },
    splitNumber: Math.max(2, Math.floor(view.width / 120)),
    axisLabel: { color: view.palette.textSecondary, fontSize: 11, hideOverlap: true, formatter: (time: number) => format.format(time), ...label },
  };
}

// Sin vecinos a los lados: solo el punto se veria.
const isolated = (values: (number | null)[], at: number) => values[at] !== null && (values[at - 1] ?? null) === null && (values[at + 1] ?? null) === null;

// --- Lineas y areas ----------------------------------------------------------
function lines(view: ChartView, step: boolean, area: boolean, stacked: boolean) {
  const table = tableOf(view, { by: "x", limit: stacked ? 120 : 400, proportional: true });
  if (blank(table)) return { note: "empty" as const };
  // En una apilada, el dia con filas cuenta cero en la serie que no esta; el
  // dia sin ninguna corta.
  if (stacked) {
    const present = table.keys.map((_, at) => table.series.some((item) => item.values[at] !== null));
    table.series = table.series.map((item) => ({ ...item, values: item.values.map((value, at) => (present[at] ? (value ?? 0) : null)) }));
  }
  const single = table.series.length === 1;
  const marked = view.month === null ? -1 : table.months.indexOf(view.month);
  const series = table.series.map((item, index) => {
    const color = colorOf(view, index, item.rest);
    const [max, last] = [indexOfMax(item.values), lastIndex(item.values)];
    return {
      id: `s${index}`,
      name: item.name,
      type: "line",
      clip: false,
      symbol: "none",
      symbolSize: 8,
      showSymbol: true,
      step: step ? "end" : false,
      smooth: step ? false : 0.2,
      smoothMonotone: step ? undefined : "x",
      ...(stacked ? { stack: "total", stackStrategy: "all" } : {}),
      lineStyle: stacked ? { width: 0 } : { width: 2, color },
      itemStyle: { color, borderColor: view.palette.surfaceContent, borderWidth: 2 },
      areaStyle: stacked
        ? { color, opacity: 0.85 }
        : area
          ? { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: alpha(color, 0.3) }, { offset: 1, color: alpha(color, 0) }] } }
          : undefined,
      data: item.values.map((value, at) => {
        // Con una sola serie, el maximo y el ultimo se leen sin pasar el raton.
        const shown = single && !stacked && value !== null && (at === max || at === last || at === marked);
        if (!shown) return isolated(item.values, at) ? { value: placed(table, at, value), symbol: "circle", symbolSize: 6 } : placed(table, at, value);
        const edge = at === 0 ? "left" : at === table.keys.length - 1 ? "right" : "center";
        return {
          value: placed(table, at, value),
          symbol: "circle",
          symbolSize: at === marked ? 12 : 8,
          label: label(view, { position: "top", align: edge, fontWeight: 600, formatter: () => number(view, value) }),
        };
      }),
    };
  });
  return {
    ...cutTable(table),
    months: table.months,
    hit: "point" as const,
    option: {
      ...base(view),
      grid: grid({ top: single ? 24 : 36, right: 16 }),
      legend: legend(view, table.series.map((item) => item.name)),
      tooltip: axisTip(view, table),
      xAxis: timeAxis(view, table) ?? categoryAxis(view, table.labels, { boundaryGap: false }, { alignMinLabel: "left", alignMaxLabel: "right" }),
      yAxis: valueAxis(view),
      series,
    },
  };
}

export const line: Builder = (view) => lines(view, false, false, false);
export const stepLine: Builder = (view) => lines(view, true, false, false);
export const area: Builder = (view) => lines(view, false, true, false);
export const stackedArea: Builder = (view) => lines(view, false, true, true);

export const stream: Builder = (view) => {
  const table = tableOf(view, { by: "x", limit: 400 });
  if (blank(table)) return { note: "empty" };
  return {
    ...cutTable(table),
    option: {
      ...base(view),
      color: table.series.map((item, index) => colorOf(view, index, item.rest)),
      legend: legend(view, table.series.map((item) => item.name)),
      tooltip: axisTip(view, table),
      singleAxis: {
        type: "category",
        boundaryGap: false,
        data: table.labels,
        top: 36,
        bottom: 28,
        left: 24,
        right: 24,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: view.palette.textSecondary, fontSize: 11, hideOverlap: true },
        splitLine: { show: false },
      },
      series: [
        {
          type: "themeRiver",
          // Ocupa el alto entre los margenes del eje.
          boundaryGap: ["4%", "4%"],
          label: { show: false },
          itemStyle: gap(view),
          emphasis: { disabled: true },
          data: table.series.flatMap((item) => item.values.map((value, at) => [at, Math.max(0, value ?? 0), item.name])),
        },
      ],
    },
  };
};

export const pulse: Builder = (view) => {
  const table = tableOf(view, { by: "x", limit: 400 });
  if (blank(table)) return { note: "empty" };
  const values = table.series[0].values;
  const last = lastIndex(values);
  const color = view.colors[0];
  return {
    ...cutTable(table),
    months: table.months,
    hit: "point",
    option: {
      ...base(view),
      grid: grid({ top: 28, right: 20, bottom: 4 }),
      tooltip: axisTip(view, { ...table, series: [table.series[0]] }),
      xAxis: categoryAxis(view, table.labels, { boundaryGap: false, axisLine: { show: false } }, { alignMinLabel: "left", alignMaxLabel: "right", interval: Math.max(0, table.keys.length - 2), hideOverlap: false }),
      yAxis: { type: "value", show: false, scale: true },
      series: [
        {
          type: "line", clip: false,
          symbol: "none",
          smooth: 0.2,
          smoothMonotone: "x",
          lineStyle: { width: 2, color },
          data: values.map((value, at) =>
            at === last
              ? { value, symbol: "circle", symbolSize: 10, itemStyle: { color, borderColor: alpha(color, 0.3), borderWidth: 10 }, label: label(view, { position: "top", align: "right", distance: 10, fontSize: 18, fontWeight: 600, formatter: () => number(view, value) }) }
              : isolated(values, at)
                ? { value, symbol: "circle", symbolSize: 6, itemStyle: { color } }
                : value,
          ),
          showSymbol: true,
        },
      ],
    },
  };
};

// --- Barras ------------------------------------------------------------------
// El extremo redondeado es el que lleva el dato.
const rounded = (value: number | null, horizontal: boolean) => {
  const back = (value ?? 0) < 0;
  if (horizontal) return back ? [4, 0, 0, 4] : [0, 4, 4, 0];
  return back ? [0, 0, 4, 4] : [4, 4, 0, 0];
};

type Bars = "plain" | "grouped" | "stacked" | "percent";

function columns(view: ChartView, mode: Bars) {
  const table = tableOf(view, { by: "x", limit: 62, proportional: true });
  if (blank(table)) return { note: "empty" as const };
  const stacked = mode === "stacked" || mode === "percent";
  if (mode === "percent" && table.series.some((item) => item.values.some((value) => (value ?? 0) < 0))) return { note: "negative" as const };
  const totals = table.keys.map((_, at) => table.series.reduce((sum, item) => sum + (item.values[at] ?? 0), 0));
  const single = table.series.length === 1;
  const marked = view.month === null ? -1 : table.months.indexOf(view.month);
  const max = indexOfMax(table.series[0].values);
  const room = view.width / Math.max(1, table.keys.length);
  const series = table.series.map((item, index) => ({
    id: `s${index}`,
    name: item.name,
    type: "bar",
    barMaxWidth: 32,
    barGap: "8%",
    barCategoryGap: table.keys.length > 24 ? "20%" : "34%",
    ...(stacked ? { stack: "total" } : {}),
    itemStyle: { color: colorOf(view, index, item.rest), ...(stacked ? gap(view) : {}) },
    data: item.values.map((value, at) => {
      const top = !stacked || table.series.slice(index + 1).every((other) => !other.values[at]);
      const shown = single && value !== null && (room > 48 || at === max || at === marked);
      return {
        value: placed(table, at, mode === "percent" && value !== null ? (totals[at] ? (value / totals[at]) * 100 : 0) : value),
        itemStyle: { borderRadius: top ? rounded(value, false) : 0, opacity: marked === -1 || at === marked ? 1 : 0.45 },
        label: shown ? label(view, { position: (value ?? 0) < 0 ? "bottom" : "top", formatter: () => number(view, value) }) : { show: false },
      };
    }),
  }));
  const tooltips = axisTip(view, table);
  return {
    ...cutTable(table),
    months: table.months,
    hit: "column" as const,
    option: {
      ...base(view),
      grid: grid({ top: single ? 24 : 36 }),
      legend: legend(view, table.series.map((item) => item.name)),
      tooltip: { ...tooltips, axisPointer: { type: "shadow", shadowStyle: { color: alpha(view.palette.textPrimary, 0.05) } } },
      xAxis: timeAxis(view, table) ?? categoryAxis(view, table.labels, {}, timeLabel(table.labels !== table.keys, room - 8)),
      yAxis: valueAxis(view, mode === "percent" ? { max: 100, interval: 50, axisLabel: { color: view.palette.textSecondary, fontSize: 11, formatter: (value: number) => percent(view, value / 100) } } : {}),
      series,
    },
  };
}

export const bar: Builder = (view) => columns(view, "plain");
export const groupedBar: Builder = (view) => columns(view, "grouped");
export const stackedBars: Builder = (view) => columns(view, "stacked");
export const percentBars: Builder = (view) => columns(view, "percent");

// Los nombres a la izquierda de un ranking: lo que quepa sin comerse el dibujo.
const nameWidth = (view: ChartView) => Math.round(Math.min(180, Math.max(72, view.width * 0.3)));

const ranked = (view: ChartView, names: string[], extra: Record<string, unknown> = {}) => {
  const short = shortNames(names, Math.floor(nameWidth(view) / 6.4));
  const formatter = (name: string, index: number) => short[index] ?? name;
  return categoryAxis(view, names, { inverse: true, axisLine: { show: false }, ...extra }, { width: undefined, overflow: "none", hideOverlap: false, color: view.palette.textPrimary, fontSize: 12, lineHeight: 13, interval: 0, margin: 12, formatter });
};

const hidden = { type: "value", show: false };

// Las que se piden se dibujan; con mas, las mayores, y se dice cuantas hay.
export const horizontalBar: Builder = (view) => {
  const table = tableOf(view, { by: "category", limit: MAX_BARS, drop: true });
  if (blank(table)) return { note: "empty" };
  const single = table.series.length === 1;
  // Si cada fila tiene valor en una sola serie, comparten carril: con uno por
  // serie, la barra saldria corrida respecto a su nombre.
  const shared = !single && table.keys.every((_, at) => table.series.filter((item) => item.values[at]).length <= 1);
  return {
    ...cutTable(table),
    option: {
      ...base(view),
      grid: grid({ top: single ? 4 : 32, right: single ? 56 : 12 }),
      legend: legend(view, table.series.map((item) => item.name)),
      tooltip: axisTip(view, table),
      xAxis: single ? hidden : valueAxis(view),
      yAxis: ranked(view, table.labels),
      series: table.series.map((item, index) => ({
        id: `s${index}`,
        name: item.name,
        type: "bar",
        barMaxWidth: single || shared ? 14 : 10,
        barGap: "25%",
        ...(shared ? { stack: "row" } : {}),
        itemStyle: { color: colorOf(view, index, item.rest) },
        data: item.values.map((value, at) => ({
          value,
          itemStyle: { borderRadius: rounded(value, true) },
          label: single ? label(view, { position: (value ?? 0) < 0 ? "left" : "right", formatter: () => number(view, value) }) : { show: false },
        })),
      })),
    },
  };
};

export const lollipop: Builder = (view) => {
  const table = tableOf(view, { by: "category", limit: 21 });
  if (blank(table)) return { note: "empty" };
  const { values } = table.series[0];
  const color = view.colors[0];
  return {
    option: {
      ...base(view),
      grid: grid({ top: 4, right: 56 }),
      tooltip: axisTip(view, table),
      xAxis: hidden,
      yAxis: ranked(view, table.labels),
      series: [
        { type: "bar", barWidth: 2, silent: true, itemStyle: { color: alpha(color, 0.55) }, data: values },
        {
          type: "scatter",
          symbolSize: 10,
          itemStyle: { color, borderColor: view.palette.surfaceContent, borderWidth: 2, opacity: 1 },
          data: values.map((value) => ({ value, label: label(view, { position: (value ?? 0) < 0 ? "left" : "right", formatter: () => number(view, value) }) })),
        },
      ],
    },
  };
};

// Cuanto llena cada simbolo: tantos como unidades, el ultimo en parte.
export function dots(value: number, unit: number): number[] {
  const whole = value / unit;
  return Array.from({ length: Math.ceil(whole - 1e-9) }, (_, at) => Math.min(1, whole - at));
}

export const pictogram: Builder = (view) => {
  const parts = partList(view, 6);
  if (parts.length === 0) return { note: "empty" };
  const max = parts[0].value;
  const slot = 14;
  const room = Math.max(8, Math.floor((view.width - nameWidth(view) - 80) / slot));
  const unit = Number.isInteger(max) && max <= room ? 1 : niceStep(max / room);
  return {
    option: {
      ...base(view),
      title: { text: `● = ${number(view, unit)}`, right: 0, top: 0, textStyle: { color: view.palette.textSecondary, fontSize: 11, fontWeight: 400 } },
      grid: grid({ top: 24, right: 4 }),
      tooltip: tooltip(view, (item: { dataIndex: number }) => tip(parts[item.dataIndex].name, [{ label: "", value: amount(view, parts[item.dataIndex].value) }])),
      xAxis: { ...hidden, min: 0, max: Math.max(1, view.width - nameWidth(view) - 32) },
      yAxis: ranked(view, parts.map((part) => part.name)),
      series: [
        {
          type: "custom",
          clip: false,
          data: parts.map((part, at) => [part.value, at]),
          encode: { x: -1, y: 1 },
          renderItem: (_: unknown, api: any) => {
            const at = api.value(1) as number;
            const part = parts[at];
            const [zero, y] = api.coord([0, at]);
            const filled = dots(part.value, unit);
            return {
              type: "group",
              children: [
                ...filled.map((share, index) => {
                  const cx = zero + 6 + index * slot;
                  return share >= 1
                    ? { type: "circle", shape: { cx, cy: y, r: 5 }, style: { fill: view.colors[0] } }
                    : { type: "sector", shape: { cx, cy: y, r: 5, r0: 0, startAngle: -Math.PI / 2, endAngle: -Math.PI / 2 + share * 2 * Math.PI, clockwise: true }, style: { fill: view.colors[0] } };
                }),
                { type: "text", style: { text: number(view, part.value), x: zero + filled.length * slot + 6, y, textVerticalAlign: "middle", fill: view.palette.textPrimary, fontSize: 11, fontFamily: view.font } },
              ],
            };
          },
        },
      ],
    },
  };
};

export const divergingBar: Builder = (view) => {
  const opposite = view.node.fields?.value2;
  const merged = new Map<string, [number, number]>();
  for (const record of records(view)) {
    const [right, left] = [record.number("value"), record.number("value2")];
    if (right === null && left === null) continue;
    const sums = merged.get(record.name("category")) ?? [0, 0];
    merged.set(record.name("category"), [sums[0] + (right ?? 0), sums[1] + (left ?? 0)]);
  }
  const all = [...merged].sort(([, a], [, b]) => b[0] - b[1] - (a[0] - a[1]));
  // Los dos extremos: quien esta mas arriba y quien mas abajo.
  const items = all.length > 20 ? [...all.slice(0, 10), ...all.slice(-10)] : all;
  if (items.length === 0) return { note: "empty" };
  const names = items.map(([name]) => name);
  const reach = Math.max(1e-9, ...items.flatMap(([, [right, left]]) => [Math.abs(right), Math.abs(left)]));
  const [up, down] = [view.colors[0], view.colors[3]];
  const data = (values: number[], color: (value: number) => string, show: (value: number) => string) =>
    values.map((value) => ({
      value,
      itemStyle: { color: color(value), borderRadius: rounded(value, true) },
      label: value === 0 ? { show: false } : label(view, { position: value < 0 ? "left" : "right", formatter: () => show(value) }),
    }));
  const series = opposite
    ? [
        { name: roleName(view.node, "value2"), type: "bar", stack: "d", barMaxWidth: 14, itemStyle: { color: down }, data: data(items.map(([, [, left]]) => -Math.abs(left)), () => down, (value) => number(view, -value)) },
        { name: roleName(view.node, "value"), type: "bar", stack: "d", barMaxWidth: 14, itemStyle: { color: up }, data: data(items.map(([, [right]]) => Math.abs(right)), () => up, (value) => number(view, value)) },
      ]
    : [{ name: view.node.label, type: "bar", barMaxWidth: 14, data: data(items.map(([, [value]]) => value), (value) => (value < 0 ? down : up), (value) => signed(view, value)) }];
  const low = !!opposite || items.some(([, [value]]) => value < 0);
  return {
    ...cut(items.length, all.length),
    option: {
      ...base(view),
      grid: grid({ top: opposite ? 32 : 4, right: 8, left: 4 }),
      legend: opposite ? legend(view, series.map((item) => item.name)) : undefined,
      tooltip: tooltip(
        view,
        (found: { dataIndex: number }[]) => {
          const [name, [right, left]] = items[found[0].dataIndex];
          return tip(name, opposite ? [{ label: roleName(view.node, "value"), value: amount(view, right), color: up }, { label: roleName(view.node, "value2"), value: amount(view, left), color: down }] : [{ label: "", value: amount(view, right) }]);
        },
        "axis",
      ),
      // Aire a ambos lados para las cifras.
      xAxis: { ...hidden, min: low ? -reach * 1.25 : 0, max: reach * 1.2 },
      yAxis: ranked(view, names, { axisLine: { show: true, onZero: false, lineStyle: { color: "transparent" } } }),
      series: series.map((item, index) => ({ ...item, ...(index === 0 ? { markLine: { silent: true, animation: false, symbol: "none", label: { show: false }, lineStyle: { color: view.palette.gridLine, type: "solid", width: 1 }, data: [{ xAxis: 0 }] } } : {}) })),
    },
  };
};

export const combo: Builder = (view) => {
  const first = tableOf({ ...view, node: { ...view.node, columns: [roleName(view.node, "value"), roleName(view.node, "value2")] } }, { by: "x", limit: 62, proportional: true });
  if (blank(first)) return { note: "empty" };
  const [bars, against] = first.series;
  const against2 = against ?? bars;
  const table = { ...first, series: [bars, against2] };
  const room = view.width / Math.max(1, table.keys.length);
  const marked = view.month === null ? -1 : table.months.indexOf(view.month);
  return {
    ...cutTable(first),
    months: table.months,
    hit: "column",
    option: {
      ...base(view),
      grid: grid({ top: 36 }),
      legend: legend(view, [bars.name, against2.name]),
      tooltip: axisTip(view, table),
      xAxis: timeAxis(view, table) ?? categoryAxis(view, table.labels, {}, timeLabel(table.labels !== table.keys, room - 8)),
      yAxis: valueAxis(view),
      series: [
        { name: bars.name, type: "bar", barMaxWidth: 28, itemStyle: { color: view.colors[0] }, data: bars.values.map((value, at) => ({ value: placed(table, at, value), itemStyle: { borderRadius: rounded(value, false), opacity: marked === -1 || at === marked ? 1 : 0.45 } })) },
        { name: against2.name, type: "line", clip: false, symbol: "circle", symbolSize: 8, lineStyle: { width: 2, color: view.colors[1] }, itemStyle: { color: view.colors[1], borderColor: view.palette.surfaceContent, borderWidth: 2 }, data: against2.values.map((value, at) => (isolated(against2.values, at) ? { value: placed(table, at, value), symbolSize: 8 } : placed(table, at, value))) },
      ],
    },
  };
};

export const pareto: Builder = (view) => {
  const parts = partList(view, 12);
  if (parts.length === 0) return { note: "empty" };
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  let running = 0;
  const cumulative = parts.map((part) => ((running += part.value) / total) * 100);
  const names = [view.node.label, view.t("charts.cumulative")];
  const room = view.width / parts.length;
  return {
    option: {
      ...base(view),
      grid: grid({ top: 36, right: 16 }),
      legend: legend(view, names),
      tooltip: tooltip(
        view,
        (found: { dataIndex: number }[]) => {
          const at = found[0].dataIndex;
          return tip(parts[at].name, [
            { label: view.node.label, value: `${amount(view, parts[at].value)} (${percent(view, parts[at].value / total, 1)})`, color: view.colors[0] },
            { label: names[1], value: percent(view, cumulative[at] / 100, 1), color: view.colors[2] },
          ]);
        },
        "axis",
      ),
      xAxis: categoryAxis(view, parts.map((part) => part.name), {}, wrapped(room - 10)),
      yAxis: valueAxis(view, { max: 100, interval: 50, axisLabel: { color: view.palette.textSecondary, fontSize: 11, formatter: (value: number) => percent(view, value / 100) } }),
      series: [
        {
          name: names[0],
          type: "bar",
          barMaxWidth: 32,
          itemStyle: { color: view.colors[0] },
          data: parts.map((part) => ({ value: (part.value / total) * 100, itemStyle: { borderRadius: [4, 4, 0, 0], ...(part.rest ? { color: gray(view) } : {}) } })),
        },
        {
          name: names[1],
          type: "line", clip: false,
          symbol: "circle",
          symbolSize: 8,
          lineStyle: { width: 2, color: view.colors[2] },
          itemStyle: { color: view.colors[2], borderColor: view.palette.surfaceContent, borderWidth: 2 },
          data: cumulative,
        },
      ],
    },
  };
};

export const waterfall: Builder = (view) => {
  const all = records(view)
    .filter((record) => record.text("x") !== null && record.number("value") !== null)
    .map((record) => ({ name: record.name("x"), value: record.number("value")! }));
  if (all.length === 0) return { note: "empty" };
  // El total es de todos los pasos: los que no caben van juntos.
  const steps = all.length > 16 ? [...all.slice(0, 15), { name: view.t("report.others"), value: all.slice(15).reduce((total, step) => total + step.value, 0) }] : all;
  let running = 0;
  const blocks = steps.map(({ name, value }) => ({ name, value, from: running, to: (running += value), total: false }));
  blocks.push({ name: view.t("charts.total"), value: running, from: 0, to: running, total: true });
  const axis = tableOf({ ...view, node: { ...view.node, columns: undefined } }, { by: "x", limit: 10_000 });
  const names = blocks.map((block) => axis.labels[axis.keys.indexOf(block.name)] ?? block.name);
  const color = (block: (typeof blocks)[number]) => (block.total ? view.colors[0] : block.value < 0 ? view.palette.danger : view.palette.success);
  const written = (block: (typeof blocks)[number]) => (block.total ? number(view, block.value) : signed(view, block.value));
  const room = view.width / blocks.length;
  return {
    option: {
      ...base(view),
      grid: grid({ top: 28 }),
      tooltip: tooltip(view, (item: { dataIndex: number }) => tip(blocks[item.dataIndex].name, [{ label: "", value: written(blocks[item.dataIndex]) }])),
      xAxis: categoryAxis(view, names, {}, wrapped(room - 6)),
      yAxis: valueAxis(view),
      series: [
        {
          type: "custom",
          data: blocks.map((block, at) => [at, block.from, block.to]),
          encode: { x: 0, y: [1, 2] },
          renderItem: (_: unknown, api: any) => {
            const at = api.value(0) as number;
            const block = blocks[at];
            const [x, from] = api.coord([at, block.from]);
            const [, to] = api.coord([at, block.to]);
            const width = Math.min(40, api.size([1, 0])[0] * 0.62);
            const top = Math.min(from, to);
            const height = Math.max(2, Math.abs(to - from));
            const down = block.to < block.from;
            const next = at < blocks.length - 1 ? api.coord([at + 1, block.to])[0] : null;
            return {
              type: "group",
              children: [
                { type: "rect", shape: { x: x - width / 2, y: top, width, height, r: down ? [0, 0, 4, 4] : [4, 4, 0, 0] }, style: { fill: color(block) } },
                ...(next === null ? [] : [{ type: "line", silent: true, shape: { x1: x + width / 2, y1: to, x2: next - width / 2, y2: to }, style: { stroke: view.palette.controlBorder, lineWidth: 1 } }]),
                { type: "text", silent: true, style: { text: written(block), x, y: down ? top + height + 4 : top - 4, textAlign: "center", textVerticalAlign: down ? "top" : "bottom", fill: view.palette.textPrimary, fontSize: 11, fontFamily: view.font, fontWeight: block.total ? 600 : 400 } },
              ],
            };
          },
        },
      ],
    },
  };
};

export const bullet: Builder = (view) => {
  const all = records(view)
    .filter((record) => record.text("category") !== null && record.number("value") !== null)
    .map((record) => ({ name: record.name("category"), value: record.number("value")!, goal: record.number("goal") }));
  const items = all.slice(0, 10);
  if (items.length === 0) return { note: "empty" };
  const max = Math.max(1e-9, ...items.flatMap((item) => [item.value, item.goal ?? 0]));
  const color = view.colors[0];
  const written = (item: (typeof items)[number]) => (item.goal === null ? number(view, item.value) : `${number(view, item.value)} / ${number(view, item.goal)}`);
  const right = Math.min(150, 16 + Math.max(...items.map((item) => written(item).length)) * 7);
  return {
    ...cut(items.length, all.length),
    option: {
      ...base(view),
      grid: grid({ top: 4, right }),
      tooltip: tooltip(view, (found: { dataIndex: number }) => {
        const item = items[found.dataIndex];
        return tip(item.name, [{ label: roleName(view.node, "value"), value: amount(view, item.value) }, { label: view.t("charts.goal"), value: amount(view, item.goal) }]);
      }),
      xAxis: { ...hidden, min: Math.min(0, ...items.map((item) => item.value)), max },
      yAxis: ranked(view, items.map((item) => item.name)),
      series: [
        {
          type: "custom",
          clip: false,
          data: items.map((item, at) => [item.value, at, item.goal ?? item.value]),
          encode: { x: [0, 2], y: 1 },
          renderItem: (_: unknown, api: any) => {
            const item = items[api.value(1) as number];
            const at = api.value(1) as number;
            const [zero, y] = api.coord([0, at]);
            const [end] = api.coord([item.value, at]);
            const [full] = api.coord([max, at]);
            const goal = item.goal === null ? null : api.coord([item.goal, at])[0];
            const thick = Math.min(20, api.size([0, 1])[1] * 0.6);
            return {
              type: "group",
              children: [
                { type: "rect", shape: { x: zero, y: y - thick / 2, width: full - zero, height: thick, r: 4 }, style: { fill: alpha(view.palette.textPrimary, 0.07) } },
                { type: "rect", shape: { x: Math.min(zero, end), y: y - thick / 4, width: Math.abs(end - zero), height: thick / 2, r: [0, 4, 4, 0] }, style: { fill: color } },
                ...(goal === null ? [] : [{ type: "rect", shape: { x: goal - 1, y: y - thick / 2 - 3, width: 3, height: thick + 6, r: 1 }, style: { fill: view.palette.textPrimary, stroke: view.palette.surfaceContent, lineWidth: 1 } }]),
                { type: "text", silent: true, style: { text: written(item), x: full + 10, y, textVerticalAlign: "middle", fill: view.palette.textPrimary, fontSize: 11, fontFamily: view.font } },
              ],
            };
          },
        },
      ],
    },
  };
};

export const slope: Builder = (view) => {
  const every = records(view)
    .filter((record) => record.text("category") !== null && record.number("value") !== null && record.number("value2") !== null)
    .map((record) => ({ name: record.name("category"), before: record.number("value")!, after: record.number("value2")! }));
  const items = every.slice(0, 10);
  if (items.length === 0) return { note: "empty" };
  const ends = [roleName(view.node, "value"), roleName(view.node, "value2")];
  const side = Math.min(180, Math.max(96, view.width * 0.3));
  // Lo que cabe del nombre junto a su valor.
  const room = Math.max(6, Math.floor((side - 52) / 6.5));
  // El tono dice hacia donde, el signo de la leyenda del extremo lo confirma.
  const color = (item: (typeof items)[number]) => (item.after >= item.before ? view.colors[0] : gray(view));
  const all = items.flatMap((item) => [item.before, item.after]);
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const air = (high - low || Math.abs(high) || 1) * 0.04;
  const [top, bottom] = [28, 12];
  const pixel = (value: number) => top + ((high + air - value) / (high - low + 2 * air)) * (view.height - top - bottom);
  const before = apart(items.map((item) => pixel(item.before)), 14, top, view.height - 6);
  const after = apart(items.map((item) => pixel(item.after)), 14, top, view.height - 6);
  return {
    ...cut(items.length, every.length),
    option: {
      ...base(view),
      grid: { left: side, right: side, top, bottom },
      tooltip: tooltip(view, (found: { seriesIndex: number }) => {
        const item = items[found.seriesIndex];
        return tip(item.name, [{ label: ends[0], value: amount(view, item.before) }, { label: ends[1], value: amount(view, item.after) }]);
      }),
      xAxis: { type: "category", data: ends, position: "top", boundaryGap: false, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: view.palette.textSecondary, fontSize: 11, alignMinLabel: "right", alignMaxLabel: "left", interval: 0 }, splitLine: { show: true, lineStyle: { color: view.palette.gridLine } } },
      yAxis: { type: "value", show: false, min: low - air, max: high + air },
      series: items.map((item, index) => ({
        id: `s${index}`,
        name: item.name,
        type: "line",
        symbol: "circle",
        symbolSize: 8,
        clip: false,
        lineStyle: { width: 2, color: color(item) },
        itemStyle: { color: color(item) },
        data: [
          { value: item.before, label: label(view, { position: "left", offset: [0, before[index] - pixel(item.before)], color: view.palette.textSecondary, formatter: () => `${truncate(item.name, room)}  ${number(view, item.before)}` }) },
          { value: item.after, label: label(view, { position: "right", offset: [0, after[index] - pixel(item.after)], formatter: () => `${number(view, item.after)}  ${truncate(item.name, room)}` }) },
        ],
      })),
    },
  };
};

// Separa posiciones verticales a `gap` como minimo, sin salir de la caja y
// sin cambiar su orden.
export function apart(positions: number[], gap: number, from: number, to: number): number[] {
  const order = positions.map((_, index) => index).sort((a, b) => positions[a] - positions[b]);
  const result = [...positions];
  order.forEach((index, at) => (result[index] = Math.max(result[index], at === 0 ? from : result[order[at - 1]] + gap)));
  [...order].reverse().forEach((index, at, back) => (result[index] = Math.min(result[index], at === 0 ? to : result[back[at - 1]] - gap)));
  return result;
}

export const bump: Builder = (view) => {
  const table = tableOf(view, { by: "x", limit: 60 });
  if (blank(table)) return { note: "empty" };
  const series = table.series.filter((item) => !item.rest);
  const ranks = series.map((item) =>
    item.values.map((value, at) => (value === null ? null : 1 + series.filter((other) => (other.values[at] ?? -Infinity) > value).length)),
  );
  const side = Math.min(150, Math.max(80, view.width * 0.18));
  return {
    ...cutTable(table),
    option: {
      ...base(view),
      grid: { left: 48, right: side, top: 12, bottom: 24 },
      tooltip: tooltip(
        view,
        (found: { dataIndex: number }[]) => {
          const at = found[0].dataIndex;
          const rows = series.map((item, index) => ({ rank: ranks[index][at], item, index })).filter((row) => row.rank !== null).sort((a, b) => a.rank! - b.rank!);
          return tip(table.long[at], rows.map(({ rank, item, index }) => ({ label: `${rank}. ${item.name}`, value: amount(view, item.values[at]), color: colorOf(view, index) })));
        },
        "axis",
      ),
      xAxis: categoryAxis(view, table.labels, { boundaryGap: false, axisLine: { show: false } }),
      yAxis: { type: "value", inverse: true, min: 1, max: Math.max(2, series.length), interval: 1, axisLine: { show: false }, axisTick: { show: false }, splitLine: { lineStyle: { color: view.palette.gridLine } }, axisLabel: { color: view.palette.textSecondary, fontSize: 11, margin: 14 } },
      series: series.map((item, index) => ({
        id: `s${index}`,
        name: item.name,
        type: "line",
        clip: false,
        symbol: "circle",
        symbolSize: 10,
        smooth: 0.15,
        smoothMonotone: "x",
        lineStyle: { width: 2.5, color: colorOf(view, index) },
        itemStyle: { color: colorOf(view, index), borderColor: view.palette.surfaceContent, borderWidth: 2 },
        endLabel: label(view, { distance: 10, formatter: () => truncate(item.name, 16) }),
        data: ranks[index],
      })),
    },
  };
};

// --- Relacion y distribucion -------------------------------------------------
function points(view: ChartView, bubble: boolean) {
  const limit = bubble ? 200 : 500;
  const found = records(view)
    .map((record) => ({ x: record.number("x"), y: record.number("y"), size: record.number("size"), name: record.text("category"), group: view.node.fields?.series ? record.name("series") : "" }))
    .filter((point) => point.x !== null && point.y !== null && (!bubble || (point.size ?? 0) > 0));
  const all = found.slice(0, limit);
  if (all.length === 0) return { note: "empty" as const };
  const groups = [...new Set(all.map((point) => point.group))].sort((a, b) => a.localeCompare(b, view.locale, { numeric: true }));
  const heavy = [...groups].sort((a, b) => all.filter((point) => point.group === b).length - all.filter((point) => point.group === a).length).slice(0, groups.length > 6 ? 5 : 6);
  const shown = [...groups.filter((group) => heavy.includes(group)), ...(groups.length > 6 ? [null] : [])];
  const others = view.t("report.others");
  const biggest = Math.max(...all.map((point) => point.size ?? 0), 1e-9);
  const many = shown.length > 1;
  const names = shown.map((group) => group ?? others);
  const series = shown.map((group, index) => {
    const mine = all.filter((point) => (group === null ? !heavy.includes(point.group) : point.group === group));
    const color = colorOf(view, index, group === null);
    return {
      id: `s${index}`,
      name: many ? names[index] : view.node.label,
      type: "scatter",
      symbolSize: bubble ? (value: number[]) => 8 + 36 * Math.sqrt(value[2] / biggest) : all.length > 150 ? 7 : 10,
      itemStyle: { color: bubble || all.length > 60 ? alpha(color, 0.65) : color, borderColor: view.palette.surfaceContent, borderWidth: 1.5, opacity: 1 },
      data: mine.map((point) => ({
        value: [point.x, point.y, point.size],
        name: point.name ?? "",
        label: all.length <= 12 && point.name ? label(view, { position: "top", color: view.palette.textSecondary, formatter: () => truncate(point.name!, 16) }) : { show: false },
      })),
      labelLayout: { hideOverlap: true },
    };
  });
  return {
    ...cut(all.length, found.length),
    option: {
      ...base(view),
      grid: grid({ top: many ? 56 : 32, right: 20, bottom: 22 }),
      legend: legend(view, names),
      tooltip: tooltip(view, (item: { name: string; value: number[]; seriesName: string }) =>
        tip(item.name || (many ? item.seriesName : ""), [
          { label: roleName(view.node, "x"), value: number(view, item.value[0]) },
          { label: roleName(view.node, "y"), value: number(view, item.value[1]) },
          ...(bubble ? [{ label: roleName(view.node, "size"), value: number(view, item.value[2]) }] : []),
        ]),
      ),
      xAxis: valueAxis(view, { scale: true, ...axisName(view, roleName(view.node, "x"), { nameLocation: "middle", nameGap: 26, nameTextStyle: { color: view.palette.textSecondary, fontSize: 11 } }) }),
      yAxis: valueAxis(view, { scale: true, ...axisName(view, roleName(view.node, "y")) }),
      series,
    },
  };
}

export const scatter: Builder = (view) => points(view, false);
export const bubble: Builder = (view) => points(view, true);

export const histogram: Builder = (view) => {
  const rows = records(view);
  let buckets: { name: string; count: number }[];
  if (view.node.fields?.x) {
    buckets = rows.filter((record) => record.text("x") !== null).map((record) => ({ name: record.name("x"), count: record.number("value") ?? 0 }));
  } else {
    const values = rows.map((record) => record.number("value")).filter((value): value is number => value !== null);
    if (values.length === 0) return { note: "empty" };
    const [low, high] = [values.reduce((a, b) => Math.min(a, b)), values.reduce((a, b) => Math.max(a, b))];
    const step = niceStep((high - low) / Math.min(20, Math.max(5, Math.ceil(Math.sqrt(values.length)))) || 1);
    const start = Math.floor(low / step) * step;
    const count = Math.max(1, Math.floor((high - start) / step) + 1);
    buckets = Array.from({ length: count }, (_, index) => ({ name: number(view, start + index * step), count: 0 }));
    for (const value of values) buckets[Math.min(count - 1, Math.floor((value - start) / step))].count++;
  }
  if (buckets.length === 0) return { note: "empty" };
  return {
    option: {
      ...base(view),
      grid: grid({ top: 16 }),
      tooltip: tooltip(
        view,
        (found: { dataIndex: number }[]) => {
          const at = found[0].dataIndex;
          const next = buckets[at + 1]?.name;
          return tip(view.node.fields?.x || !next ? buckets[at].name : `${buckets[at].name} – ${next}`, [{ label: "", value: number(view, buckets[at].count) }]);
        },
        "axis",
      ),
      xAxis: categoryAxis(view, buckets.map((bucket) => bucket.name)),
      yAxis: valueAxis(view, { minInterval: 1 }),
      series: [{ type: "bar", barCategoryGap: "0%", itemStyle: { color: view.colors[0], borderRadius: [4, 4, 0, 0], ...gap(view) }, data: buckets.map((bucket) => bucket.count) }],
    },
  };
};

export const boxplot: Builder = (view) => {
  const groups = new Map<string, number[]>();
  for (const record of records(view)) {
    const value = record.number("value");
    if (value === null || record.text("category") === null) continue;
    const name = record.name("category");
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(value);
  }
  const all = [...groups.keys()];
  const names = all.slice(0, 12);
  if (names.length === 0) return { note: "empty" };
  const outliers: [number, number][] = [];
  const boxes = names.map((name, at) => {
    const sorted = groups.get(name)!.sort((a, b) => a - b);
    const [q1, median, q3] = [0.25, 0.5, 0.75].map((share) => quantile(sorted, share));
    const reach = (q3 - q1) * 1.5;
    const inside = sorted.filter((value) => value >= q1 - reach && value <= q3 + reach);
    for (const value of sorted) if (value < q1 - reach || value > q3 + reach) outliers.push([at, value]);
    return [inside[0], q1, median, q3, inside.at(-1)!];
  });
  const color = view.colors[0];
  return {
    ...cut(names.length, all.length),
    option: {
      ...base(view),
      grid: grid({ top: 16 }),
      tooltip: tooltip(view, (item: { dataIndex: number; seriesType: string; value: number[] }) => {
        if (item.seriesType === "scatter") return tip(names[item.value[0]], [{ label: "", value: amount(view, item.value[1]) }]);
        const [low, q1, median, q3, high] = boxes[item.dataIndex];
        return tip(names[item.dataIndex], [
          { label: view.t("charts.max"), value: amount(view, high) },
          { label: "75 %", value: amount(view, q3) },
          { label: view.t("charts.median"), value: amount(view, median) },
          { label: "25 %", value: amount(view, q1) },
          { label: view.t("charts.min"), value: amount(view, low) },
        ]);
      }),
      xAxis: categoryAxis(view, names, {}, wrapped(view.width / names.length - 12)),
      yAxis: valueAxis(view, { scale: true }),
      series: [
        { type: "boxplot", boxWidth: [8, 32], itemStyle: { color: alpha(color, 0.28), borderColor: color, borderWidth: 2 }, data: boxes },
        { type: "scatter", symbolSize: 7, itemStyle: { color: view.palette.surfaceContent, borderColor: color, borderWidth: 1.5 }, data: outliers },
      ],
    },
  };
};

export const errorRange: Builder = (view) => {
  const all = records(view)
    .filter((record) => record.text("category") !== null && record.number("value") !== null)
    .map((record) => ({ name: record.name("category"), value: record.number("value")!, low: record.number("low") ?? record.number("value")!, high: record.number("high") ?? record.number("value")! }));
  const items = all.slice(0, 16);
  if (items.length === 0) return { note: "empty" };
  const color = view.colors[0];
  return {
    ...cut(items.length, all.length),
    option: {
      ...base(view),
      grid: grid({ top: 16 }),
      tooltip: tooltip(view, (found: { dataIndex: number }) => {
        const item = items[found.dataIndex];
        return tip(item.name, (["high", "value", "low"] as const).map((role) => ({ label: roleName(view.node, role), value: amount(view, item[role]) })));
      }),
      xAxis: categoryAxis(view, items.map((item) => item.name), {}, wrapped(view.width / items.length - 12)),
      yAxis: valueAxis(view, { scale: true }),
      series: [
        {
          type: "custom",
          data: items.map((item, at) => [at, item.value, item.low, item.high]),
          encode: { x: 0, y: [1, 2, 3] },
          renderItem: (_: unknown, api: any) => {
            const at = api.value(0) as number;
            const item = items[at];
            const [x, mid] = api.coord([at, item.value]);
            const [, low] = api.coord([at, item.low]);
            const [, high] = api.coord([at, item.high]);
            const stroke = { stroke: alpha(color, 0.6), lineWidth: 2, lineCap: "round" };
            return {
              type: "group",
              children: [
                { type: "line", shape: { x1: x, y1: low, x2: x, y2: high }, style: stroke },
                { type: "line", shape: { x1: x - 6, y1: low, x2: x + 6, y2: low }, style: stroke },
                { type: "line", shape: { x1: x - 6, y1: high, x2: x + 6, y2: high }, style: stroke },
                { type: "circle", shape: { cx: x, cy: mid, r: 5 }, style: { fill: color, stroke: view.palette.surfaceContent, lineWidth: 2 } },
                ...(view.width / items.length > 56 ? [{ type: "text", silent: true, style: { text: number(view, item.value), x: x + 9, y: mid, textVerticalAlign: "middle", fill: view.palette.textPrimary, fontSize: 11, fontFamily: view.font } }] : []),
              ],
            };
          },
        },
      ],
    },
  };
};

export const candlestick: Builder = (view) => {
  const all = records(view)
    .map((record) => ({ x: record.text("x"), open: record.number("open"), high: record.number("high"), low: record.number("low"), close: record.number("close") }))
    .filter((row) => row.x !== null && row.open !== null && row.high !== null && row.low !== null && row.close !== null);
  const rows = all.slice(-90);
  if (rows.length === 0) return { note: "empty" };
  const axis = tableOf({ ...view, node: { ...view.node, columns: undefined, fields: { x: view.node.fields?.x } } }, { by: "x", limit: 10_000 });
  const at = new Map(axis.keys.map((key, index) => [key, index]));
  const labels = rows.map((row) => axis.labels[at.get(row.x!.trim())!] ?? row.x!);
  const long = rows.map((row) => axis.long[at.get(row.x!.trim())!] ?? row.x!);
  const { success, danger, surfaceContent } = view.palette;
  return {
    ...cut(rows.length, all.length),
    months: rows.map((row) => axis.months[at.get(row.x!.trim())!] ?? null),
    hit: "column",
    option: {
      ...base(view),
      grid: grid({ top: 16 }),
      tooltip: tooltip(
        view,
        (found: { dataIndex: number }[]) => {
          const row = rows[found[0].dataIndex];
          const change = row.close! - row.open!;
          return tip(long[found[0].dataIndex], [
            ...(["open", "high", "low", "close"] as const).map((role) => ({ label: roleName(view.node, role), value: amount(view, row[role]) })),
            { label: "", value: `${change < 0 ? "▼" : "▲"} ${signed(view, change)}` },
          ]);
        },
        "axis",
      ),
      xAxis: categoryAxis(view, labels),
      yAxis: valueAxis(view, { scale: true }),
      series: [
        {
          type: "candlestick",
          barMaxWidth: 14,
          // Sube: hueca. Baja: llena. Se distingue sin el color.
          itemStyle: { color: surfaceContent, borderColor: success, color0: danger, borderColor0: danger, borderWidth: 1.5 },
          data: rows.map((row) => [row.open, row.close, row.low, row.high]),
        },
      ],
    },
  };
};

export const heatmap: Builder = (view) => {
  const rows = records(view).filter((record) => record.text("x") !== null && record.text("y") !== null && record.number("value") !== null);
  if (rows.length === 0) return { note: "empty" };
  // Numeros (horas) en orden; lo demas, como lo mando el SQL.
  const order = (names: string[]) => (names.every((name) => !Number.isNaN(Number(name))) ? names.sort((a, b) => Number(a) - Number(b)) : names);
  const [columns, lines] = [order([...new Set(rows.map((record) => record.name("x")))]), order([...new Set(rows.map((record) => record.name("y")))])];
  const [across, down] = [columns.slice(0, 40), lines.slice(0, 20)];
  const sums = new Map<string, [number, number, number]>();
  for (const record of rows) {
    const [x, y] = [across.indexOf(record.name("x")), down.indexOf(record.name("y"))];
    if (x === -1 || y === -1) continue;
    const cell = sums.get(`${x}:${y}`) ?? [x, y, 0];
    cell[2] += record.number("value")!;
    sums.set(`${x}:${y}`, cell);
  }
  const cells = [...sums.values()];
  if (cells.length === 0) return { note: "empty" };
  const axis = tableOf({ ...view, node: { ...view.node, columns: undefined, fields: { x: view.node.fields?.x } } }, { by: "x", limit: 10_000 });
  const xLabels = across.map((key) => axis.labels[axis.keys.indexOf(key)] ?? key);
  const scale = heatScale(view, cells.map((cell) => cell[2]));
  const room = (view.width - 96) / across.length;
  return {
    ...cut(across.length * down.length, columns.length * lines.length),
    option: {
      ...base(view),
      grid: grid({ top: 4, right: 4 }),
      tooltip: tooltip(view, (item: { value: number[] }) => tip(`${down[item.value[1]]}, ${xLabels[item.value[0]]}`, [{ label: "", value: amount(view, item.value[2]) }])),
      xAxis: categoryAxis(view, xLabels, { axisLine: { show: false }, splitArea: { show: false } }),
      yAxis: categoryAxis(view, down, { inverse: true, axisLine: { show: false } }, { interval: 0, width: nameWidth(view), margin: 10 }),
      visualMap: { show: false, type: "continuous", dimension: 3, min: scale.min, max: scale.max, inRange: { color: scale.colors } },
      series: [
        {
          type: "heatmap",
          itemStyle: { ...gap(view), borderRadius: 3 },
          emphasis: { itemStyle: { borderColor: view.palette.textPrimary } },
          data: cells.map((cell) => ({
            value: [...cell, scale.clamp(cell[2])],
            label: room > 38 && down.length <= 12 ? label(view, { color: scale.ink(cell[2]), formatter: () => compact(view)(cell[2]) }) : { show: false },
          })),
        },
      ],
    },
  };
};

// Un valor muy por encima del resto aplastaria la escala: el tope queda donde
// terminan los demas (cerca de Tukey) y lo que pase pinta como el tope.
export function scaleCap(values: number[]): number {
  const sorted = values.map(Math.abs).sort((a, b) => a - b);
  const max = sorted.at(-1) ?? 0;
  if (sorted.length < 5) return max;
  const [q1, q3] = [quantile(sorted, 0.25), quantile(sorted, 0.75)];
  const fence = q3 > q1 ? q3 + 1.5 * (q3 - q1) : quantile(sorted, 0.95);
  return fence > 0 && max > fence * 1.25 ? fence : max;
}

// De un tono; con negativos, dos tonos y gris en el cero.
export function heatScale(view: ChartView, values: number[]) {
  const [low, high] = [values.reduce((a, b) => Math.min(a, b)), values.reduce((a, b) => Math.max(a, b))];
  const cap = scaleCap(values);
  const clamp = (value: number) => Math.max(-cap, Math.min(cap, value));
  if (low >= 0) {
    const top = cap || 1;
    const colors = [ramp(view, 0), ramp(view, 0.5), ramp(view, 1)];
    return { min: 0, max: top, capped: high > cap, clamp, colors, ink: (value: number) => inkOn(view, ramp(view, clamp(value) / top)) };
  }
  const reach = cap || 1;
  const middle = mix(view.palette.surfaceContent, view.palette.textSecondary, 0.18);
  const colors = [view.colors[3], middle, view.colors[0]];
  return { min: -reach, max: reach, capped: high > cap || -low > cap, clamp, colors, ink: (value: number) => inkOn(view, mix(middle, value < 0 ? colors[0] : colors[2], Math.abs(clamp(value)) / reach)) };
}
