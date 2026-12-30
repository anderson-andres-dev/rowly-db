<script lang="ts">
  import { Columns2, Key } from "@lucide/svelte";
  import HoverCard from "$lib/components/HoverCard.svelte";
  import { numberFormat, t } from "$lib/i18n";
  import type { TableReference, TableReferences } from "$lib/connections/tableReferences";
  import type { ExplorerTable } from "$lib/types";

  // La ficha de una tabla del explorador, junto a su fila: columnas, tipos y
  // con que tablas se relaciona, sin desplegarla.
  let { table, references, anchor }: { table: ExplorerTable; references: TableReferences; anchor: HTMLElement } = $props();

  const COLUMNS = 12;
  const LINKS = 4;
  const foreign = $derived(new Set(table.foreignKeys.map((key) => key.column)));
  const shown = $derived(table.columns.length > COLUMNS + 1 ? table.columns.slice(0, COLUMNS) : table.columns);
</script>

{#snippet links(label: string, list: TableReference[], incoming: boolean)}
  {#if list.length > 0}
    <section>
      <h4>{label}</h4>
      <dl class:incoming>
        {#each list.slice(0, LINKS) as link, index (index)}
          {#if incoming}
            <dt>{link.table}</dt>
            <dd class="quiet">{link.otherColumns ?? link.columns}</dd>
          {:else}
            <dt>{link.columns}</dt>
            <dd>{link.table}{#if link.otherColumns}<span class="quiet">.{link.otherColumns}</span>{/if}</dd>
          {/if}
        {/each}
      </dl>
      {#if list.length > LINKS}<p>{$t("explorer.card.more", { count: $numberFormat.format(list.length - LINKS) })}</p>{/if}
    </section>
  {/if}
{/snippet}

<HoverCard {anchor}>
  <header>
    <strong>{table.name}</strong>
    <span>{$t(table.columns.length === 1 ? "results.stats.columnsOne" : "results.stats.columnsOther", { count: $numberFormat.format(table.columns.length) })}</span>
  </header>
  <ul>
    {#each shown as column (column.name)}
      <li>
        {#if column.isPrimaryKey}<Key size={14} class="primary" aria-hidden="true" />
        {:else if foreign.has(column.name)}<Key size={14} class="foreign" aria-hidden="true" />
        {:else}<Columns2 size={14} aria-hidden="true" />{/if}
        <span>{column.name}</span>
        <code>{column.dataType}</code>
      </li>
    {/each}
    {#if shown.length < table.columns.length}
      <li class="rest">{$t("explorer.card.more", { count: $numberFormat.format(table.columns.length - shown.length) })}</li>
    {/if}
  </ul>
  {@render links($t("explorer.card.to"), references.to, false)}
  {@render links($t("explorer.card.from"), references.from, true)}
</HoverCard>

<style>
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

  .rest,
  section p {
    color: var(--text-secondary);
    font-size: 0.75rem;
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
    max-width: 65%;
    flex-shrink: 0;
    margin-left: auto;
    overflow: hidden;
    color: var(--text-secondary);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  section {
    display: grid;
    gap: var(--space-1);
    padding-top: var(--space-3);
    border-top: 1px solid var(--grid-line);
  }

  h4 {
    margin: 0;
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 500;
  }

  /* Dos columnas alineadas y una linea por clave: lo largo se corta. */
  dl {
    display: grid;
    grid-template-columns: fit-content(45%) minmax(0, 1fr);
    margin: 0;
    column-gap: var(--space-4);
    line-height: 1.375rem;
  }

  dt,
  dd {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  dd {
    text-align: right;
  }

  dl.incoming {
    grid-template-columns: minmax(0, 1fr) fit-content(45%);
  }

  .quiet {
    color: var(--text-secondary);
  }
</style>
