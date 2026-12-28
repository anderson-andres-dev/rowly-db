<script lang="ts">
  import { ChevronDown, ChevronRight, ChevronUp, CodeXml, Ellipsis, X } from "@lucide/svelte";
  import { tick } from "svelte";
  import { slide } from "svelte/transition";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import { AGENT_NAMES } from "$lib/agent/bridge";
  import type { LiveTab } from "$lib/data/liveData";
  import { numberFormat, t } from "$lib/i18n";
  import { tooltip } from "$lib/tooltip";

  // Sobre la grilla: los pasos por los que se llego a estas filas, lo
  // resaltado y los cambios que propone el agente. Sin nada de eso no existe.
  let { live, base, shared = false, missing = [], pending, deleting, inserting, busy, onstep, onsql, onrow, onunmark, ondiscard, onreview, oncomplete, reviewing = false }: {
    // Se esta revisando: descartar y aplicar estan en el pie.
    reviewing?: boolean;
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

  // Si no caben, quedan el origen, el paso en el que se esta y los de al lado;
  // el resto, en un menu: la barra mide siempre lo mismo.
  let tight = $state(false);
  let trailWidth = $state(0);
  $effect(() => {
    void [live.steps, live.at, live.reading, trailWidth, pending, live.change, live.mark];
    tight = false;
    void tick().then(() => {
      if (steps && steps.scrollWidth > steps.clientWidth + 1) tight = true;
    });
  });
  const NEAR = 2;
  const reading = $derived(live.reading !== null);
  const all = $derived((reading ? live.steps.slice(0, live.at + 1) : live.steps).map((step, index) => ({ ...step, index })));
  const folded = $derived.by(() => {
    if (!tight) return [];
    const middle = all.slice(1).filter(({ index }) => Math.abs(index - live.at) > NEAR - (reading ? 1 : 0) || (index < live.at - 1 && all.length > 5));
    // Un «…» en lugar de un solo paso no ahorra nada.
    return middle.length > 1 ? middle : [];
  });
  const shownSteps = $derived(all.filter((step) => !folded.includes(step)));
  // Los plegados pueden quedar a los dos lados: cada lado, su boton.
  const gapAt = (index: number) => folded.some((step) => step.index === index - 1);
  let menu = $state<{ x: number; y: number; steps: { label: string; index: number }[] } | null>(null);
  function openFolded(event: MouseEvent, before: number) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    menu = { x: box.left, y: box.bottom + 4, steps: folded.filter(({ index }) => (before === Infinity ? index > live.at : index < before && (before <= live.at || index > live.at))) };
  }
  const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 160;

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

{#snippet gap(before: number)}
  <li>
    <ChevronRight size={12} aria-hidden="true" />
    <button type="button" class="icon" aria-haspopup="menu" aria-label={$t("data.moreSteps")} use:tooltip={$t("data.moreSteps")} disabled={busy} onclick={(event) => openFolded(event, before)}>
      <Ellipsis size={14} aria-hidden="true" />
    </button>
  </li>
{/snippet}

{#if menu}
  {@const { x, y, steps: hidden } = menu}
  <ContextMenu {x} {y} items={hidden.map(({ label, index }) => ({ label, action: () => onstep(index) }))} onclose={() => (menu = null)} />
{/if}

{#if visible}
  <div class="trail" bind:clientWidth={trailWidth} transition:slide={{ duration: motion }}>
    {#if live.steps.length > 0 || live.reading !== null}
      <nav class="steps" aria-label={$t("data.steps")}>
        <ol bind:this={steps}>
          {#each shownSteps as step (step.index)}
            {@const index = step.index}
            {#if gapAt(index)}{@render gap(index)}{/if}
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
          {#if folded.at(-1)?.index === all.length - 1 && all.length > 0}{@render gap(Infinity)}{/if}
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
        {#if !reviewing || missing.length > 0}
        <button type="button" class="action-button secondary small" disabled={busy} onclick={ondiscard}>{$t("data.discard")}</button>
        <button type="button" class="action-button primary small" disabled={busy} onclick={missing.length > 0 ? oncomplete : onreview}>{$t(missing.length > 0 ? "data.complete" : "data.review")}</button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .trail {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-5);
    height: 2.75rem;
    box-sizing: border-box;
    padding: 0 var(--space-3);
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

  /* Lo primero que cede si no cabe todo: ya se vio ocurrir. */
  .change {
    overflow: hidden;
    min-width: 0;
    flex: 0 1000 auto;
    text-overflow: ellipsis;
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
    flex: none;
    max-width: 70%;
    gap: var(--space-2);
    margin-left: auto;
  }

  .proposal > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-right: var(--space-1);
    color: var(--text-primary);
  }
</style>
