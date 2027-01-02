<script lang="ts">
  import { chartData, datumKey } from "./datumKeys";
  import { formatNumber } from "$lib/report/labels";
  import { onMount } from "svelte";
  import { locale, numberFormat, t } from "$lib/i18n";
  import type { mountChart } from "$lib/report/chart";
  import { chartHeight } from "$lib/report/charts/catalog";
  import { describeChart } from "$lib/report/charts/describe";
  import type { ChartInput, Note } from "$lib/report/charts/view";
  import type { Dataset } from "$lib/report/data";
  import type { ChartNode } from "$lib/report/schema";
  import { chartPalette, shellPalette } from "$lib/theming/theme";

  // Una pieza `chart`: monta el dibujo, lo actualiza y lo suelta.
  let { node, data, label, month, tones, onmonth, ondatum }: {
    node: ChartNode;
    data: Dataset;
    label: string;
    // El mes elegido, si el grafico lo marca.
    month: string | null;
    // El color de cada nombre en todo el reporte.
    tones: Map<string, number>;
    onmonth: (month: string) => void;
    // Se toco un dato por su nombre.
    ondatum: (name: string) => void;
  } = $props();

  let active = $state(0);
  let choices = $state.raw<ReturnType<typeof chartData>>([]);
  const current = $derived(choices[Math.min(active, choices.length - 1)]);
  const display = (value: unknown): string =>
    Array.isArray(value) ? value.map(display).join(", ") : typeof value === "number" ? formatNumber(value, $locale) : String(value ?? "–");
  const datumLabel = $derived(current ? `${current.name}: ${display(current.value)}` : "");
  let host = $state<HTMLElement>();
  let note = $state<Note | null>(null);
  // El que pide el dibujo, si depende del ancho.
  let fitted = $state<number | null>(null);
  // Lo que no cupo, para que nadie lea el dibujo como el total.
  let shown = $state<[number, number] | null>(null);
  let chart: ReturnType<typeof mountChart> | null = null;

  const height = $derived(chartHeight(node.kind, data, node));
  const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const input = $derived<ChartInput>({
    node,
    data,
    palette: $shellPalette,
    colors: $chartPalette,
    tones,
    font: getComputedStyle(document.documentElement).getPropertyValue("--font-family"),
    locale: $locale,
    t: $t,
    month,
    pickable: node.parameter !== undefined,
    still: reduced(),
  });
  const partial = $derived(shown ? $t("charts.shown", { shown: $numberFormat.format(shown[0]), total: $numberFormat.format(shown[1]) }) : null);
  const spoken = $derived(note ? `${label}: ${$t(`charts.${note}`)}` : describeChart(node, data, label, $locale));

  function pickCurrent() {
    if (current?.month) onmonth(current.month);
    else if (current) ondatum(current.name);
  }

  onMount(() => {
    let gone = false;
    void import("$lib/report/chart").then((module) => {
      if (gone || !host) return;
      chart = module.mountChart(host, input, (picked) => onmonth(picked), (found) => (note = found), (built) => {
        fitted = built.height ?? null;
        shown = built.shown ?? null;
        choices = chartData(built, input.pickable);
      });
    });
    return () => {
      gone = true;
      chart?.destroy();
    };
  });

  $effect(() => {
    const next = input;
    chart?.update(next);
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div
  class="chart"
  style:height={`${fitted ?? height}px`}
  role={current ? "button" : "img"}
  tabindex={current ? 0 : undefined}
  aria-label={current ? `${label}: ${datumLabel}` : spoken}
  onkeydown={(event) => datumKey(event, Math.min(active, choices.length - 1), choices.length,
    (next) => (active = next), pickCurrent)}
  onclick={(event) => {
    if (event.detail === 0 && current) {
      event.stopPropagation();
      pickCurrent();
      return;
    }
    const picked = chart?.pick(event);
    if (!picked?.taken && !picked?.name) return;
    event.stopPropagation();
    if (picked.name) ondatum(picked.name);
  }}
>
  <div class="canvas" class:hidden={note !== null} bind:this={host}></div>
  {#if current}<span class="keyboard-datum" aria-hidden="true">{datumLabel}</span>{/if}
  {#if note}<span class="note">{$t(`charts.${note}`)}</span>{/if}
</div>
{#if partial}<p class="partial">{partial}</p>{/if}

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

  .chart {
    position: relative;
    width: 100%;
    min-width: 0;
  }

  .canvas {
    width: 100%;
    height: 100%;
  }

  .canvas.hidden {
    visibility: hidden;
  }

  .partial {
    margin: var(--space-1) 0 0;
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .note {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-secondary);
    font-size: 0.8125rem;
    text-align: center;
  }
</style>
