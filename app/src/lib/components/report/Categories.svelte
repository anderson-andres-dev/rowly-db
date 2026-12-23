<script lang="ts">
  import { locale, t } from "$lib/i18n";
  import { categories, type Dataset } from "$lib/report/data";
  import type { CategoryNode } from "$lib/report/schema";
  import { tooltip } from "$lib/tooltip";
  import { formatNumber, withUnit } from "./format";

  // Un ranking con barras, o las partes de un total con su leyenda.
  let { node, data, previous, before }: {
    node: CategoryNode;
    data: Dataset;
    // El mes anterior, solo si se compara.
    previous: Dataset | null;
    before: string | null;
  } = $props();

  const TOP = 5;
  const PARTS = 6;
  let expanded = $state(false);

  const all = $derived(categories(data, node));
  const old = $derived(previous ? new Map(categories(previous, node).map((item) => [item.name, item.value])) : null);
  const max = $derived([...all.map((item) => item.value), ...(old?.values() ?? [])].reduce((a, b) => Math.max(a, b), 0) || 1);
  const rows = $derived(expanded ? all : all.slice(0, TOP));
  const share = (value: number) => Math.max(0, value / max);

  // Una parte negativa no es parte de un total.
  const parts = $derived.by(() => {
    const positive = all.filter((item) => item.value > 0);
    if (positive.length <= PARTS) return positive.map((item) => ({ ...item, rest: false }));
    const rest = positive.slice(PARTS - 1).reduce((sum, item) => sum + item.value, 0);
    return [...positive.slice(0, PARTS - 1).map((item) => ({ ...item, rest: false })), { name: null, value: rest, rest: true }];
  });
  // Un solo tono, repartido segun cuantas partes haya.
  const opacity = (index: number) => (parts.length <= 3 ? [1, 0.62, 0.34][index] : 1 - (index * 0.72) / (parts.length - 1));
  const name = (item: { name: string | null }) => item.name?.trim() || $t("report.noName");
</script>

<span class="report-label">{withUnit(node.label, node.unit)}</span>
{#if node.type === "barList"}
  <div class="rank">
    {#each rows as item, index (index)}
      <div class="row">
        <span class="name" use:tooltip={{ label: name(item), focus: false }}>{name(item)}</span>
        <em>{formatNumber(item.value, $locale)}</em>
        <div
          class="track"
          use:tooltip={old ? { label: `${before}: ${formatNumber(old.get(item.name) ?? 0, $locale)}`, focus: false } : null}
        >
          <i style:--share={share(item.value).toFixed(3)}></i>
          {#if (old?.get(item.name) ?? 0) > 0}<u style:--before={share(old!.get(item.name)!).toFixed(3)}></u>{/if}
        </div>
      </div>
    {/each}
    {#if all.length > TOP}
      <button type="button" class="more" onclick={(event) => { event.stopPropagation(); expanded = !expanded; }}>
        {expanded ? $t("report.less") : $t("report.more", { count: formatNumber(all.length - TOP, $locale) })}
      </button>
    {/if}
  </div>
{:else}
  <div class="stack" aria-hidden="true">
    {#each parts as item, index (index)}
      <i style:flex-grow={item.value / (parts[0]?.value || 1)} style:opacity={opacity(index)}></i>
    {/each}
  </div>
  <div class="legend">
    {#each parts as item, index (index)}
      <div>
        <i style:opacity={opacity(index)}></i>
        <span class="name">{item.rest ? $t("report.others") : name(item)}</span>
        <em>{formatNumber(item.value, $locale)}</em>
      </div>
    {/each}
  </div>
{/if}

<style>
  .rank,
  .legend {
    display: grid;
    gap: var(--space-2);
    font-size: 0.8125rem;
  }

  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--space-1) var(--space-3);
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  em {
    font-style: normal;
    font-variant-numeric: tabular-nums;
  }

  .track {
    position: relative;
    grid-column: 1 / -1;
    height: 6px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--text-primary) 6%, transparent);
  }

  .track i {
    position: absolute;
    inset: 0;
    border-radius: 3px;
    background: var(--accent);
    clip-path: inset(0 calc(100% - var(--share) * 100%) 0 0 round 3px);
    transition: clip-path 500ms var(--report-soft);
  }

  /* El mes anterior: una marca que sobresale de la barra. */
  .track u {
    position: absolute;
    top: -2px;
    bottom: -2px;
    left: calc(var(--before) * 100% - 1px);
    width: 2px;
    background: var(--text-primary);
    opacity: 0.7;
  }

  .more {
    justify-self: start;
    padding: 0;
    border: 0;
    border-radius: 2px;
    background: none;
    color: var(--text-secondary);
    cursor: pointer;
    font: inherit;
    font-size: 0.75rem;
  }

  .more:hover {
    color: var(--text-primary);
  }

  .more:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .stack {
    display: flex;
    gap: 2px;
    height: 12px;
    margin-bottom: var(--space-3);
    border-radius: 6px;
    overflow: hidden;
  }

  .stack i {
    min-width: 2px;
    flex-basis: 0;
    background: var(--accent);
    transition: flex-grow 500ms var(--report-soft);
  }

  .legend div {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .legend i {
    width: 8px;
    height: 8px;
    flex: none;
    border-radius: 2px;
    background: var(--accent);
  }

  .legend em {
    margin-left: auto;
  }

  @media (prefers-reduced-motion: reduce) {
    .track i,
    .stack i {
      transition: none;
    }
  }
</style>
