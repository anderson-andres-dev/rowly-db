// Registra las series de ECharts y dibuja. Se importa al abrir el primer
// grafico: nada de esto entra en el arranque.
import {
  BarChart,
  BoxplotChart,
  CandlestickChart,
  ChordChart,
  CustomChart,
  FunnelChart,
  GaugeChart,
  GraphChart,
  HeatmapChart,
  LineChart,
  LinesChart,
  MapChart,
  ParallelChart,
  PictorialBarChart,
  PieChart,
  RadarChart,
  SankeyChart,
  ScatterChart,
  SunburstChart,
  ThemeRiverChart,
  TreeChart,
  TreemapChart,
} from "echarts/charts";
import {
  CalendarComponent,
  GeoComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  ParallelComponent,
  PolarComponent,
  RadarComponent,
  SingleAxisComponent,
  TitleComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import { init, registerMap, use, type EChartsType } from "echarts/core";
import { LabelLayout } from "echarts/features";
import { SVGRenderer } from "echarts/renderers";
import { BUILDERS } from "./build";
import { tinted } from "./shape";
import type { Built, ChartInput, ChartView, Note } from "./view";

use([
  BarChart, BoxplotChart, CandlestickChart, ChordChart, CustomChart, FunnelChart, GaugeChart, GraphChart, HeatmapChart,
  LineChart, LinesChart, MapChart, ParallelChart, PictorialBarChart, PieChart, RadarChart, SankeyChart, ScatterChart,
  SunburstChart, ThemeRiverChart, TreeChart, TreemapChart,
  CalendarComponent, GeoComponent, GridComponent, LegendComponent, MarkLineComponent, MarkPointComponent, ParallelComponent,
  PolarComponent, RadarComponent, SingleAxisComponent, TitleComponent, TooltipComponent, VisualMapComponent,
  LabelLayout, SVGRenderer,
]);

// WebKitGTK no pinta lo recortado por un clipPath que ECharts pone en <defs>
// despues de usarlo: las lineas desaparecen. Quitar y volver a poner el
// atributo en el cuadro siguiente lo resuelve.
export function repaintClips(element: HTMLElement) {
  requestAnimationFrame(() => {
    const clipped = [...element.querySelectorAll("[clip-path]")].map((node) => [node, node.getAttribute("clip-path")!] as const);
    for (const [node] of clipped) node.removeAttribute("clip-path");
    requestAnimationFrame(() => {
      for (const [node, value] of clipped) if (!node.hasAttribute("clip-path")) node.setAttribute("clip-path", value);
    });
  });
}

export const buildChart = (view: ChartView) => BUILDERS[view.node.kind]({ ...view, colors: tinted(view, view.tones) });

// ECharts no olvida un mapa: los nombres se reusan y al soltar uno se vacia.
const free: string[] = [];
let maps = 0;
const takeMap = () => free.pop() ?? `khipu-map-${++maps}`;
function releaseMap(name: string) {
  registerMap(name, { type: "FeatureCollection", features: [] } as never);
  free.push(name);
}

function apply(chart: EChartsType, built: Built, map: string | null, merge: boolean) {
  const option = built.map && map ? { ...built.option, series: (built.option.series as object[]).map((series) => ({ ...series, map })) } : built.option;
  if (built.map && map) registerMap(map, built.map as never);
  if (!merge) chart.clear();
  chart.setOption(option, { replaceMerge: ["series", "title", "legend", "visualMap", "calendar", "radar", "parallelAxis", "xAxis", "yAxis"] });
}

// El mismo grafico, quieto y sin pagina: para exportarlo.
export function drawChart(input: ChartInput, width: number, height: number): { svg: string; shown?: [number, number] } | { note: Note } {
  const built = buildChart({ ...input, still: true, width, height });
  if ("note" in built) return built;
  const map = built.map ? takeMap() : null;
  if (built.map && map) registerMap(map, built.map as never);
  const chart = init(null, null, { renderer: "svg", ssr: true, width, height: built.height ?? height });
  try {
    apply(chart, built, map, true);
    return { svg: chart.renderToSVGString(), shown: built.shown };
  } finally {
    chart.dispose();
    if (map) releaseMap(map);
  }
}

// La franja de la leyenda, arriba o abajo.
export function onLegend(option: Record<string, unknown>, y: number, height: number): boolean {
  const legend = option.legend as { top?: number | string } | undefined;
  if (!legend) return false;
  // Abajo puede ocupar varias filas.
  return legend.top === "bottom" ? y >= height - LEGEND_PX * 2.5 : y <= LEGEND_PX;
}
const LEGEND_PX = 22;

// Lo que puede fallar la punteria al elegir un mes.
const REACH_PX = 28;

export function mountChart(element: HTMLElement, first: ChartInput, onpick: (month: string) => void, onnote: (note: Note | null) => void, onbuilt: (built: Pick<Built, "height" | "shown">) => void = () => {}) {
  const chart = init(element, null, { renderer: "svg" });
  let input = first;
  let built: Built | null = null;
  let map: string | null = null;
  let kind = first.node.kind;

  let drawn = "";
  // Solo un cambio de datos anima: la primera vez, al redimensionar o al
  // cambiar de tema, WebKitGTK dejaria el recorte sin repintar.
  function draw(animate = false) {
    const [width, height] = [element.clientWidth, element.clientHeight];
    if (width === 0 || height === 0) return;
    // Unos datos nuevos pueden llegar con otro ancho, antes que el observador.
    if (chart.getWidth() !== width || chart.getHeight() !== height) chart.resize({ width, height });
    drawn = `${width}x${height}`;
    const next = buildChart({ ...input, still: input.still || !animate, width, height });
    const same = kind === input.node.kind && built !== null;
    kind = input.node.kind;
    if ("note" in next) {
      built = null;
      chart.clear();
      onbuilt({});
      onnote(next.note);
      return;
    }
    onnote(null);
    onbuilt({ height: next.height, shown: next.shown });
    built = next;
    if (next.map) map ??= takeMap();
    apply(chart, next, map, same);
  }

  // El mes bajo el puntero, si esta cerca de su punto o su barra.
  function monthAt(x: number, y: number): string | null {
    if (!input.pickable || !built?.months || !chart.containPixel({ gridIndex: 0 }, [x, y])) return null;
    const [index] = chart.convertFromPixel({ gridIndex: 0 }, [x, y]);
    const month = built.months[index];
    if (!month) return null;
    if (built.hit === "column") return month;
    const series = built.option.series as { data: (number | null | { value: number | null })[] }[];
    const near = series.some((item) => {
      const point = item.data[index];
      const value = typeof point === "object" && point !== null ? point.value : point;
      if (value === null || value === undefined) return false;
      const [px, py] = chart.convertToPixel({ gridIndex: 0 }, [index, value]);
      return Math.hypot(px - x, py - y) <= REACH_PX;
    });
    return near ? month : null;
  }

  chart.on("finished", () => repaintClips(element));
  // El dato del ultimo clic: ECharts lo anuncia antes de que el clic llegue a
  // la pieza.
  let datum: string | null = null;
  chart.on("click", (event) => {
    datum = event.componentType === "series" ? event.name.trim() || null : null;
  });
  const canvas = chart.getZr();
  canvas.on("mousemove", (event) => {
    if (input.pickable && monthAt(event.offsetX, event.offsetY) !== null) canvas.setCursorStyle("pointer");
  });
  draw();
  // Las posiciones dependen del ancho: se vuelve a construir.
  const size = new ResizeObserver(() => {
    if (drawn === `${element.clientWidth}x${element.clientHeight}`) return;
    draw();
  });
  size.observe(element);
  return {
    // Que se toco: el grafico se queda el clic en su leyenda o en un mes; un
    // dato lleva su nombre; el resto señala la pieza.
    pick(event: MouseEvent): { taken: boolean; name: string | null } {
      const name = datum;
      datum = null;
      const box = element.getBoundingClientRect();
      if (built && onLegend(built.option, event.clientY - box.top, box.height)) return { taken: true, name: null };
      const month = monthAt(event.clientX - box.left, event.clientY - box.top);
      if (month === null) return { taken: false, name };
      onpick(month);
      return { taken: true, name: null };
    },
    update(next: ChartInput) {
      const changed = next.data !== input.data || next.month !== input.month;
      input = next;
      draw(changed);
    },
    destroy() {
      size.disconnect();
      chart.dispose();
      if (map) releaseMap(map);
    },
  };
}
