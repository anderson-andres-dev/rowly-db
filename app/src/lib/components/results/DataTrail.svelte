<script lang="ts">
  import { ChevronDown, ChevronRight, ChevronUp, CodeXml, X } from "@lucide/svelte";
  import { AGENT_NAMES } from "$lib/agent/bridge";
  import type { LiveTab } from "$lib/data/liveData";
  import { numberFormat, t } from "$lib/i18n";
  import { tooltip } from "$lib/tooltip";

  // Sobre la grilla: los pasos por los que se llego a estas filas, lo
  // resaltado y los cambios que propone el agente. Sin nada de eso no existe.
  let { live, base, shared = false, missing = [], pending, deleting, inserting, busy, onstep, onsql, onrow, onunmark, ondiscard, onreview, oncomplete }: {
    live: LiveTab;
    // El usuario tambien toco el borrador.
    shared?: boolean;
    // Columnas obligatorias que nadie lleno en las filas nuevas.
    missing?: string[];
    // Filas con cambios sin aplicar.
    pending: number;
    // De esas, las que se borran.
    deleting: number;
    // Y las que se agregan.
    inserting: number;
    busy: boolean;
    // La tabla de la que saldra el primer paso, mientras se consulta.
    base?: string;
    onstep: (index: number) => void;
    onsql: (sql: string) => void;
    onrow: (row: number) => void;
    onunmark: () => void;
    ondiscard: () => void;
    onreview: () => void;
    // Ir a la primera celda que falta.
    oncomplete: () => void;
  } = $props();

  let steps = $state<HTMLElement>();
  // La fila resaltada en la que se va, dentro de las que estan a la vista.
  let position = $state(0);

  const marked = $derived(live.mark ? [...live.mark.rows].sort((a, b) => a - b) : []);
  const proposal = $derived(pending > 0 ? live.proposal : null);
  // Que cambio con este paso, en palabras.
  const changed = $derived.by(() => {
    const { names = [], rows = null } = live.change ?? {};
    const parts: string[] = [];
    if (names.length > 0) parts.push(`+ ${names.length > 2 ? $t("data.newColumns", { count: $numberFormat.format(names.length) }) : names.join(", ")}`);
    if (rows) parts.push($t("data.rowsChange", { before: $numberFormat.format(rows[0]), after: $numberFormat.format(rows[1]) }));
    return parts.join(", ");
  });
  const visible = $derived(live.steps.length > 0 || live.reading !== null || live.mark !== null || proposal !== null);

  $effect(() => {
    marked;
    position = 0;
  });

  // El paso en el que se esta, a la vista aunque el recorrido no quepa.
  $effect(() => {
    live.at;
    live.steps.length;
    live.reading;
    steps?.querySelector(".reading, [aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  function move(direction: 1 | -1) {
    position = (position + direction + marked.length) % marked.length;
    onrow(marked[position]);
  }
</script>

{#if visible}
  <div class="trail">
    {#if live.steps.length > 0 || live.reading !== null}
      <nav class="steps" aria-label={$t("data.steps")}>
        <ol bind:this={steps}>
          {#each live.reading === null ? live.steps : live.steps.slice(0, live.at + 1) as step, index (index)}
            <li class:later={index > live.at}>
              {#if index > 0}<ChevronRight size={12} aria-hidden="true" />{/if}
              <button
                type="button"
                class="step"
                aria-current={index === live.at ? "step" : undefined}
                disabled={busy && index !== live.at}
                onclick={() => index !== live.at && onstep(index)}>{step.label}</button
              >
            </li>
          {:else}
            {#if base}<li><span class="step">{base}</span></li>{/if}
          {/each}
          <!-- El paso que viene, ya en su sitio: al llegar las filas nada salta. -->
          {#if live.reading}
            <li class="reading"><ChevronRight size={12} aria-hidden="true" /><span class="step">{live.reading}</span></li>
          {/if}
        </ol>
        {#if live.steps.length > 0}
          <button type="button" class="icon" aria-label={$t("report.openSql")} use:tooltip={$t("report.openSql")} onclick={() => onsql(live.steps[live.at].sql)}>
            <CodeXml size={14} aria-hidden="true" />
          </button>
        {/if}
      </nav>
    {/if}
    {#if changed}<span class="change" role="status">{changed}</span>{/if}
    {#if live.mark}
      {@const { label, total } = live.mark}
      <div class="mark" role="group" aria-label={label}>
        <span class="swatch" aria-hidden="true"></span>
        <span class="label" use:tooltip={label}>{label}</span>
        <span class="count" role="status">
          {marked.length < total
            ? $t("data.inSight", { shown: $numberFormat.format(marked.length), count: $numberFormat.format(total) })
            : $t(total === 1 ? "results.stats.rowsOne" : "results.stats.rowsOther", { count: $numberFormat.format(total) })}
        </span>
        {#if marked.length > 1}
          <button type="button" class="icon" aria-label={$t("data.previous")} use:tooltip={$t("data.previous")} onclick={() => move(-1)}>
            <ChevronUp size={14} aria-hidden="true" />
          </button>
          <button type="button" class="icon" aria-label={$t("data.next")} use:tooltip={$t("data.next")} onclick={() => move(1)}>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        {/if}
        <button type="button" class="icon" aria-label={$t("data.unmark")} use:tooltip={$t("data.unmark")} onclick={onunmark}>
          <X size={13} aria-hidden="true" />
        </button>
      </div>
    {/if}
    {#if proposal}
      <div class="proposal" role="group" aria-labelledby="data-proposal">
        <span id="data-proposal" role="status">
          {shared ? $t("data.shared", { agent: AGENT_NAMES[proposal], count: $numberFormat.format(pending) }) : $t(`data.${deleting === pending ? "deletes" : inserting === pending ? "inserts" : "proposes"}${pending === 1 ? "One" : "Other"}`, { agent: AGENT_NAMES[proposal], count: $numberFormat.format(pending) })}{#if missing.length > 0}. {$t("data.missing", { columns: missing.join(", ") })}{/if}
        </span>
        <button type="button" class="action-button secondary small" disabled={busy} onclick={ondiscard}>{$t("data.discard")}</button>
        <button type="button" class="action-button primary small" disabled={busy} onclick={missing.length > 0 ? oncomplete : onreview}>{$t(missing.length > 0 ? "data.complete" : "data.review")}</button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .trail {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-5);
    min-height: 2.25rem;
    padding: var(--space-1) var(--space-3);
    background: var(--surface-content);
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .steps,
  .mark,
  .proposal {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: var(--space-1);
  }

  .steps {
    flex: 0 1 auto;
  }

  ol {
    display: flex;
    min-width: 0;
    margin: 0;
    padding: 0;
    overflow-x: auto;
    list-style: none;
    scrollbar-width: none;
  }

  li {
    display: flex;
    flex: none;
    align-items: center;
  }

  .step {
    max-width: 16rem;
    overflow: hidden;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: inherit;
    font: inherit;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }

  span.step {
    cursor: default;
  }

  .step[aria-current] {
    color: var(--text-primary);
    font-weight: 600;
    cursor: default;
  }

  /* Los pasos de despues del que se ve: se puede volver a ellos. */
  .later {
    font-style: italic;
  }

  button.step:not([aria-current], :disabled):hover,
  .icon:hover {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .step:focus-visible,
  .icon:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .icon {
    display: inline-flex;
    width: 1.5rem;
    height: 1.5rem;
    flex: none;
    align-items: center;
    justify-content: center;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: inherit;
    cursor: pointer;
  }

  .change {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  /* El mismo trazo con que la grilla marca cada fila. */
  .swatch {
    width: 3px;
    height: 1rem;
    flex: none;
    background: var(--accent);
  }

  .label {
    overflow: hidden;
    max-width: 18rem;
    margin-left: var(--space-1);
    color: var(--text-primary);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count {
    margin-right: var(--space-1);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .proposal {
    gap: var(--space-2);
    margin-left: auto;
  }

  .proposal > span {
    margin-right: var(--space-1);
    color: var(--text-primary);
  }
</style>
