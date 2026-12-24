<script lang="ts">
  import { locale, t } from "$lib/i18n";
  import { partsOf, ranking, topOf, type Dataset } from "$lib/report/data";
  import type { CategoryNode } from "$lib/report/schema";
  import { tooltip } from "$lib/tooltip";
  import { formatNumber, valueUnit } from "$lib/report/labels";

  // Un ranking con barras, o las partes de un total con su leyenda.
  let { node, data, label, previous, before, ondatum, chosen = null, hint = null }: {
    label: string;
    node: CategoryNode;
    data: Dataset;
    // El mes anterior, solo si se compara.
    previous: Dataset | null;
    before: string | null;
    // Se toco una fila por su nombre.
    ondatum: (name: string) => void;
    // La fila elegida: las demas se atenuan.
    chosen?: string | null;
    // Que hace tocar una fila, si se puede.
    hint?: ((name: string) => string) | null;
  } = $props();

  const pick = (event: MouseEvent, item: { name: string | null }) => {
    if (!item.name?.trim() || window.getSelection()?.toString()) return;
    event.stopPropagation();
    ondatum(item.name);
  };

  let expanded = $state(false);

  const { all, old, share } = $derived(ranking(data, previous, node));
  const rows = $derived(expanded ? all : topOf(all));
  const shown = $derived(all.map(({ value }) => value));
  const parts = $derived(partsOf(data, node));
  const name = (item: { name: string | null }) => item.name?.trim() || $t("report.noName");
  // Con la elegida fuera de la lista no se atenua nada.
  const present = $derived(chosen !== null && all.some((item) => item.name === chosen));
  const dimmed = (item: { name: string | null }) => present && item.name !== chosen;
</script>

<span class="report-label">
  {label}
  {#if old}<span class="before"><i></i>{before}</span>{/if}
</span>
<!-- Tocar una fila elige su dato. Con el teclado, en la cabecera. -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
{#if node.type === "barList"}
  <div class="rank">
    {#each rows as item, index (index)}
      <div class="row" class:pickable={!!item.name?.trim()} class:dimmed={dimmed(item)} onclick={(event) => pick(event, item)}>
        <span class="name" use:tooltip={{ label: item.name?.trim() && hint ? hint(item.name) : name(item), focus: false }}>{name(item)}</span>
        <em>{valueUnit(formatNumber(item.value, $locale, shown), node.unit)}</em>
        <div
          class="track"
          use:tooltip={old ? { label: `${before}: ${formatNumber(old.get(item.name) ?? 0, $locale, shown)}`, focus: false } : null}
        >
          <i style:--share={share(item.value).toFixed(3)}></i>
          {#if (old?.get(item.name) ?? 0) > 0}<u style:--before={share(old!.get(item.name)!).toFixed(3)}></u>{/if}
        </div>
      </div>
    {/each}
    {#if topOf(all).length < all.length}
      <button type="button" class="more" aria-expanded={expanded} onclick={(event) => { event.stopPropagation(); expanded = !expanded; }}>
        {expanded ? $t("report.less") : $t("report.more", { count: formatNumber(all.length - topOf(all).length, $locale) })}
      </button>
    {/if}
  </div>
{:else}
  <div class="stack" aria-hidden="true">
    {#each parts as item, index (index)}
      <i style:flex-grow={item.value / (parts[0]?.value || 1)} style:opacity={item.opacity}></i>
    {/each}
  </div>
  <div class="legend">
    {#each parts as item, index (index)}
      <div class:pickable={!item.rest && !!item.name?.trim()} class:dimmed={dimmed(item)} onclick={(event) => pick(event, item)}>
        <i style:opacity={item.opacity}></i>
        <span class="name">{item.rest ? $t("report.others") : name(item)}</span>
        <em>{valueUnit(formatNumber(item.value, $locale, shown), node.unit)}</em>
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

  /* La marca del mes anterior, para saber que es la raya de cada barra. */
  .before {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: var(--space-3);
  }

  .before i {
    width: 2px;
    height: 10px;
    background: var(--text-primary);
  }

  .pickable {
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .row,
  .legend > div {
    transition: opacity var(--duration-fast);
  }

  .dimmed:not(:hover) {
    opacity: 0.45;
  }

  .pickable:hover .name {
    text-decoration: underline;
    text-underline-offset: 3px;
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
