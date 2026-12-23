<script lang="ts">
  import { onMount } from "svelte";
  import { locale } from "$lib/i18n";
  import type { LineChartView, mountLineChart } from "$lib/report/chart";
  import { points, type Dataset } from "$lib/report/data";
  import { monthName } from "$lib/report/periods";
  import type { LineChartNode } from "$lib/report/schema";
  import { shellPalette } from "$lib/theming/theme";
  import { formatNumber, withUnit } from "./format";

  let { node, data, month, onmonth }: {
    node: LineChartNode;
    data: Dataset;
    // El mes elegido, si el grafico lo marca.
    month: string | null;
    onmonth: (month: string) => void;
  } = $props();

  const MAX_POINTS = 500;
  const series = $derived(points(data, node).slice(0, MAX_POINTS));
  const years = $derived(new Set(series.map((point) => point.month?.slice(0, 4))).size > 1);
  const label = (point: { x: string; month: string | null }, style: "long" | "short") =>
    point.month ? monthName(point.month, $locale, style, years) : point.x;

  let host = $state<HTMLElement>();
  let chart: ReturnType<typeof mountLineChart> | null = null;

  const view = $derived<LineChartView>({
    points: series.map((point) => ({ label: label(point, "short"), value: point.value })),
    marked: month === null || series.findIndex((point) => point.month === month) === -1 ? null : series.findIndex((point) => point.month === month),
    pickable: node.parameter !== undefined,
    palette: $shellPalette,
    font: getComputedStyle(document.documentElement).getPropertyValue("--font-family"),
    format: (value) => formatNumber(value, $locale),
  });
  // Lo mismo que se ve, para quien no lo ve.
  const spoken = $derived(
    `${withUnit(node.label, node.unit)}: ${series
      .slice(0, 36)
      .map((point) => `${label(point, "long")} ${point.value === null ? "–" : formatNumber(point.value, $locale)}`)
      .join(", ")}`,
  );

  onMount(() => {
    let gone = false;
    void import("$lib/report/chart").then((module) => {
      if (gone || !host) return;
      chart = module.mountLineChart(host, view, (index) => {
        const picked = series[index]?.month;
        if (picked) onmonth(picked);
      });
    });
    return () => {
      gone = true;
      chart?.destroy();
    };
  });

  $effect(() => {
    const next = view;
    chart?.update(next);
  });
</script>

<span class="report-label">{withUnit(node.label, node.unit)}</span>
<!-- El clic en un punto cambia el mes; en el resto, señala la pieza. Con el
     teclado, el mes se elige en la cabecera. -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="chart"
  bind:this={host}
  role="img"
  aria-label={spoken}
  onclick={(event) => {
    if (chart?.pick(event)) event.stopPropagation();
  }}
></div>

<style>
  .chart {
    width: 100%;
    height: 104px;
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(.report-enter) .chart {
      animation: reveal 800ms cubic-bezier(0.33, 1, 0.68, 1) var(--wave) both;
    }
  }

  @keyframes reveal {
    from {
      clip-path: inset(0 100% 0 0);
    }
    to {
      clip-path: inset(0);
    }
  }
</style>
