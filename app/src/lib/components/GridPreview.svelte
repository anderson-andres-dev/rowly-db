<script lang="ts">
  import { Type } from "@lucide/svelte";
  import ObjectIcon from "$lib/components/icons/ObjectIcon.svelte";
  import { highlightSql } from "$lib/editor/highlight";
  import { serializeSelection } from "$lib/results/gridClipboard";
  import { copySettings } from "$lib/stores/copyFormat";
  import { gridSettings } from "$lib/stores/gridSettings";

  // Lo que hacen los ajustes de resultados: una tabla de ejemplo con sus filas
  // y, al lado, lo que copiarian las elegidas, con la funcion real.
  const COLUMNS = [
    { name: "id", type: "int" },
    { name: "name", type: "varchar" },
    { name: "city", type: "varchar" },
  ];
  const ROWS = [
    ["1", "Ana Torres", "Quito"],
    ["2", "Bruno Díaz", "Lima"],
    ["3", "Carla Mena", "Bogotá"],
    ["4", "Diego Ruiz", "Madrid"],
    ["5", "Elena Vega", "Cuenca"],
    ["6", "Fabio Lima", "Recife"],
    ["7", "Gina Paz", "La Paz"],
    ["8", "Hugo Sáenz", "Panamá"],
    ["9", "Inés Mora", "Loja"],
    ["10", "Joel Cruz", "Cali"],
  ];
  const SELECTED = 4;

  const copied = $derived(
    serializeSelection(
      COLUMNS,
      ROWS.slice(0, SELECTED).map((row) => row.map((value) => ({ kind: "text" as const, value }))),
      { ...$copySettings, tableName: "customers" },
    ),
  );
</script>

<div class="samples" aria-hidden="true">
  <div class="ui-panel table" class:striped={$gridSettings.rowStyle === "striped"}>
    <div class="row head">
      <span class="num">id <ObjectIcon kind="key" size={12} class="key" /></span>
      <span><Type size={12} /> name</span>
      <span><Type size={12} /> city</span>
    </div>
    {#each ROWS as row, index (row[0])}
      <div class="row" class:selected={index < SELECTED}>
        <span class="num">{row[0]}</span><span>{row[1]}</span><span>{row[2]}</span>
      </div>
    {/each}
  </div>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -->
  <pre class="ui-panel">{#if $copySettings.format === "sql"}{@html highlightSql(copied)}{:else}{copied}{/if}</pre>
</div>

<style>
  .samples {
    display: grid;
    height: 100%;
    grid-template-rows: minmax(0, 1fr);
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--frame-gap);
  }

  .table {
    overflow: hidden;
    font-size: 0.8125rem;
    mask-image: linear-gradient(#000 calc(100% - 2rem), transparent);
  }

  .row {
    display: grid;
    height: 1.75rem;
    grid-template-columns: 3.75rem minmax(0, 1.3fr) minmax(0, 1fr);
  }

  .row > span {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 6px;
    padding: 0 var(--space-3);
    border-right: 1px solid var(--grid-line);
    border-bottom: 1px solid var(--grid-line);
    white-space: nowrap;
  }

  .row > span:last-child {
    border-right: 0;
  }

  .row .num {
    justify-content: flex-end;
    font-variant-numeric: tabular-nums;
  }

  .head {
    background: color-mix(in srgb, var(--text-primary) 5%, transparent);
    font-weight: 500;
  }

  .head :global(svg) {
    color: var(--text-secondary);
  }

  .head :global(.key) {
    color: var(--key-primary);
  }

  .striped .row:nth-child(odd):not(.head) {
    background: color-mix(in srgb, var(--text-primary) 4%, transparent);
  }

  .table .row.selected {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }

  pre {
    margin: 0;
    padding: var(--space-3) var(--space-4);
    box-sizing: border-box;
    overflow: hidden;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    line-height: 1.6;
    overflow-wrap: anywhere;
    mask-image: linear-gradient(#000 calc(100% - 2rem), transparent);
    tab-size: 14;
    white-space: pre-wrap;
  }

  pre :global(.s-kw) {
    color: var(--syntax-keyword, var(--text-primary));
  }

  pre :global(.s-str) {
    color: var(--syntax-string, var(--text-primary));
  }

  pre :global(.s-num) {
    color: var(--syntax-number, var(--text-primary));
  }
</style>
