<script lang="ts">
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

  onMount(() => {
    let gone = false;
    void import("$lib/report/chart").then((module) => {
      if (gone || !host) return;
      chart = module.mountChart(host, input, (picked) => onmonth(picked), (found) => (note = found), (built) => {
        fitted = built.height ?? null;
        shown = built.shown ?? null;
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

<span class="report-label">{label}</span>
<!-- El clic en un mes o en un dato lo elige; en el resto, señala la pieza. Con
     el teclado, los dos se eligen en la cabecera. -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="chart"
  style:height={`${fitted ?? height}px`}
  role="img"
  aria-label={spoken}
  onclick={(event) => {
    const picked = chart?.pick(event);
    if (!picked?.taken && !picked?.name) return;
    event.stopPropagation();
    if (picked.name) ondatum(picked.name);
  }}
>
  <div class="canvas" class:hidden={note !== null} bind:this={host}></div>
  {#if note}<span class="note">{$t(`charts.${note}`)}</span>{/if}
</div>
{#if partial}<p class="partial">{partial}</p>{/if}

<style>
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
