<script lang="ts">
  import { locale, t } from "$lib/i18n";
  import { measure, type Dataset } from "$lib/report/data";
  import type { FiguresNode, Measure, MetricNode } from "$lib/report/schema";
  import { exactNumber, formatNumber, labelUnit, valueUnit, variation } from "$lib/report/labels";

  // La cifra protagonista o las menores, cada una con su variacion.
  let { node, data, previous, label, rowsLabel, month }: {
    node: MetricNode | FiguresNode;
    data: Record<string, Dataset>;
    previous: Record<string, Dataset>;
    // Lo que dice de si misma: de que mes es, o que faltan filas.
    label: string;
    rowsLabel: (label: string, dataset: string) => string;
    // El mes que se ve: se compara con el anterior.
    month: string | null;
  } = $props();

  const show = (item: Measure) => {
    const value = measure(data[item.dataset], item);
    if (value === null) return "–";
    // Un importe con centavos no se redondea en la cifra protagonista.
    const cents = node.type === "metric" && !Number.isInteger(value);
    return valueUnit(cents ? exactNumber(value, $locale) : formatNumber(value, $locale), item.unit);
  };
  function changeOf(item: Measure) {
    const [now, before] = [data[item.dataset], previous[item.dataset]];
    if (!month || !before || before.truncated || now.truncated) return null;
    return variation(measure(now, item), measure(before, item), item.unit, month, $t, $locale);
  }
  const change = $derived(node.type === "metric" ? changeOf(node) : null);
</script>

{#if node.type === "metric"}
  <span class="report-label">{label}</span>
  <b class="hero">{show(node)}</b>
  {#if change !== null}
    <span class="delta" class:down={change.tone === "down"} class:same={change.tone === "same"}>
      {change.text}
    </span>
  {/if}
{:else}
  <div class="figures" style:--columns={Math.min(4, node.items.length)}>
    {#each node.items as item, index (index)}
      {@const moved = changeOf(item)}
      <div>
        <small>{labelUnit(rowsLabel(item.label, item.dataset), item.unit)}</small>
        <b>{show(item)}</b>
        {#if moved !== null}<small>{moved.text}</small>{/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .hero {
    display: block;
    overflow-wrap: anywhere;
    font-size: clamp(2.5rem, 8cqi, 4.5rem);
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    letter-spacing: -0.04em;
    line-height: 1;
  }

  .delta {
    display: inline-block;
    margin-top: var(--space-2);
    padding: 2px var(--space-2);
    border-radius: 999px;
    background: color-mix(in srgb, var(--success) 14%, transparent);
    color: var(--success);
    font-size: 0.75rem;
    font-weight: 600;
  }

  .delta.same {
    background: none;
    padding-inline: 0;
    color: var(--text-secondary);
  }

  .delta.down {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
    color: var(--danger);
  }

  .figures {
    display: grid;
    /* Las filas comparten columnas: las cifras quedan una bajo otra. */
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    gap: var(--space-6);
  }

  .figures b {
    display: block;
    overflow-wrap: anywhere;
    font-size: clamp(1.375rem, 3.4cqi, 2rem);
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    line-height: 1.2;
  }

  /* De cuatro a dos, sin pasar por tres y una. */
  @container (max-width: 680px) {
    .figures {
      grid-template-columns: repeat(min(2, var(--columns)), minmax(0, 1fr));
    }
  }

  @container (max-width: 280px) {
    .figures {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  small {
    display: block;
    color: var(--text-secondary);
    font-size: 0.75rem;
  }
</style>
