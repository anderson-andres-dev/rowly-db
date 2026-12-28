<script lang="ts">
  import { Columns2, Key } from "@lucide/svelte";
  import { tick } from "svelte";
  import { numberFormat, t } from "$lib/i18n";
  import type { TableReferences } from "$lib/connections/tableReferences";
  import type { ExplorerTable } from "$lib/types";

  // La ficha de una tabla del explorador, junto a su fila: columnas, tipos y
  // con que tablas se relaciona, sin desplegarla.
  let { table, references, anchor }: { table: ExplorerTable; references: TableReferences; anchor: HTMLElement } = $props();

  const COLUMNS = 12;
  const LINKS = 3;
  const foreign = $derived(new Set(table.foreignKeys.map((key) => key.column)));
  const shown = $derived(table.columns.length > COLUMNS + 1 ? table.columns.slice(0, COLUMNS) : table.columns);
  let card = $state<HTMLElement>();
  let place = $state<{ left: number; top: number } | null>(null);

  $effect(() => {
    table;
    const row = anchor.getBoundingClientRect();
    void tick().then(() => {
      if (!card) return;
      place = { left: row.right + 6, top: Math.max(8, Math.min(row.top - 4, window.innerHeight - card.offsetHeight - 8)) };
    });
  });
</script>

{#snippet links(label: string, list: string[])}
  {#if list.length > 0}
    <p>
      <span>{label}</span>
      {#each list.slice(0, LINKS) as link (link)}<code>{link}</code>{/each}
      {#if list.length > LINKS}<span>{$t("explorer.card.more", { count: $numberFormat.format(list.length - LINKS) })}</span>{/if}
    </p>
  {/if}
{/snippet}

<div class="ui-menu table-card" role="tooltip" bind:this={card} style:left={`${place?.left ?? 0}px`} style:top={`${place?.top ?? 0}px`} style:visibility={place ? "visible" : "hidden"}>
  <header>
    <strong>{table.name}</strong>
    <span>{$t(table.columns.length === 1 ? "results.stats.columnsOne" : "results.stats.columnsOther", { count: $numberFormat.format(table.columns.length) })}</span>
  </header>
  {#if table.comment}<p class="comment">{table.comment}</p>{/if}
  <ul>
    {#each shown as column (column.name)}
      <li>
        {#if column.isPrimaryKey}<Key size={13} class="primary" aria-hidden="true" />
        {:else if foreign.has(column.name)}<Key size={13} class="foreign" aria-hidden="true" />
        {:else}<Columns2 size={13} aria-hidden="true" />{/if}
        <span>{column.name}</span>
        <code>{column.dataType}</code>
      </li>
    {/each}
    {#if shown.length < table.columns.length}
      <li class="rest">{$t("explorer.card.more", { count: $numberFormat.format(table.columns.length - shown.length) })}</li>
    {/if}
  </ul>
  {#if references.to.length > 0 || references.from.length > 0}
    <footer>
      {@render links($t("explorer.card.to"), references.to)}
      {@render links($t("explorer.card.from"), references.from)}
    </footer>
  {/if}
</div>

<style>
  .table-card {
    position: fixed;
    z-index: 1000;
    width: 18rem;
    gap: var(--space-2);
    padding: var(--space-3);
    pointer-events: none;
  }

  header,
  li {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: var(--space-2);
  }

  strong {
    min-width: 0;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  header span {
    flex-shrink: 0;
    margin-left: auto;
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  p {
    margin: 0;
  }

  .comment,
  .rest {
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    min-height: 1.375rem;
  }

  li :global(svg) {
    flex-shrink: 0;
    color: var(--text-secondary);
  }

  li :global(.primary) {
    color: var(--key-primary);
  }

  li :global(.foreign) {
    color: var(--accent);
  }

  li span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  code {
    font-family: var(--font-mono);
    font-size: 0.75rem;
  }

  li code {
    max-width: 50%;
    flex-shrink: 0;
    margin-left: auto;
    overflow: hidden;
    color: var(--text-secondary);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  footer {
    display: grid;
    gap: var(--space-2);
    padding-top: var(--space-2);
    border-top: 1px solid var(--grid-line);
  }

  footer p {
    display: grid;
    gap: 2px;
  }

  footer p span {
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  footer code {
    overflow-wrap: anywhere;
  }
</style>
