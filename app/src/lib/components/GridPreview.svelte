<script lang="ts">
  import { KeyRound, Type } from "@lucide/svelte";
  import { gridSettings } from "$lib/stores/gridSettings";

  // Como se veran las filas del resultado: una tabla de ejemplo que cambia con
  // el ajuste. Llena el panel; lo que no entra se corta.
  const CUSTOMERS = ["Ana Torres", "Bruno Díaz", "Carla Mena", "Diego Ruiz", "Elena Vega", "Fabio Lima", "Gina Paz", "Hugo Sáenz", "Inés Mora", "Joel Cruz"];
  const ROWS = Array.from({ length: 30 }, (_, index) => {
    const name = CUSTOMERS[index % CUSTOMERS.length];
    return { id: index + 1, name, email: `${name.normalize("NFD").replace(/[^a-z ]/gi, "").toLowerCase().replace(" ", ".")}@example.com` };
  });
</script>

<div class="sample" class:striped={$gridSettings.rowStyle === "striped"} aria-hidden="true">
  <div class="row head">
    <span></span>
    <span class="num">id <KeyRound size={12} class="key" /></span>
    <span><Type size={12} /> name</span>
    <span><Type size={12} /> email</span>
  </div>
  {#each ROWS as row (row.id)}
    <div class="row">
      <span class="index">{row.id}</span>
      <span class="num">{row.id}</span>
      <span>{row.name}</span>
      <span>{row.email}</span>
    </div>
  {/each}
</div>

<style>
  .sample {
    height: 100%;
    overflow: hidden;
    color: var(--text-primary);
    font-size: 0.8125rem;
    mask-image: linear-gradient(#000 calc(100% - 3rem), transparent);
  }

  .row {
    display: grid;
    height: 1.75rem;
    grid-template-columns: 2.75rem 6rem minmax(0, 1fr) minmax(0, 1.6fr);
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

  .row .index {
    justify-content: center;
    padding: 0;
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .head {
    background: color-mix(in srgb, var(--text-primary) 5%, transparent);
    font-weight: 600;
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
</style>
