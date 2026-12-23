// El unico lugar que conoce ECharts. Se importa al abrir el primer grafico:
// quien no abre reportes no lo descarga. El agente nunca manda opciones de
// ECharts, solo la serie (schema.ts).
import { LineChart } from "echarts/charts";
import { GridComponent, MarkPointComponent, TooltipComponent } from "echarts/components";
import { graphic, init, use, type EChartsCoreOption } from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import type { ShellPalette } from "$lib/theming/palettes";

use([LineChart, GridComponent, TooltipComponent, MarkPointComponent, SVGRenderer]);

export interface LineChartView {
  points: { label: string; value: number | null }[];
  // El punto del periodo elegido.
  marked: number | null;
  // Los puntos se eligen con un clic.
  pickable: boolean;
  palette: ShellPalette;
  font: string;
  format: (value: number) => string;
}

// Lo que puede fallar la punteria al elegir un punto.
const REACH_PX = 28;

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

function optionOf({ points, marked, palette, font, format }: LineChartView, still: boolean): EChartsCoreOption {
  const mark = marked === null ? null : points[marked];
  const last = points.length - 1;
  const lonely = points.filter((point) => point.value !== null).length === 1;
  const negative = points.some((point) => (point.value ?? 0) < 0);
  return {
    animation: !still,
    // La entrada la hace la pieza (Trend.svelte): WebKitGTK no repinta bien el
    // recorte con que ECharts descubre la linea.
    animationDuration: 0,
    animationDurationUpdate: 500,
    animationEasing: "cubicOut",
    textStyle: { fontFamily: font, color: palette.textSecondary },
    grid: { left: 7, right: 8, top: 24, bottom: 22 },
    tooltip: {
      trigger: "axis",
      confine: true,
      backgroundColor: palette.surfaceElevated,
      borderColor: palette.gridLine,
      textStyle: { color: palette.textPrimary, fontSize: 12 },
      // El rotulo puede ser texto de la base: nunca como HTML.
      formatter: (items: { dataIndex: number }[]) => {
        const point = points[items[0]?.dataIndex];
        return point ? `${escape(point.label)} <b>${point.value === null ? "–" : escape(format(point.value))}</b>` : "";
      },
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: points.map((point) => point.label),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: palette.textSecondary, fontSize: 11, hideOverlap: true, alignMinLabel: "left", alignMaxLabel: "right", width: 120, overflow: "truncate" },
    },
    yAxis: { type: "value", show: false, ...(negative ? {} : { min: 0 }) },
    series: [
      {
        type: "line",
        clip: false,
        smooth: 0.35,
        smoothMonotone: "x",
        showSymbol: lonely,
        symbolSize: 8,
        sampling: "lttb",
        data: points.map((point) => point.value),
        lineStyle: { width: 2.5, color: palette.accent },
        itemStyle: { color: palette.accent },
        areaStyle: {
          color: new graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: `${palette.accent}40` },
            { offset: 1, color: `${palette.accent}00` },
          ]),
        },
        markPoint: {
          symbol: "circle",
          symbolSize: 12,
          itemStyle: { color: palette.accent, borderColor: palette.surfaceContent, borderWidth: 3 },
          label: {
            show: true,
            position: "top",
            align: marked === 0 ? "left" : marked === last ? "right" : "center",
            offset: [marked === 0 ? -6 : marked === last ? 6 : 0, 0],
            color: palette.textPrimary,
            fontWeight: 600,
            formatter: () => (mark?.value == null ? "" : format(mark.value)),
          },
          data: mark?.value == null ? [] : [{ coord: [marked, mark.value] }],
        },
      },
    ],
  };
}

// El mismo grafico, quieto y sin pagina: para exportarlo.
export function drawLineChart(view: LineChartView, width: number, height: number): string {
  const chart = init(null, null, { renderer: "svg", ssr: true, width, height });
  chart.setOption(optionOf(view, true));
  const svg = chart.renderToSVGString();
  chart.dispose();
  return svg;
}

export function mountLineChart(element: HTMLElement, first: LineChartView, onpick: (index: number) => void) {
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  let view = first;
  const chart = init(element, null, { renderer: "svg" });
  chart.setOption(optionOf(view, still()));

  // El punto bajo el mouse, si esta cerca.
  function near(x: number, y: number): number | null {
    const [index] = chart.convertFromPixel({ gridIndex: 0 }, [x, y]);
    const point = view.points[index];
    if (!point || point.value === null) return null;
    const [px, py] = chart.convertToPixel({ gridIndex: 0 }, [index, point.value]);
    return Math.hypot(px - x, py - y) <= REACH_PX ? index : null;
  }
  const canvas = chart.getZr();
  canvas.on("mousemove", (event) => {
    if (view.pickable) canvas.setCursorStyle(near(event.offsetX, event.offsetY) === null ? "inherit" : "pointer");
  });

  const size = new ResizeObserver(() => chart.resize());
  size.observe(element);
  return {
    // true si el clic eligio un punto.
    pick(event: MouseEvent): boolean {
      if (!view.pickable) return false;
      const box = element.getBoundingClientRect();
      const index = near(event.clientX - box.left, event.clientY - box.top);
      if (index === null) return false;
      onpick(index);
      return true;
    },
    update(next: LineChartView) {
      view = next;
      chart.setOption(optionOf(view, still()));
    },
    destroy() {
      size.disconnect();
      chart.dispose();
    },
  };
}
