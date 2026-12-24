// Calendario y cronograma.
import { dateOf } from "../data";
import { alpha, amount, base, colorOf, cut, gap, grid, legend, tip, tooltip } from "./base";
import { heatScale } from "./cartesian";
import { records, roleName } from "./shape";
import type { Builder, ChartView } from "./view";

const DAY = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

const format = (view: ChartView, options: Intl.DateTimeFormatOptions) => {
  const made = new Intl.DateTimeFormat(view.locale, { ...options, timeZone: "UTC" });
  return (time: number) => made.format(time);
};

export const calendar: Builder = (view) => {
  const sums = new Map<number, number>();
  for (const record of records(view)) {
    const [time, value] = [dateOf(record.text("x")), record.number("value")];
    if (time === null || value === null) continue;
    const day = Math.floor(time / DAY) * DAY;
    sums.set(day, (sums.get(day) ?? 0) + value);
  }
  if (sums.size === 0) return { note: "empty" };
  const last = [...sums.keys()].reduce((a, b) => Math.max(a, b));
  const end = new Date(last);
  const floor = Date.UTC(end.getUTCFullYear() - 1, 0, 1);
  const days = [...sums].filter(([day]) => day >= floor);
  const first = days.reduce((low, [day]) => Math.min(low, day), last);
  const start = new Date(first);
  // Meses enteros, y al menos tres para que se lea como calendario.
  const to = Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0);
  const from = Math.min(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1), Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 2, 1));
  // Mas de un año va en dos filas.
  const ranges: [number, number][] = to - from > 372 * DAY ? [[from, Date.UTC(start.getUTCFullYear(), 11, 31)], [Date.UTC(end.getUTCFullYear(), 0, 1), to]] : [[from, to]];
  const weeks = Math.max(...ranges.map(([a, b]) => Math.ceil((b - a) / DAY / 7) + 1));
  // Alineado a la izquierda: solo lo que ocupan las iniciales de los dias.
  const left = 20;
  const cell = Math.max(6, Math.min(24, Math.floor((view.width - left - 4) / weeks)));
  const block = cell * 7 + 30;
  const scale = heatScale(view, days.map(([, value]) => value));
  const weekday = format(view, { weekday: "narrow" });
  const month = format(view, { month: "short" });
  const long = format(view, { dateStyle: "full" });
  return {
    ...cut(days.length, sums.size),
    height: 22 + ranges.length * block - 26,
    option: {
      ...base(view),
      tooltip: tooltip(view, (item: { value: [string, number] }) => tip(long(dateOf(item.value[0])!), [{ label: "", value: amount(view, item.value[1]) }])),
      visualMap: { show: false, type: "continuous", dimension: 2, seriesIndex: ranges.map((_, index) => index), min: scale.min, max: scale.max, inRange: { color: scale.colors } },
      calendar: ranges.map(([a, b], index) => ({
        range: [iso(a), iso(b)],
        left,
        top: 18 + index * block,
        cellSize: [cell, cell],
        orient: "horizontal",
        splitLine: { show: false },
        itemStyle: { color: alpha(view.palette.textPrimary, 0.05), ...gap(view) },
        // 2026-01-04 fue domingo.
        dayLabel: { firstDay: 1, nameMap: Array.from({ length: 7 }, (_, day) => weekday(Date.UTC(2026, 0, 4 + day))), color: view.palette.textSecondary, fontSize: 10, margin: 8 },
        monthLabel: { nameMap: Array.from({ length: 12 }, (_, at) => month(Date.UTC(2026, at, 1)).replace(/\.$/, "")), color: view.palette.textSecondary, fontSize: 11, margin: 6 },
        yearLabel: { show: false },
      })),
      series: ranges.map(([a, b], index) => ({
        type: "heatmap",
        coordinateSystem: "calendar",
        calendarIndex: index,
        itemStyle: { ...gap(view), borderRadius: 3 },
        emphasis: { itemStyle: { borderColor: view.palette.textPrimary } },
        data: days.filter(([day]) => day >= a && day <= b).map(([day, value]) => [iso(day), value, scale.clamp(value)]),
      })),
    },
  };
};

export const gantt: Builder = (view) => {
  const rows = records(view)
    .map((record) => ({ name: record.name("category"), start: dateOf(record.text("start")), end: dateOf(record.text("end")), group: view.node.fields?.series ? record.name("series") : "" }))
    .filter((row): row is { name: string; start: number; end: number; group: string } => row.start !== null && row.end !== null && row.end >= row.start);
  if (rows.length === 0) return { note: "empty" };
  const all = [...new Set(rows.map((row) => row.name))];
  const names = all.slice(0, 30);
  const bars = rows.filter((row) => names.includes(row.name));
  const groups = [...new Set(bars.map((row) => row.group))].sort((a, b) => a.localeCompare(b, view.locale, { numeric: true }));
  const kept = groups.slice(0, groups.length > 6 ? 5 : 6);
  const shown = [...kept, ...(groups.length > 6 ? [null] : [])];
  const labels = shown.map((group) => group ?? view.t("report.others"));
  // Un dia sin hora ocupa el dia entero.
  const until = (end: number) => (end % DAY === 0 ? end + DAY : end);
  const low = bars.reduce((a, row) => Math.min(a, row.start), Infinity);
  const high = bars.reduce((a, row) => Math.max(a, until(row.end)), -Infinity);
  const short = format(view, { day: "numeric", month: "short" });
  const long = format(view, { dateStyle: "medium" });
  const nameRoom = Math.round(Math.min(180, Math.max(72, view.width * 0.24)));
  return {
    ...cut(names.length, all.length),
    option: {
      ...base(view),
      grid: grid({ top: shown.length > 1 ? 56 : 28, right: 16 }),
      legend: legend(view, labels),
      tooltip: tooltip(view, (item: { value: number[]; seriesName: string }) =>
        tip(names[item.value[2]], [
          ...(shown.length > 1 ? [{ label: item.seriesName, value: "" }] : []),
          { label: roleName(view.node, "start"), value: long(item.value[0]) },
          { label: roleName(view.node, "end"), value: long(item.value[3]) },
        ]),
      ),
      xAxis: {
        type: "time",
        position: "top",
        min: low,
        max: high,
        splitNumber: Math.max(2, Math.floor(view.width / 140)),
        axisLine: { show: false },
        axisTick: { show: false },
        // Sin guias: el eje de tiempo las duplica en cada cambio de mes.
        splitLine: { show: false },
        axisLabel: { color: view.palette.textSecondary, fontSize: 11, hideOverlap: true, formatter: (time: number) => short(time) },
      },
      yAxis: {
        type: "category",
        data: names,
        inverse: true,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: view.palette.textPrimary, fontSize: 12, width: nameRoom, overflow: "truncate", interval: 0, margin: 12 },
      },
      series: shown.map((group, index) => ({
        id: `s${index}`,
        name: labels[index],
        type: "custom",
        itemStyle: { color: colorOf(view, index, group === null) },
        encode: { x: [0, 1], y: 2 },
        data: bars
          .filter((row) => (group === null ? !kept.includes(row.group) : row.group === group))
          .map((row) => [row.start, until(row.end), names.indexOf(row.name), row.end]),
        renderItem: (_: unknown, api: any) => {
          const [x1, y] = api.coord([api.value(0), api.value(2)]);
          const [x2] = api.coord([api.value(1), api.value(2)]);
          const thick = Math.min(16, api.size([0, 1])[1] * 0.56);
          return { type: "rect", shape: { x: x1 + 1, y: y - thick / 2, width: Math.max(4, x2 - x1 - 2), height: thick, r: 4 }, style: { fill: colorOf(view, index, group === null) } };
        },
      })),
    },
  };
};
