<script lang="ts">
  import { tick } from "svelte";
  import { Check, Code, Download, Inbox, RefreshCw, Save, Square, Undo2, WifiOff } from "@lucide/svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import Loader from "$lib/components/Loader.svelte";
  import Select from "$lib/components/Select.svelte";
  import Categories from "./Categories.svelte";
  import Drawing from "./Drawing.svelte";
  import Metric from "./Metric.svelte";
  import Steps from "./Steps.svelte";
  import Trend from "./Trend.svelte";
  import { formatNumber, rowsLabel, rowsNote, valueName, withUnit } from "$lib/report/labels";
  import { highlightSql } from "$lib/editor/highlight";
  import { locale, t } from "$lib/i18n";
  import { options as optionValues } from "$lib/report/data";
  import { monthName, monthsBetween, shiftMonth } from "$lib/report/periods";
  import { logPrint, saveHtml } from "$lib/report/saved";
  import { surfaces } from "$lib/report/reports";
  import { datasetsOf, type Parameter, type SurfaceNode } from "$lib/report/schema";
  import { isEmpty, isSaved, monthParameter, type Surface, type Values } from "$lib/report/surfaces";
  import { queryConsoles } from "$lib/stores/queryConsoles";
  import { notifyError, notifySuccess } from "$lib/stores/notifications";
  import { tooltip } from "$lib/tooltip";
  import { iconMarkup } from "./icons";

  // Un reporte o una explicacion del agente en su pestaña. Rowly coloca las
  // piezas: la cifra protagonista y las menores arriba, los graficos a todo el
  // ancho y los rankings de a dos.
  let { surface, saveKeys, connection, onsave, oninsert, onexplain, onopensql }: {
    surface: Surface;
    // El atajo de guardar y el nombre de la conexion, para rotularlos.
    saveKeys: string;
    connection: string;
    onsave: () => void;
    // Deja un texto escrito en la terminal del agente, sin enviarlo.
    oninsert: (text: string) => void;
    // Lo mismo, pero sin agente abierto pide elegir uno.
    onexplain: (text: string) => void;
    onopensql: (sql: string) => void;
  } = $props();

  let host = $state<HTMLElement>();
  let sqlOpen = $state(false);
  let view = $state(0);

  const definition = $derived(surface.definition);
  const report = $derived(definition.kind === "report" ? definition : null);
  const creating = $derived(surface.busy?.what === "create");
  const month = $derived(monthParameter(definition));
  const shownMonth = $derived(month ? surface.values[month.id] : null);
  const years = $derived(!!month && month.from.slice(0, 4) !== month.to.slice(0, 4));
  const empty = $derived(!creating && isEmpty(surface));
  // Lo que marca la cabecera: lo que se esta pidiendo o lo que se ve.
  const values = $derived(surface.busy?.values ?? surface.values);
  const compare = $derived(surface.busy?.compare ?? surface.compare);

  // --- Disposicion ----------------------------------------------------------
  const lead = $derived((report?.nodes ?? []).filter((node) => node.type === "metric" || node.type === "figures"));
  // Los rankings y partes seguidos van de a dos.
  const rows = $derived.by(() => {
    const grouped: SurfaceNode[][] = [];
    for (const node of report?.nodes ?? []) {
      if (node.type === "metric" || node.type === "figures") continue;
      const last = grouped.at(-1);
      const small = node.type === "barList" || node.type === "stackedBar";
      if (small && last?.length === 1 && (last[0].type === "barList" || last[0].type === "stackedBar")) last.push(node);
      else grouped.push([node]);
    }
    return grouped;
  });
  const shownNode = $derived(definition.kind === "explanation" ? definition.nodes[Math.min(view, definition.nodes.length - 1)] : null);

  // --- Textos ----------------------------------------------------------------
  // La primera consulta cuyas filas no llegaron todas: la de la cifra, si es
  // una de ellas.
  const partial = $derived.by(() => {
    const ids = [...lead, ...(report?.nodes ?? [])].flatMap(datasetsOf);
    const id = ids.find((name) => surface.data[name]?.truncated);
    return id ? { id, count: surface.data[id].rows.length, total: surface.data[id].total } : null;
  });

  const partLabel = (label: string, dataset: string) => rowsLabel(label, surface.data[dataset], $t, $locale);

  function leadLabel(node: SurfaceNode): string {
    if (node.type !== "metric") return node.label;
    // Tras un cambio que no llego, la cifra dice de que mes es.
    const label = surface.notice && month && shownMonth ? $t("report.inMonth", { label: node.label, month: monthName(shownMonth, $locale, "inline", years) }) : node.label;
    return withUnit(partLabel(label, node.dataset), node.unit);
  }

  const notice = $derived.by(() => {
    const failed = surface.notice;
    if (!failed || !report) return null;
    if (failed.kind === "offline") {
      const time = new Intl.DateTimeFormat($locale, { hour: "2-digit", minute: "2-digit" }).format(surface.at ?? 0);
      return { ...failed, text: $t("report.offline", { time }) };
    }
    if (failed.kind === "cancelled") return { ...failed, text: $t("report.cancelled") };
    const changed = report.parameters.find((item) => failed.values[item.id] !== surface.values[item.id]);
    const value = changed ? failed.values[changed.id] : null;
    return { ...failed, text: changed && value !== null ? $t("report.failed", { value: valueName(surface, changed, value, $locale) }) : $t("report.failedOther") };
  });

  const fallback = $derived(empty ? surfaces.fallback(surface) : null);
  function fallbackText(target: Values): string {
    const changed = report?.parameters.find((item) => target[item.id] !== surface.values[item.id]);
    const value = changed ? target[changed.id] : null;
    return changed && value !== null ? $t("report.back", { value: valueName(surface, changed, value, $locale, "inline") }) : $t("report.backOther");
  }

  // --- Explicaciones ---------------------------------------------------------
  // La consulta explicada cambio desde entonces. Cerrada, no se sabe.
  const stale = $derived(
    Object.values(surface.sources).some((source) => {
      const now = $queryConsoles.consoles.find((item) => item.id === source.tabId);
      return !!now && now.sql.trim() !== source.sql.trim();
    }),
  );
  const provenance = $derived.by(() => {
    if (!shownNode) return "";
    if (shownNode.type === "querySteps") return $t("report.fromSql", { title: surface.sources[shownNode.id]?.title ?? "" });
    return "evidence" in shownNode && shownNode.evidence ? $t(shownNode.evidence === "simulated" ? "report.simulated" : "report.inferred") : "";
  });

  // --- SQL -------------------------------------------------------------------
  // Con una pieza señalada, el suyo.
  const sql = $derived.by(() => {
    if (!report) return "";
    const node = report.nodes.find((item) => item.id === surface.selected);
    const wanted = node ? datasetsOf(node) : [];
    const shown = report.datasets.filter((item) => wanted.length === 0 || wanted.includes(item.id));
    return shown.map((item) => `${item.sql.trim().replace(/;$/, "")};`).join("\n\n");
  });

  // --- Acciones --------------------------------------------------------------
  function select(node: SurfaceNode) {
    if (surface.selected === node.id) return;
    surfaces.select(surface.id, node.id);
    oninsert(`${node.label} `);
  }

  function setMonth(value: string) {
    if (month && value >= month.from && value <= month.to) void surfaces.setValues(surface.id, { values: { [month.id]: value } });
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey) return;
    const control = event.ctrlKey || event.metaKey;
    if (event.key === "Escape" && !control) {
      if (surface.busy) surfaces.cancel(surface.id);
      else if (sqlOpen) sqlOpen = false;
      else if (surface.selected) surfaces.select(surface.id, null);
      else return;
    } else if (control && event.key.toLowerCase() === "z") {
      if (event.shiftKey) surfaces.redo(surface.id);
      else surfaces.undo(surface.id);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  // --- Guardar y exportar ----------------------------------------------------
  const saved = $derived(isSaved(surface));
  let menu = $state<{ x: number; y: number } | null>(null);
  let exportButton = $state<HTMLButtonElement>();

  // Lo que se ve ahora, aunque el reporte cambie mientras se elige el archivo.
  async function exported(shown: Surface) {
    const { htmlDocument, reportPage } = await import("$lib/report/export");
    const charts = shown.definition.nodes.some((node) => node.type === "lineChart");
    const chart = charts ? (await import("$lib/report/chart")).drawLineChart : null;
    const page = reportPage(shown, { locale: $locale, t: $t, connection, icon: iconMarkup, chart });
    return { page, html: htmlDocument(page, $locale) };
  }

  async function toHtml() {
    const shown = surface;
    try {
      if (await saveHtml(shown, () => exported(shown))) notifySuccess($t("report.exported"));
    } catch (error) {
      notifyError(error);
    }
  }

  async function print() {
    const shown = surface;
    try {
      const { printPage } = await import("$lib/report/export");
      await printPage((await exported(shown)).page);
      logPrint(shown);
    } catch (error) {
      notifyError(error);
    }
  }

  function openExport() {
    const box = exportButton!.getBoundingClientRect();
    menu = { x: box.right, y: box.bottom + 4 };
  }

  // La entrada animada, una sola vez.
  $effect(() => {
    if (creating || !surface.fresh) return;
    const id = surface.id;
    const timer = setTimeout(() => surfaces.settled(id), 1600);
    return () => {
      clearTimeout(timer);
      surfaces.settled(id);
    };
  });

  // Al terminar de crear, el loader se va: el foco que tenia sigue aqui.
  $effect(() => {
    if (creating) return;
    void tick().then(() => {
      if (document.activeElement === document.body && host?.dataset.focused === "true") host.focus({ preventScroll: true });
    });
  });
</script>

{#snippet piece(node: SurfaceNode, wave: number)}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section
    class="piece"
    class:selected={surface.selected === node.id}
    class:touched={surface.touched.includes(node.id)}
    class:stale={surface.busy?.nodes.includes(node.id)}
    style:--wave={`${wave * 65}ms`}
    data-node={node.id}
    tabindex="0"
    aria-label={node.label}
    aria-current={surface.selected === node.id ? "true" : undefined}
    onclick={() => select(node)}
    onkeydown={(event) => {
      if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      select(node);
    }}
  >
    {#if node.type === "metric" || node.type === "figures"}
      <Metric
        {node}
        data={surface.data}
        previous={surface.previous}
        label={leadLabel(node)}
        rowsLabel={partLabel}
        month={shownMonth}
      />
    {:else if node.type === "barList" || node.type === "stackedBar"}
      <Categories
        {node}
        data={surface.data[node.dataset]}
        label={withUnit(partLabel(node.label, node.dataset), node.unit)}
        previous={surface.compare && node.type === "barList" && !surface.data[node.dataset].truncated && !surface.previous[node.dataset]?.truncated ? (surface.previous[node.dataset] ?? null) : null}
        before={shownMonth ? monthName(shiftMonth(shownMonth, -1), $locale) : null}
      />
    {:else if node.type === "lineChart"}
      <Trend {node} label={withUnit(partLabel(node.label, node.dataset), node.unit)} data={surface.data[node.dataset]} month={node.parameter ? shownMonth : null} onmonth={setMonth} />
    {:else if node.type === "drawing"}
      <Drawing {node} />
    {/if}
  </section>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="report-surface"
  bind:this={host}
  role="region"
  aria-label={definition.title}
  aria-busy={surface.busy !== null}
  tabindex="-1"
  data-surface
  {onkeydown}
  onfocusin={() => host && (host.dataset.focused = "true")}
  onfocusout={() => host && (host.dataset.focused = "false")}
>
  <div class="column" class:report-enter={surface.fresh && !creating}>
    {#if creating}
      <div class="making">
        <Loader size={56} label={$t(surface.busy?.drawing ? "report.drawing" : "report.querying")} />
        <span aria-hidden="true">{$t(surface.busy?.drawing ? "report.drawing" : "report.querying")}</span>
      </div>
    {:else}
      <header>
        <div class="title">
          <h2>{definition.title}</h2>
          {#if surface.busy}<Loader size={16} label={$t("report.querying")} />{/if}
        </div>
        <div class="controls">
          {#if notice}
            <button
              type="button"
              class="notice"
              class:warning={notice.kind !== "failed"}
              role={notice.kind === "failed" ? "alert" : "status"}
              use:tooltip={notice.message || $t("report.retry")}
              aria-label={`${notice.text}. ${$t("report.retry")}`}
              onclick={() => surfaces.retry(surface.id)}
            >
              {#if notice.kind === "offline"}<WifiOff size={13} aria-hidden="true" />{:else}<RefreshCw size={13} aria-hidden="true" />{/if}
              {notice.text}
            </button>
          {/if}
          {#each report?.parameters ?? [] as parameter (parameter.id)}
            {#if parameter.type === "month"}
              <Select
                compact
                quiet
                label={parameter.label}
                value={values[parameter.id] ?? parameter.value}
                options={monthsBetween(parameter.from, parameter.to).map((value) => ({ value, label: monthName(value, $locale, "long", years) }))}
                onchange={setMonth}
              />
            {:else}
              {@const choices = parameter.options ?? (parameter.optionsFrom ? optionValues(surface.data[parameter.optionsFrom.dataset], parameter.optionsFrom.column) : [])}
              <Select
                compact
                quiet
                label={parameter.label}
                value={values[parameter.id] ?? ""}
                searchable={choices.length > 12}
                options={[{ value: "", label: parameter.label }, ...choices.map((value) => ({ value, label: value }))]}
                onchange={(value) => void surfaces.setValues(surface.id, { values: { [parameter.id]: value || null } })}
              />
            {/if}
          {/each}
          {#if report?.compare !== undefined}
            <span class="compare">
              <button
                class="ui-switch"
                type="button"
                role="switch"
                aria-checked={compare}
                aria-labelledby={`compare-${surface.id}`}
                onclick={() => void surfaces.setValues(surface.id, { compare: !compare })}
              >
                <span></span>
              </button>
              <span id={`compare-${surface.id}`}>{$t("report.compare")}</span>
            </span>
          {/if}
          {#if definition.kind === "explanation" && definition.nodes.length > 1}
            <div class="ui-segmented" role="radiogroup" aria-label={$t("report.view")}>
              {#each definition.nodes as node, index (node.id)}
                <button type="button" role="radio" aria-checked={node === shownNode} onclick={() => (view = index)}>{node.label}</button>
              {/each}
            </div>
          {/if}
          <span class="actions">
            {#if surface.busy}
              <button
                type="button"
                class="ui-icon-button"
                aria-label={$t("report.stop")}
                use:tooltip={{ label: $t("report.stop"), shortcut: "Esc" }}
                onclick={() => surfaces.cancel(surface.id)}
              >
                <Square size={15} aria-hidden="true" />
              </button>
            {:else}
              <button
                type="button"
                class="ui-icon-button"
                aria-label={$t("report.undo")}
                aria-disabled={surface.past.length === 0}
                use:tooltip={{ label: $t("report.undo"), shortcut: "Ctrl+Z" }}
                onclick={() => surfaces.undo(surface.id)}
              >
                <Undo2 size={15} aria-hidden="true" />
              </button>
            {/if}
            {#if report}
              <button
                type="button"
                class="ui-icon-button"
                aria-label={$t("report.sql")}
                aria-expanded={sqlOpen}
                use:tooltip={$t("report.sql")}
                onclick={() => (sqlOpen = !sqlOpen)}
              >
                <Code size={15} aria-hidden="true" />
              </button>
            {/if}
            {#if saved}
              <span class="saved" role="status"><Check size={15} aria-hidden="true" />{$t("report.saved")}</span>
            {:else}
              <button
                type="button"
                class="ui-icon-button"
                aria-label={$t("common.save")}
                use:tooltip={{ label: $t("common.save"), shortcut: saveKeys }}
                onclick={onsave}
              >
                <Save size={15} aria-hidden="true" />
              </button>
            {/if}
            <button
              type="button"
              class="ui-icon-button"
              bind:this={exportButton}
              aria-label={$t("report.export")}
              aria-haspopup="menu"
              aria-expanded={menu !== null}
              use:tooltip={$t("report.export")}
              onclick={openExport}
            >
              <Download size={15} aria-hidden="true" />
            </button>
          </span>
        </div>
      </header>

      {#if partial && !empty}
        <div
          class="meter"
          role="img"
          aria-label={rowsNote(surface.data[partial.id], $t, $locale)}
        >
          {#if partial.total}<i style:width={`${Math.max(1, (partial.count / partial.total) * 100)}%`}></i>{/if}
        </div>
      {/if}

      {#if sqlOpen && report}
        <div class="sql">
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <pre class="review-sql" tabindex="0" aria-label="SQL">{@html highlightSql(sql)}</pre>
          <button type="button" class="action-button secondary" onclick={() => onopensql(sql)}>{$t("report.openSql")}</button>
        </div>
      {/if}

      {#if empty}
        <div class="void" role="status">
          <Inbox size={56} strokeWidth={1.2} aria-hidden="true" />
          <span>{report?.empty || $t("report.empty")}</span>
          {#if fallback}
            <button type="button" class="action-button secondary" onclick={() => void surfaces.setValues(surface.id, { values: fallback })}>
              {fallbackText(fallback)}
            </button>
          {/if}
        </div>
      {:else if report}
        {#if lead.length > 0}
          <div class="lead">
            {#each lead as node, index (node.id)}{@render piece(node, index)}{/each}
          </div>
        {/if}
        {#each rows as row, index (row[0].id)}
          {#if row.length === 2}
            <div class="split">
              {#each row as node (node.id)}{@render piece(node, Math.min(index + 1, 2))}{/each}
            </div>
          {:else}
            {@render piece(row[0], Math.min(index + 1, 2))}
          {/if}
        {/each}
      {:else if shownNode}
        <div class="over">
          <div class="explained" class:dim={stale} inert={stale}>
            {#key shownNode.id}
              {#if shownNode.type === "drawing"}
                <div class="drawn"><Drawing node={shownNode} /></div>
              {:else if shownNode.type === "ideaSteps" || shownNode.type === "querySteps"}
                <Steps node={shownNode} />
              {/if}
            {/key}
            {#if provenance}<span class="provenance">{provenance}</span>{/if}
          </div>
          {#if stale}
            <div class="center">
              <button type="button" class="notice warning large" onclick={() => onexplain($t("report.explainRequest", { title: definition.title }))}>
                <RefreshCw size={14} aria-hidden="true" />
                {$t("report.explainAgain")}
              </button>
              <span role="status">{$t("report.stale")}</span>
            </div>
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</div>

{#if menu}
  <ContextMenu
    align="end"
    x={menu.x}
    y={menu.y}
    items={[
      { label: $t("report.saveHtml"), action: toHtml },
      { label: $t("report.print"), action: print },
    ]}
    onclose={() => {
      menu = null;
      exportButton?.focus();
    }}
  />
{/if}

<style>
  .report-surface {
    --report-soft: cubic-bezier(0.23, 1, 0.32, 1);
    --report-spring: cubic-bezier(0.3, 1.25, 0.5, 1);

    container-type: inline-size;
    min-height: 0;
    flex: 1;
    overflow: auto;
    background: var(--surface-content);
    color: var(--text-primary);
    outline: none;
  }

  /* Cabecera y cuerpo comparten ancho y margen. */
  .column {
    position: relative;
    display: flex;
    max-width: 1040px;
    min-height: 100%;
    box-sizing: border-box;
    flex-direction: column;
    gap: var(--space-4);
    margin: 0 auto;
    padding: var(--space-4) 32px;
  }

  header,
  .title,
  .controls,
  .compare,
  .actions {
    display: flex;
    align-items: center;
  }

  header {
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--space-3) var(--space-6);
  }

  .title {
    min-width: 0;
    gap: var(--space-2);
  }

  h2 {
    margin: 0;
    overflow-wrap: anywhere;
    font-size: 1.125rem;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .controls {
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .compare {
    gap: var(--space-2);
    margin: 0 var(--space-1);
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .actions {
    gap: 2px;
    margin-left: var(--space-2);
  }

  .saved {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: 0 var(--space-1);
    color: var(--success);
    font-size: 0.8125rem;
  }

  .ui-icon-button[aria-disabled="true"] {
    background: none;
    cursor: default;
    opacity: 0.4;
  }

  /* --- Piezas ------------------------------------------------------------- */
  .piece {
    position: relative;
    min-width: 0;
    border-radius: var(--radius-md);
    outline: 1px solid transparent;
    outline-offset: 10px;
    cursor: pointer;
    transition:
      outline-color var(--duration-fast),
      opacity 220ms var(--report-soft);
  }

  .piece:hover {
    outline-color: var(--control-border);
  }

  .piece.selected {
    outline: 2px solid var(--accent);
  }

  .piece:focus-visible {
    outline: 2px solid var(--focus-ring);
  }

  .piece.stale {
    opacity: 0.45;
  }

  .piece.touched {
    outline: 2px solid var(--accent);
  }

  .piece :global(.report-label) {
    display: block;
    margin-bottom: var(--space-2);
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .lead {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--space-4) 64px;
  }

  .split {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    align-items: start;
    gap: 48px;
  }

  @container (max-width: 720px) {
    .column {
      padding: var(--space-4) var(--space-6);
    }

    .split {
      grid-template-columns: minmax(0, 1fr);
      gap: 32px;
    }
  }

  /* --- Estados ------------------------------------------------------------- */
  .making,
  .center {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    font-size: 0.75rem;
  }

  .making {
    color: var(--text-secondary);
  }

  .center {
    font-size: 0.8125rem;
  }

  .notice {
    display: inline-flex;
    max-width: 100%;
    min-height: 1.75rem;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border: 1px solid var(--danger);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--danger) 14%, transparent);
    color: var(--text-primary);
    cursor: pointer;
    font: inherit;
    font-size: 0.8125rem;
  }

  .notice :global(svg) {
    flex: none;
    color: var(--danger);
  }

  .notice.warning {
    border-color: var(--warning);
    background: color-mix(in srgb, var(--warning) 14%, transparent);
  }

  .notice.warning :global(svg) {
    color: var(--warning);
  }

  .notice.large {
    min-height: 2.25rem;
    padding: 0 var(--space-4);
  }

  .notice:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .meter {
    height: 3px;
    flex: none;
    border-radius: 2px;
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
  }

  .meter i {
    display: block;
    height: 100%;
    border-radius: 2px;
    background: var(--warning);
  }

  .sql {
    display: grid;
    justify-items: center;
    gap: var(--space-3);
  }

  .sql pre {
    width: 100%;
    max-height: 16rem;
    box-sizing: border-box;
  }

  .void {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-4);
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .void :global(svg) {
    opacity: 0.7;
  }

  /* --- Explicacion ---------------------------------------------------------- */
  .over,
  .explained {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
  }

  .explained {
    gap: var(--space-4);
    transition: opacity 220ms var(--report-soft);
  }

  .explained.dim {
    opacity: 0.2;
  }

  .drawn {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: center;
  }

  .drawn :global(.report-label) {
    display: none;
  }

  .provenance {
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  /* --- Movimiento ------------------------------------------------------------ */
  @media (prefers-reduced-motion: no-preference) {
    .report-enter .piece {
      animation: report-rise 420ms var(--report-spring) var(--wave) both;
    }

    .piece.touched {
      animation: glow 1.8s ease-in-out infinite;
    }

    .center {
      animation: report-rise 420ms var(--report-spring) 200ms both;
    }

    .notice:not(.large) {
      animation: shake 420ms var(--report-soft) 150ms;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .piece,
    .explained {
      transition: none;
    }
  }

  @keyframes -global-report-rise {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.985);
    }
  }

  @keyframes glow {
    50% {
      outline-color: color-mix(in srgb, var(--accent) 30%, transparent);
    }
  }

  @keyframes shake {
    20% {
      transform: translateX(-5px);
    }
    45% {
      transform: translateX(4px);
    }
    70% {
      transform: translateX(-2px);
    }
  }
</style>
