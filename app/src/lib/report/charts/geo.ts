// Sobre el plano: x es longitud e y latitud. No hay mapa base; el coropletico
// dibuja la geometria que venga en las filas.
import { geometryOf, lonLatOf } from "../data";
import { alpha, amount, base, cut, label, number, tip, tooltip, truncate } from "./base";
import { heatScale } from "./cartesian";
import { records } from "./shape";
import type { Builder, ChartView, GeoMap } from "./view";

type LonLat = [number, number];

const shrink = (lat: number) => Math.max(0.2, Math.cos((lat * Math.PI) / 180));

// Un grado mide lo mismo en los dos ejes: se ensancha el que sobre.
function plane(view: ChartView, points: LonLat[]) {
  const lons = points.map(([lon]) => lon);
  const lats = points.map(([, lat]) => lat);
  let [west, east] = [Math.min(...lons), Math.max(...lons)];
  let [south, north] = [Math.min(...lats), Math.max(...lats)];
  const squeeze = shrink((south + north) / 2);
  const margin = 28;
  const [width, height] = [view.width - margin * 2, view.height - margin * 2];
  const scale = Math.max(((east - west) * squeeze) / width, (north - south) / height) || 0.01;
  const [lonSpan, latSpan] = [(scale * width) / squeeze, scale * height];
  [west, east] = [(west + east - lonSpan) / 2, (west + east + lonSpan) / 2];
  [south, north] = [(south + north - latSpan) / 2, (south + north + latSpan) / 2];
  const axis = (min: number, max: number) => ({ type: "value", min, max, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { show: false }, splitLine: { show: true, lineStyle: { color: view.palette.gridLine } }, splitNumber: 2 });
  return { grid: { left: margin, right: margin, top: margin, bottom: margin }, xAxis: axis(west, east), yAxis: axis(south, north) };
}

const coordinates = ([lon, lat]: LonLat) => `${lat.toFixed(4)}, ${lon.toFixed(4)}`;

export const pointMap: Builder = (view) => {
  const all = records(view)
    .map((record) => ({ lon: record.number("x"), lat: record.number("y"), name: record.text("category")?.trim() ?? "", value: record.number("value") }))
    .filter((point) => point.lon !== null && point.lat !== null && Math.abs(point.lon) <= 180 && Math.abs(point.lat) <= 90);
  const points = all.slice(0, 500);
  if (points.length === 0) return { note: "empty" };
  const max = Math.max(...points.map((point) => point.value ?? 0), 1e-9);
  const named = new Set([...points].sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, 10));
  return {
    ...cut(points.length, all.length),
    option: {
      ...base(view),
      ...plane(view, points.map((point) => [point.lon!, point.lat!])),
      tooltip: tooltip(view, (item: { dataIndex: number }) => {
        const point = points[item.dataIndex];
        return tip(point.name || coordinates([point.lon!, point.lat!]), point.value === null ? [] : [{ label: "", value: amount(view, point.value) }]);
      }),
      series: [
        {
          type: "scatter",
          symbolSize: view.node.fields?.value ? (value: number[]) => 8 + 28 * Math.sqrt(Math.max(0, value[2]) / max) : 9,
          itemStyle: { color: alpha(view.colors[0], 0.75), borderColor: view.palette.surfaceContent, borderWidth: 1.5, opacity: 1 },
          labelLayout: { hideOverlap: true },
          data: points.map((point) => ({
            value: [point.lon, point.lat, point.value ?? 0],
            label: point.name && named.has(point) ? label(view, { position: "top", formatter: () => truncate(point.name, 16) }) : { show: false },
          })),
        },
      ],
    },
  };
};

export const routes: Builder = (view) => {
  const all = records(view)
    .map((record) => ({ from: lonLatOf(record.text("source")), to: lonLatOf(record.text("target")), value: record.number("value") }))
    .filter((route): route is { from: LonLat; to: LonLat; value: number | null } => route.from !== null && route.to !== null);
  const found = all.slice(0, 100);
  if (found.length === 0) return { note: "empty" };
  const max = Math.max(...found.map((route) => Math.abs(route.value ?? 0)), 1e-9);
  const ends = (side: "from" | "to") => [...new Map(found.map((route) => [route[side].join(), route[side]])).values()];
  const dot = (side: "from" | "to") => ({
    type: "scatter",
    symbolSize: side === "from" ? 9 : 8,
    silent: true,
    // Origen lleno, destino hueco.
    itemStyle: { color: side === "from" ? view.colors[0] : view.palette.surfaceContent, borderColor: view.colors[0], borderWidth: 2, opacity: 1 },
    data: ends(side),
  });
  return {
    ...cut(found.length, all.length),
    option: {
      ...base(view),
      ...plane(view, found.flatMap((route) => [route.from, route.to])),
      tooltip: tooltip(view, (item: { dataIndex: number; seriesType: string }) => {
        if (item.seriesType !== "lines") return "";
        const route = found[item.dataIndex];
        return tip(`${coordinates(route.from)} → ${coordinates(route.to)}`, route.value === null ? [] : [{ label: "", value: amount(view, route.value) }]);
      }),
      series: [
        {
          type: "lines",
          coordinateSystem: "cartesian2d",
          symbol: ["none", "arrow"],
          symbolSize: 7,
          lineStyle: { color: view.colors[0], opacity: 0.55, curveness: 0.18 },
          data: found.map((route) => ({ coords: [route.from, route.to], lineStyle: { width: view.node.fields?.value ? 1 + (4 * Math.abs(route.value ?? 0)) / max : 1.5 } })),
        },
        dot("from"),
        dot("to"),
      ],
    },
  };
};

export const choropleth: Builder = (view) => {
  const regions = new Map<string, { value: number; geometry: GeoMap["features"][number]["geometry"] }>();
  for (const record of records(view)) {
    const geometry = geometryOf(record.text("geometry"));
    const value = record.number("value");
    if (!geometry || value === null || record.text("category") === null) continue;
    const name = record.name("category");
    const found = regions.get(name);
    if (found) found.value += value;
    else if (regions.size < 300) regions.set(name, { value, geometry });
  }
  if (regions.size === 0) return { note: "empty" };
  const map: GeoMap = { type: "FeatureCollection", features: [...regions].map(([name, { geometry }]) => ({ type: "Feature", properties: { name }, geometry })) };
  const scale = heatScale(view, [...regions.values()].map((region) => region.value));
  const lats: number[] = [];
  const collect = (value: unknown) => {
    if (!Array.isArray(value)) return;
    if (typeof value[0] === "number") lats.push(value[1] as number);
    else value.forEach(collect);
  };
  map.features.forEach((feature) => collect(feature.geometry.coordinates));
  const middle = (lats.reduce((a, b) => Math.min(a, b), 90) + lats.reduce((a, b) => Math.max(a, b), -90)) / 2;
  return {
    map,
    option: {
      ...base(view),
      tooltip: tooltip(view, (item: { name: string }) => tip(item.name, [{ label: "", value: amount(view, regions.get(item.name)?.value ?? null) }])),
      visualMap: {
        type: "continuous",
        min: scale.min,
        max: scale.max,
        inRange: { color: scale.colors },
        orient: "horizontal",
        left: 0,
        bottom: 0,
        itemWidth: 8,
        itemHeight: 96,
        calculable: false,
        text: [scale.capped ? view.t("charts.orMore", { value: number(view, scale.max) }) : number(view, scale.max), number(view, scale.min)],
        textStyle: { color: view.palette.textSecondary, fontSize: 11 },
      },
      series: [
        {
          type: "map",
          // chart.ts le pone el nombre con que registra el mapa.
          map: "",
          top: 4,
          bottom: 28,
          left: 4,
          right: 4,
          aspectScale: shrink(middle),
          roam: false,
          selectedMode: false,
          itemStyle: { areaColor: alpha(view.palette.textPrimary, 0.06), borderColor: view.palette.surfaceContent, borderWidth: 1 },
          emphasis: { label: { show: false }, itemStyle: { areaColor: undefined, borderColor: view.palette.textPrimary } },
          label: { show: false },
          data: [...regions].map(([name, { value }]) => ({ name, value: scale.clamp(value) })),
        },
      ],
    },
  };
};
