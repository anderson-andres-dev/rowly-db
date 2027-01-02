<script lang="ts">
  import { datumKey } from "./datumKeys";
  import { onMount } from "svelte";
  import { locale } from "$lib/i18n";
  import type { LineChartView, mountLineChart } from "$lib/report/chart";
  import { points, type Dataset } from "$lib/report/data";
  import { monthName } from "$lib/report/periods";
  import type { LineChartNode } from "$lib/report/schema";
  import { shellPalette } from "$lib/theming/theme";
  import { formatNumber } from "$lib/report/labels";

  let { node, data, label: title, month, onmonth }: {
    label: string;
    node: LineChartNode;
    data: Dataset;
    // El mes elegido, si el grafico lo marca.
    month: string | null;
    onmonth: (month: string) => void;
  } = $props();

  const MAX_POINTS = 500;
  const series = $derived(points(data, node).slice(-MAX_POINTS));
  const years = $derived(new Set(series.map((point) => point.month?.slice(0, 4))).size > 1);
  const label = (point: { x: string; month: string | null }, style: "long" | "short") =>
    point.month ? monthName(point.month, $locale, style, years) : point.x;

  let active = $state(0);
  const choices = $derived(node.parameter === undefined ? [] : series.filter((point) => point.month && point.value !== null));
  const current = $derived(choices[Math.min(active, choices.length - 1)]);
  const datumLabel = $derived(current ? `${label(current, "long")}: ${formatNumber(current.value!, $locale)}` : "");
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
    `${title}: ${series
      .slice(0, 36)
      .map((point) => `${label(point, "long")} ${point.value === null ? "–" : formatNumber(point.value, $locale)}`)
      .join(", ")}`,
  );

  function pickCurrent() {
    if (current?.month) onmonth(current.month);
  }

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

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div
  class="chart"
  role={current ? "button" : "img"}
  tabindex={current ? 0 : undefined}
  aria-label={current ? `${title}: ${datumLabel}` : spoken}
  onkeydown={(event) => datumKey(event, Math.min(active, choices.length - 1), choices.length,
    (next) => (active = next), pickCurrent)}
  onclick={(event) => {
    if (event.detail === 0 && current) {
      event.stopPropagation();
      pickCurrent();
      return;
    }
    if (chart?.pick(event)) event.stopPropagation();
  }}
>
  <div class="canvas" bind:this={host}></div>
  {#if current}<span class="keyboard-datum" aria-hidden="true">{datumLabel}</span>{/if}
</div>

<style>
  .chart:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .keyboard-datum {
    display: none;
    position: absolute;
    inset: var(--space-2) var(--space-2) auto auto;
    max-width: calc(100% - 2 * var(--space-2));
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    color: var(--text-primary);
    background: var(--surface-elevated);
    font-size: 0.75rem;
    pointer-events: none;
  }

  .chart:focus-visible .keyboard-datum {
    display: block;
  }

  .canvas {
    width: 100%;
    height: 100%;
  }

  .chart {
    position: relative;
    width: 100%;
    height: 220px;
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
