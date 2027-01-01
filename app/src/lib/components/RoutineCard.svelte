<script lang="ts">
  import HoverCard from "$lib/components/HoverCard.svelte";
  import { numberFormat, t } from "$lib/i18n";
  import type { ExplorerRoutine, RoutineParameter } from "$lib/types";

  // La ficha de una rutina del explorador: un parametro por fila y lo que
  // devuelve, en vez de la firma corrida.
  let { routine, anchor }: { routine: ExplorerRoutine; anchor: HTMLElement } = $props();

  const PARAMETERS = 16;
  const MODES: Record<RoutineParameter["mode"], string> = { in: "", out: "OUT", inOut: "INOUT", variadic: "VARIADIC" };
  const parameters = $derived(routine.parameters ?? []);
  const shown = $derived(parameters.length > PARAMETERS + 1 ? parameters.slice(0, PARAMETERS) : parameters);
</script>

<HoverCard {anchor}>
  <strong>{routine.name}</strong>
  {#if shown.length > 0}
    <ul>
      {#each shown as parameter, index (index)}
        <li>
          <span class:quiet={!parameter.name}>{parameter.name ?? `$${index + 1}`}</span>
          {#if MODES[parameter.mode]}<small>{MODES[parameter.mode]}</small>{/if}
          {#if parameter.hasDefault}<small>DEFAULT</small>{/if}
          <code>{parameter.dataType}</code>
        </li>
      {/each}
      {#if shown.length < parameters.length}
        <li class="quiet">{$t("explorer.card.more", { count: $numberFormat.format(parameters.length - shown.length) })}</li>
      {/if}
    </ul>
  {/if}
  {#if routine.returnType}
    <div class="returns"><small>RETURNS</small><code>{routine.returnType}</code></div>
  {/if}
</HoverCard>

<style>
  strong {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li,
  .returns {
    display: flex;
    min-width: 0;
    min-height: 1.375rem;
    align-items: center;
    gap: var(--space-2);
  }

  li span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  small {
    flex-shrink: 0;
    color: var(--text-secondary);
    font-size: 0.6875rem;
  }

  code {
    max-width: 65%;
    flex-shrink: 0;
    margin-left: auto;
    overflow: hidden;
    color: var(--text-secondary);
    font-family: var(--font-mono);
    font-size: 0.75rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .returns code {
    color: var(--text-primary);
  }

  .quiet {
    color: var(--text-secondary);
  }
</style>
