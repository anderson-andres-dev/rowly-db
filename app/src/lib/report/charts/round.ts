// Los redondos: partes de un total, avance, perfiles y ejes paralelos.
import { column, numeric } from "../data";
import { alpha, amount, base, colorOf, compact, cut, gap, label, legend, number, percent, ramp, shortNames, tip, tooltip, truncate } from "./base";
import { cutTable, niceStep, partList, records, roleName, tableOf } from "./shape";
import type { Builder, ChartView } from "./view";

function pie(view: ChartView, rose: boolean) {
  const parts = partList(view, 6);
  if (parts.length === 0) return { note: "empty" as const };
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  // Angosto: los nombres van a la leyenda y los sectores solo dicen cuanto.
  const narrow = view.width < 420;
  // La leyenda entera, en las filas que pida: sin paginas.
  const footer = narrow ? 18 * Math.ceil(parts.reduce((sum, part) => sum + Math.min(28, part.name.length) * 6.5 + 36, 0) / view.width) + 12 : 0;
  const radius = Math.min(view.width * (narrow ? 0.4 : 0.22), (view.height - footer - (narrow ? 12 : 48)) / 2);
  const middle = (view.height - footer) / 2;
  const center = ["50%", middle];
  // Dos lineas de nombre, la segunda con su porcentaje.
  const names = shortNames(parts.map((part) => part.name), narrow ? 14 : Math.max(8, Math.min(20, Math.floor((view.width / 2 - radius - 36) / 6) - 5)));
  const keyed = new Map(parts.map((part, index) => [part.name, names[index].replace("\n", " ").replace(" …", "…")]));
  return {
    option: {
      ...base(view),
      tooltip: tooltip(view, (item: { dataIndex: number }) =>
        tip(parts[item.dataIndex].name, [{ label: "", value: `${amount(view, parts[item.dataIndex].value)} (${percent(view, parts[item.dataIndex].value / total, 1)})` }]),
      ),
      legend: narrow ? { ...legend(view, parts.map((part) => part.name)), type: "plain", top: "bottom", left: "center", right: undefined, width: view.width, itemGap: 12, formatter: (name: string) => keyed.get(name) ?? name } : undefined,
      ...(rose
        ? {}
        : {
            title: {
              text: number(view, total),
              subtext: view.t("charts.total"),
              left: "50%",
              top: middle - 20,
              textAlign: "center",
              itemGap: 2,
              textStyle: { color: view.palette.textPrimary, fontSize: Math.max(14, Math.min(22, radius * 0.24)), fontWeight: 600 },
              subtextStyle: { color: view.palette.textSecondary, fontSize: 11 },
            },
          }),
      series: [
        {
          type: "pie",
          radius: rose ? [radius * 0.24, radius] : [radius * 0.7, radius],
          center,
          roseType: rose ? "radius" : undefined,
          percentPrecision: 1,
          avoidLabelOverlap: true,
          minAngle: 4,
          itemStyle: { ...gap(view), borderRadius: 4 },
          emphasis: { scale: false },
          label: narrow
            ? { show: false }
            : label(view, {
                position: "outside",
                color: view.palette.textSecondary,
                lineHeight: 14,
                overflow: "none",
                formatter: (item: { dataIndex: number }) => `${names[item.dataIndex]}  ${percent(view, parts[item.dataIndex].value / total)}`,
              }),
          labelLine: narrow ? { show: false } : { length: 8, length2: 10, lineStyle: { color: view.palette.controlBorder } },
          data: parts.map((part, index) => ({ name: part.name, value: part.value, itemStyle: { color: colorOf(view, index, part.rest) } })),
        },
      ],
    },
  };
}

export const donut: Builder = (view) => pie(view, false);
export const rose: Builder = (view) => pie(view, true);

export const funnel: Builder = (view) => {
  const all = records(view)
    .filter((record) => record.text("category") !== null && (record.number("value") ?? -1) >= 0)
    .map((record) => ({ name: record.name("category"), value: record.number("value")! }));
  const stages = all.slice(0, 8);
  if (stages.length === 0 || stages.every((stage) => stage.value === 0)) return { note: "empty" };
  const first = stages[0].value || Math.max(...stages.map((stage) => stage.value));
  const side = Math.min(180, view.width * 0.42);
  return {
    ...cut(stages.length, all.length),
    option: {
      ...base(view),
      tooltip: tooltip(view, (item: { dataIndex: number }) =>
        tip(stages[item.dataIndex].name, [{ label: "", value: `${amount(view, stages[item.dataIndex].value)} (${percent(view, stages[item.dataIndex].value / first, 1)})` }]),
      ),
      series: [
        {
          type: "funnel",
          sort: "none",
          left: 0,
          width: Math.max(80, view.width - side),
          top: 4,
          bottom: 4,
          minSize: "4%",
          max: Math.max(...stages.map((stage) => stage.value)),
          min: 0,
          gap: 2,
          label: label(view, {
            position: "right",
            formatter: (item: { dataIndex: number }) => {
              const stage = stages[item.dataIndex];
              return `${truncate(stage.name, 18)}\n${number(view, stage.value)}  ${percent(view, stage.value / first)}`;
            },
            lineHeight: 15,
          }),
          labelLine: { show: true, length: 12, lineStyle: { color: view.palette.gridLine } },
          itemStyle: { borderWidth: 0, borderRadius: 4 },
          emphasis: { disabled: true },
          data: stages.map((stage, index) => ({ name: stage.name, value: stage.value, itemStyle: { color: ramp(view, 1 - (index * 0.6) / Math.max(1, stages.length - 1)) } })),
        },
      ],
    },
  };
};

export const polarBar: Builder = (view) => {
  const table = tableOf(view, { by: "category", limit: 24, keep: true });
  const { values } = table.series[0] ?? { values: [] };
  if (!values.some((value) => (value ?? 0) > 0)) return { note: "empty" };
  const max = Math.max(...values.map((value) => value ?? 0));
  return {
    ...cutTable(table),
    option: {
      ...base(view),
      tooltip: tooltip(view, (item: { dataIndex: number }) => tip(table.keys[item.dataIndex], [{ label: "", value: amount(view, values[item.dataIndex]) }])),
      polar: { radius: [Math.min(view.height, view.width) * 0.09, Math.min(view.height, view.width) / 2 - 28], center: ["50%", "50%"] },
      angleAxis: {
        type: "category",
        data: table.keys,
        startAngle: 90,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { color: view.palette.textSecondary, fontSize: 11, hideOverlap: true, formatter: (name: string) => truncate(name, 10) },
      },
      radiusAxis: { type: "value", axisLine: { show: false }, axisTick: { show: false }, axisLabel: { show: false }, splitNumber: 2, splitLine: { lineStyle: { color: view.palette.gridLine } } },
      series: [
        {
          type: "bar",
          coordinateSystem: "polar",
          barCategoryGap: "12%",
          itemStyle: { ...gap(view), borderRadius: 4 },
          data: values.map((value) => ({ value: Math.max(0, value ?? 0), itemStyle: { color: value === max ? view.colors[0] : alpha(view.colors[0], 0.6) } })),
        },
      ],
    },
  };
};

const ring = (view: ChartView, center: (number | string)[], radius: number, share: number, color: string) => ({
  type: "gauge",
  center,
  radius,
  min: 0,
  max: 1,
  pointer: { show: false },
  anchor: { show: false },
  axisTick: { show: false },
  splitLine: { show: false },
  axisLabel: { show: false },
  axisLine: { roundCap: true, lineStyle: { width: Math.max(8, radius * 0.16), color: [[1, alpha(view.palette.textPrimary, 0.09)]] } },
  progress: { show: share > 0, roundCap: true, width: Math.max(8, radius * 0.16), itemStyle: { color } },
  silent: false,
});

export const gauge: Builder = (view) => {
  const record = records(view).find((item) => item.number("value") !== null);
  if (!record) return { note: "empty" };
  const value = record.number("value")!;
  const goal = record.number("goal");
  const max = goal ?? 100;
  const share = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const radius = Math.min(view.width / 2 - 8, view.height * 0.56, 116);
  return {
    option: {
      ...base(view),
      tooltip: tooltip(view, () => tip(view.node.label, [{ label: roleName(view.node, "value"), value: amount(view, value) }, ...(goal === null ? [] : [{ label: view.t("charts.goal"), value: amount(view, goal) }])])),
      series: [
        {
          ...ring(view, ["50%", radius + 12], radius, share, view.colors[0]),
          startAngle: 205,
          endAngle: -25,
          title: { show: true, offsetCenter: [0, "30%"], color: view.palette.textSecondary, fontSize: 12, fontFamily: view.font },
          detail: { offsetCenter: [0, "0%"], color: view.palette.textPrimary, fontSize: Math.max(20, Math.min(34, radius * 0.34)), fontWeight: 600, fontFamily: view.font, formatter: () => (goal === null ? percent(view, value / 100) : number(view, value)) },
          data: [{ value: share, name: goal === null ? "" : view.t("charts.of", { value: amount(view, goal) }) }],
        },
      ],
    },
  };
};

export const progressRings: Builder = (view) => {
  const all = records(view)
    .filter((record) => record.text("category") !== null && record.number("value") !== null)
    .map((record) => ({ name: record.name("category"), value: record.number("value")!, goal: record.number("goal") }));
  const items = all.slice(0, 4);
  if (items.length === 0) return { note: "empty" };
  const perRow = view.width / items.length < 92 ? 2 : items.length;
  const rows = Math.ceil(items.length / perRow);
  const [cellWidth, cellHeight] = [view.width / Math.min(perRow, items.length), view.height / rows];
  const radius = Math.max(24, Math.min(cellWidth / 2 - 10, (cellHeight - 28) / 2, 64));
  const share = (item: (typeof items)[number]) => ((item.goal ?? 100) > 0 ? item.value / (item.goal ?? 100) : 0);
  return {
    ...cut(items.length, all.length),
    option: {
      ...base(view),
      tooltip: tooltip(view, (found: { seriesIndex: number }) => {
        const item = items[found.seriesIndex];
        return tip(item.name, [{ label: "", value: item.goal === null ? amount(view, item.value) : `${number(view, item.value)} / ${amount(view, item.goal)}` }]);
      }),
      series: items.map((item, index) => ({
        ...ring(view, [cellWidth * ((index % perRow) + 0.5), cellHeight * Math.floor(index / perRow) + radius + 4], radius, Math.max(0, Math.min(1, share(item))), view.colors[0]),
        startAngle: 90,
        endAngle: -270,
        title: { show: true, offsetCenter: [0, radius + 16], color: view.palette.textSecondary, fontSize: 11, fontFamily: view.font, width: cellWidth - 12, overflow: "truncate" },
        detail: { offsetCenter: [0, 0], color: view.palette.textPrimary, fontSize: Math.max(12, radius * 0.34), fontWeight: 600, fontFamily: view.font, formatter: () => percent(view, share(item)) },
        data: [{ value: Math.max(0, Math.min(1, share(item))), name: item.name }],
      })),
    },
  };
};

export const radar: Builder = (view) => {
  const table = tableOf(view, { by: "category", limit: 8, keep: true });
  if (table.keys.length < 3 || table.series.length === 0) return { note: "empty" };
  const series = table.series.slice(0, 4);
  // Cada eje con su escala: medidas distintas no se aplastan entre si.
  const tops = table.keys.map((_, at) => niceStep(Math.max(1e-9, ...series.map((item) => item.values[at] ?? 0)) / 3) * 3);
  const names = series.map((item) => item.name);
  const many = series.length > 1;
  const radius = Math.min(view.width / 2 - 72, (view.height - (many ? 68 : 44)) / 2);
  return {
    ...(table.of ? cutTable(table) : cut(series.length, table.series.length)),
    option: {
      ...base(view),
      legend: legend(view, names),
      tooltip: tooltip(view, (item: { dataIndex: number }) =>
        tip(names[item.dataIndex], table.keys.map((key, at) => ({ label: key, value: amount(view, series[item.dataIndex].values[at]) }))),
      ),
      radar: {
        radius: Math.max(40, radius),
        center: ["50%", view.height / 2 + (many ? 14 : 4)],
        splitNumber: 3,
        axisNameGap: 6,
        indicator: table.keys.map((name, at) => ({ name, max: tops[at], min: 0 })),
        axisName: { color: view.palette.textSecondary, fontSize: 11, formatter: (name: string) => truncate(name, 11) },
        axisLine: { lineStyle: { color: view.palette.gridLine } },
        splitLine: { lineStyle: { color: view.palette.gridLine } },
        splitArea: { show: false },
      },
      series: [
        {
          type: "radar",
          symbol: "circle",
          symbolSize: 6,
          data: series.map((item, index) => ({
            name: item.name,
            value: item.values.map((value) => value ?? 0),
            lineStyle: { width: 2, color: colorOf(view, index, item.rest) },
            itemStyle: { color: colorOf(view, index, item.rest) },
            areaStyle: { color: alpha(colorOf(view, index, item.rest), many ? 0.08 : 0.2) },
          })),
        },
      ],
    },
  };
};

export const parallel: Builder = (view) => {
  const columns = view.node.columns ?? [];
  const at = columns.map((name) => column(view.data, name));
  const all = records(view)
    .map((record) => ({ name: view.node.fields?.category ? record.name("category") : "", group: view.node.fields?.series ? record.name("series") : "", values: at.map((index) => numeric(record.row[index])) }))
    .filter((row) => row.values.every((value) => value !== null));
  const rows = all.slice(0, 200);
  if (rows.length === 0) return { note: "empty" };
  const groups = [...new Set(rows.map((row) => row.group))].sort((a, b) => a.localeCompare(b, view.locale, { numeric: true }));
  const kept = groups.slice(0, groups.length > 6 ? 5 : 6);
  const shown = [...kept, ...(groups.length > 6 ? [null] : [])];
  const names = shown.map((group) => group ?? view.t("report.others"));
  const many = shown.length > 1;
  return {
    ...cut(rows.length, all.length),
    option: {
      ...base(view),
      legend: legend(view, names),
      tooltip: tooltip(view, (item: { name: string; value: number[] }) => tip(item.name, columns.map((name, index) => ({ label: name, value: number(view, item.value[index]) })))),
      parallel: { left: 40, right: 56, top: many ? 60 : 32, bottom: 12, parallelAxisDefault: { nameLocation: "end", nameGap: 12, splitNumber: 2 } },
      parallelAxis: columns.map((name, dim) => ({
        dim,
        name: truncate(name, 14),
        nameTextStyle: { color: view.palette.textSecondary, fontSize: 11 },
        axisLine: { lineStyle: { color: view.palette.controlBorder } },
        axisTick: { show: false },
        axisLabel: { color: view.palette.textSecondary, fontSize: 10, hideOverlap: true, formatter: compact(view) },
        scale: true,
      })),
      series: shown.map((group, index) => ({
        id: `s${index}`,
        name: names[index],
        type: "parallel",
        smooth: false,
        lineStyle: { width: 1.5, opacity: rows.length > 40 ? 0.4 : 0.75, color: colorOf(view, index, group === null) },
        itemStyle: { color: colorOf(view, index, group === null) },
        emphasis: { lineStyle: { width: 2.5, opacity: 1 } },
        data: rows.filter((row) => (group === null ? !kept.includes(row.group) : row.group === group)).map((row) => ({ name: row.name, value: row.values })),
      })),
    },
  };
};
