<script lang="ts">
  import { locale, t } from "$lib/i18n";
  import { measure, type Dataset } from "$lib/report/data";
  import type { FiguresNode, MetricNode } from "$lib/report/schema";
  import { formatNumber, withUnit } from "./format";

  // La cifra protagonista, con su variacion, o las cifras menores.
  let { node, data, previous, label, rowsLabel, before }: {
    node: MetricNode | FiguresNode;
    data: Record<string, Dataset>;
    previous: Record<string, Dataset>;
    // Lo que dice de si misma: de que mes es, o que faltan filas.
    label: string;
    rowsLabel: (label: string, dataset: string) => string;
    // El mes contra el que se compara, abreviado.
    before: string | null;
  } = $props();

  const show = (value: number | null) => (value === null ? "–" : formatNumber(value, $locale));
  const value = $derived(node.type === "metric" ? measure(data[node.dataset], node) : null);
  const change = $derived.by(() => {
    if (node.type !== "metric" || value === null || !before || !previous[node.dataset] || previous[node.dataset].truncated || data[node.dataset].truncated) return null;
    const old = measure(previous[node.dataset], node);
    return old === null || old <= 0 ? null : value / old - 1;
  });
  const percent = $derived(
    change === null ? "" : new Intl.NumberFormat($locale, { style: "percent", maximumFractionDigits: 0 }).format(Math.abs(change)),
  );
</script>

{#if node.type === "metric"}
  <span class="report-label">{label}</span>
  <b class="hero">{show(value)}</b>
  {#if change !== null}
    <span class="delta" class:down={change < 0}>
      {$t("report.versus", { change: `${change < 0 ? "▼" : "▲"} ${percent}`, month: before! })}
    </span>
  {/if}
{:else}
  <div class="figures">
    {#each node.items as item, index (index)}
      <div>
        <small>{withUnit(rowsLabel(item.label, item.dataset), item.unit)}</small>
        <b>{show(measure(data[item.dataset], item))}</b>
      </div>
    {/each}
  </div>
{/if}

<style>
  .hero {
    display: block;
    overflow-wrap: anywhere;
    font-size: clamp(1.75rem, 7cqi, 2.75rem);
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

  .delta.down {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
    color: var(--danger);
  }

  .figures {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4) 40px;
  }

  .figures b {
    display: block;
    font-size: 1.5rem;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    line-height: 1.2;
  }

  small {
    color: var(--text-secondary);
    font-size: 0.75rem;
  }
</style>
