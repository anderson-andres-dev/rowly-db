<script lang="ts">
  import { radioKeys } from "$lib/radioKeys";
  import { edgeFade } from "$lib/scrollFade";
  import { tick } from "svelte";
  import { flip } from "svelte/animate";
  import { fade } from "svelte/transition";
  import { Bot, ChartColumn, Check, Code, Download, Inbox, RefreshCw, Save, Square, Undo2, WifiOff } from "@lucide/svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import Loader from "$lib/components/Loader.svelte";
  import Select from "$lib/components/Select.svelte";
  import Categories from "./Categories.svelte";
  import Chart from "./Chart.svelte";
  import Drawing from "./Drawing.svelte";
  import Metric from "./Metric.svelte";
  import Steps from "./Steps.svelte";
  import Trend from "./Trend.svelte";
  import { formatNumber, labelUnit, rowsLabel, valueName } from "$lib/report/labels";
  import { highlightSql } from "$lib/editor/highlight";
  import { locale, t } from "$lib/i18n";
  import { options as optionValues } from "$lib/report/data";
  import { layout } from "$lib/report/layout";
  import { monthName, monthsBetween, shiftMonth } from "$lib/report/periods";
  import { logPrint, saveHtml } from "$lib/report/saved";
  import { surfaces } from "$lib/report/reports";
  import { formOf, formsFor, redrawn } from "$lib/report/swap";
  import { reportTones } from "$lib/report/tones";
  import { tryFormatSqlBlock } from "$lib/editor/formatter";
  import type { SqlProfile } from "$lib/engines";
  import { registerSurfaceControls } from "$lib/report/surfaceControls";
  import { datasetsOf, type Parameter, type ReportNode, type SurfaceNode } from "$lib/report/schema";
  import { comparing, findingOf, isEmpty, isSaved, monthParameter, previousOf, type Surface, type Values } from "$lib/report/surfaces";
  import { queryConsoles } from "$lib/stores/queryConsoles";
  import { notifyError, notifySuccess } from "$lib/stores/notifications";
  import { tooltip } from "$lib/tooltip";
  import { glide } from "$lib/motion";
  import { FORM_ICONS, iconMarkup } from "./icons";

  // Un reporte o una explicacion del agente en su pestaña. Rowly coloca las
  // piezas: la cifra protagonista y las menores arriba y lo demas en la
  // reticula de report/layout.
  let { surface, saveKeys, connection, profile, onsave, onrefer, onask, onexplain, onopensql }: {
    surface: Surface;
    // El atajo de guardar y el nombre de la conexion, para rotularlos.
    saveKeys: string;
    connection: string;
    // Como se escribe el SQL de esta conexion, para mostrarlo ordenado.
    profile: SqlProfile | null;
    onsave: () => void;
    // Deja escrito en la terminal del agente lo que se señala, en lugar de lo
    // señalado antes y sin enviarlo; vacio, lo retira.
    onrefer: (text: string) => void;
    // Lo mismo, y va a la conversacion; sin agente abierto pide elegir uno.
    onask: (text: string) => void;
    // Deja un texto cualquiera, y sin agente abierto pide elegir uno.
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

  // --- Trabajo en curso ------------------------------------------------------
  // Un cambio de mes que llega enseguida no hace parpadear nada.
  const SLOW_MS = 150;
  const reading = $derived(surface.busy?.what === "values");
  let slow = $state(false);
  $effect(() => {
    if (!reading) return;
    const timer = setTimeout(() => (slow = true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      slow = false;
    };
  });

  const agentWorking = $derived(surface.pending !== null || surface.busy?.what === "agent");
  // Una explicacion muestra una vista a la vez: se marca entera.
  const pageWorking = $derived(!!surface.pending?.page || (definition.kind === "explanation" && agentWorking));
  const agentNodes = $derived(pageWorking ? [] : [...new Set([...(surface.pending?.nodes ?? []), ...(surface.busy?.what === "agent" ? surface.busy.nodes : [])])]);
  const working = $derived(new Set([...agentNodes, ...(slow ? (surface.busy?.nodes ?? []) : [])]));
  const stoppable = $derived(agentWorking || surface.busy !== null);
  const loading = $derived(agentWorking || slow);
  const announcement = $derived.by(() => {
    if (!agentWorking) return "";
    const names = agentNodes.map((id) => definition.nodes.find((node) => node.id === id)?.label ?? $t("report.newPiece"));
    return names.length > 0 ? $t("report.workingPieces", { names: names.join(", ") }) : $t("report.working");
  });

  // --- Disposicion ----------------------------------------------------------
  const lead = $derived((report?.nodes ?? []).filter((node) => node.type === "metric" || node.type === "figures"));
  const placed = $derived(report ? layout(report.nodes, agentNodes) : []);
  const shownNode = $derived(definition.kind === "explanation" ? definition.nodes[Math.min(view, definition.nodes.length - 1)] : null);
  const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 260;

  // Si lo que cambia no esta a la vista, se va hasta alli: a una pieza que ya
  // existe, desde que se anuncia; a una nueva, cuando se sabe donde queda.
  const exists = (id: string) => definition.nodes.some((node) => node.id === id);
  const changing = $derived(agentWorking ? agentNodes.find(exists) : (surface.added ?? surface.touched[0]));
  $effect(() => {
    const id = changing;
    if (!id || creating) return;
    void tick().then(() => {
      const piece = host?.querySelector(`[data-node="${id}"]`);
      if (!host || !piece) return;
      const box = piece.getBoundingClientRect();
      const frame = host.getBoundingClientRect();
      if (box.top >= frame.top && box.bottom <= frame.bottom) return;
      const margin = Math.max(72, (frame.height - box.height) / 2);
      host.scrollBy?.({ top: box.top - frame.top - margin, behavior: motion ? "smooth" : "auto" });
    });
  });

  const tones = $derived(reportTones(surface, $t, $locale));
  const finding = $derived(empty || creating ? null : findingOf(surface));

  // --- Textos ----------------------------------------------------------------
  const partLabel = (label: string, dataset: string) => rowsLabel(label, surface.data[dataset], $t, $locale);

  function leadLabel(node: SurfaceNode): string {
    if (node.type !== "metric") return node.label;
    // Tras un cambio que no llego, la cifra dice de que mes es.
    const label = surface.notice && month && shownMonth ? $t("report.inMonth", { label: node.label, month: monthName(shownMonth, $locale, "inline", years) }) : node.label;
    return labelUnit(partLabel(label, node.dataset), node.unit);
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

  // Ordenado para leerlo: el agente lo manda en una sola linea.
  let tidy = $state("");
  $effect(() => {
    if (!sqlOpen) return;
    const [text, engine] = [sql, profile];
    let gone = false;
    tidy = text;
    if (engine) void tryFormatSqlBlock(text, engine, 90).then((result) => {
      if (!gone && result.ok) tidy = result.text;
    });
    return () => (gone = true);
  });

  // --- Acciones --------------------------------------------------------------
  // Un clic en un control de dentro, o al terminar de marcar texto, no señala.
  function onpick(event: MouseEvent, node: SurfaceNode) {
    if ((event.target as Element).closest("button, a, input, [data-no-select]") || window.getSelection()?.toString()) return;
    select(node);
  }

  function select(node: SurfaceNode) {
    if (surface.selected === node.id) return;
    surfaces.select(surface.id, node.id);
    referred = null;
    onrefer(`${node.label} `);
  }

  // El dato del que se va a preguntar, para verlo en su fila.
  let referred = $state<{ node: string; name: string } | null>(null);
  const filterFor = (name: string) => report?.parameters.find((item) => item.type === "choice" && choicesOf(item).includes(name));
  function chosenIn(node: SurfaceNode): string | null {
    if (referred && surface.selected === node.id && referred.node === node.id) return referred.name;
    const filter = report?.parameters.find((item) => item.type === "choice" && values[item.id] !== null);
    return (filter && values[filter.id]) ?? null;
  }
  const hintFor = (name: string) => {
    const filter = filterFor(name);
    return $t(!filter ? "report.askAbout" : values[filter.id] === name ? "report.unfilter" : "report.filterBy", { name });
  };

  const askText = (node: SurfaceNode) => $t("report.askPiece", { label: node.label });
  function ask(node: SurfaceNode) {
    surfaces.select(surface.id, node.id);
    referred = null;
    onask(askText(node));
  }

  // --- Acciones de una pieza -------------------------------------------------
  // Sin envolver: la pieza elegida pasa tal cual a la definicion.
  let pieceMenu = $state.raw<{ x: number; y: number; align: "start" | "end"; node: ReportNode; from: HTMLElement | null; whole: boolean } | null>(null);
  const formsOf = (node: ReportNode) => ("dataset" in node ? formsFor(node, surface.data[node.dataset]) : []);
  const pieceItems = $derived.by<ContextMenuItem[]>(() => {
    if (!pieceMenu) return [];
    const { node, whole } = pieceMenu;
    const current = formOf(node);
    const forms = formsOf(node).map((form, index) => ({
      label: $t(`charts.kind.${form}`),
      icon: FORM_ICONS[form] ?? ChartColumn,
      checked: form === current,
      disabled: surface.busy !== null,
      separatorBefore: whole && index === 0,
      action: () => {
        if (form !== current) surfaces.redraw(surface.id, redrawn(node, form));
      },
    }));
    return whole ? [{ label: $t("grid.cell.ask"), icon: Bot, action: () => ask(node) }, ...forms] : forms;
  });

  function openForms(event: MouseEvent, node: ReportNode) {
    const from = event.currentTarget as HTMLElement;
    const box = from.getBoundingClientRect();
    pieceMenu = { x: box.right, y: box.bottom + 4, align: "end", node, from, whole: false };
  }

  function openPiece(event: MouseEvent, node: SurfaceNode) {
    if (!report) return;
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    pieceMenu = { x: event.clientX, y: event.clientY, align: "start", node: node as ReportNode, from: event.currentTarget as HTMLElement, whole: true };
  }

  // Las notas, una por renglon.
  const notes = $derived(report?.notes ? report.notes.split(/(?<=[.;])\s+(?=\p{Lu})/u) : []);

  function release() {
    surfaces.select(surface.id, null);
    onrefer("");
  }

  // Un dato tocado: si un filtro del reporte lo ofrece, lo aplica o lo quita;
  // si no, queda señalado para preguntar por el.
  function pickDatum(node: SurfaceNode, name: string) {
    const filter = filterFor(name);
    if (filter) return void surfaces.setValues(surface.id, { values: { [filter.id]: values[filter.id] === name ? null : name } });
    surfaces.select(surface.id, node.id);
    referred = { node: node.id, name };
    onrefer(`${node.label}: ${name} `);
  }

  const choicesOf = (parameter: Parameter): string[] =>
    parameter.type !== "choice" ? [] : (parameter.options ?? (parameter.optionsFrom && surface.data[parameter.optionsFrom.dataset] ? optionValues(surface.data[parameter.optionsFrom.dataset], parameter.optionsFrom.column) : []));

  function setMonth(value: string) {
    if (month && value >= month.from && value <= month.to) void surfaces.setValues(surface.id, { values: { [month.id]: value } });
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.altKey) return;
    const control = event.ctrlKey || event.metaKey;
    if (event.key === "Escape" && !control) {
      if (stoppable) surfaces.cancel(surface.id);
      else if (sqlOpen) sqlOpen = false;
      else if (surface.selected) release();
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

  // El agente exporta por aqui (agent/appActions.ts).
  $effect(() => registerSurfaceControls(surface.id, { exportHtml: () => void toHtml(), print: () => void print() }));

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

  // Lo que tenia el foco puede irse (el loader, un aviso): el foco sigue aqui.
  let held = false;
  $effect(() => {
    void [creating, surface.busy, surface.notice, empty];
    void tick().then(() => {
      if (held && document.activeElement === document.body) host?.focus({ preventScroll: true });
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
    class:working={working.has(node.id)}
    style:--wave={`${wave * 65}ms`}
    data-node={node.id}
    tabindex="0"
    aria-label={node.label}
    aria-busy={working.has(node.id)}
    aria-current={surface.selected === node.id ? "true" : undefined}
    onclick={(event) => onpick(event, node)}
    oncontextmenu={(event) => openPiece(event, node)}
    onkeydown={(event) => {
      if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      select(node);
    }}
  >
    {#if report}
      {@const number = node.type === "metric" || node.type === "figures"}
      <div class="head" class:floating={number}>
        {#if !number}
          <div class="heading">
            <h3>{"dataset" in node ? labelUnit(partLabel(node.label, node.dataset), "unit" in node ? node.unit : undefined) : node.label}</h3>
            {#if "caption" in node && node.caption}<p>{node.caption}</p>{/if}
          </div>
        {/if}
        <div class="tools">
          {#if formsOf(node as ReportNode).length > 0}
            <button type="button" class="ui-icon-button" aria-haspopup="menu" aria-expanded={pieceMenu?.whole === false && pieceMenu.node.id === node.id} aria-label={$t("report.redraw")} use:tooltip={$t("report.redraw")} onclick={(event) => openForms(event, node as ReportNode)}>
              <ChartColumn size={16} aria-hidden="true" />
            </button>
          {/if}
          <button type="button" class="ui-icon-button" aria-label={$t("grid.cell.ask")} use:tooltip={$t("grid.cell.ask")} onclick={() => ask(node)}>
            <Bot size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    {/if}
    <div class="body">
      {#if node.type === "metric" || node.type === "figures"}
        <Metric
          {node}
          data={surface.data}
          previous={comparing(surface) ? surface.previous : {}}
          label={leadLabel(node)}
          rowsLabel={partLabel}
          month={shownMonth}
        />
      {:else if node.type === "barList" || node.type === "stackedBar"}
        <Categories
          {node}
          data={surface.data[node.dataset]}
          ondatum={(name) => pickDatum(node, name)}
          chosen={chosenIn(node)}
          hint={hintFor}
          previous={previousOf(surface, node.dataset)}
          before={shownMonth ? monthName(shiftMonth(shownMonth, -1), $locale) : null}
        />
      {:else if node.type === "lineChart"}
        <Trend {node} label={labelUnit(partLabel(node.label, node.dataset), node.unit)} data={surface.data[node.dataset]} month={node.parameter ? shownMonth : null} onmonth={setMonth} />
      {:else if node.type === "chart"}
        <Chart {node} {tones} ondatum={(name) => pickDatum(node, name)} label={labelUnit(partLabel(node.label, node.dataset), node.unit)} data={surface.data[node.dataset]} month={node.parameter ? shownMonth : null} onmonth={setMonth} />
      {:else if node.type === "drawing"}
        <Drawing {node} />
      {/if}
    </div>
    {#if working.has(node.id)}
      <div class="veil" aria-hidden="true" transition:fade={{ duration: motion }}>
        <Loader size={node.type === "metric" || node.type === "figures" ? 16 : 56} label={$t("report.querying")} />
      </div>
    {/if}
  </section>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="report-surface"
  use:edgeFade={["bottom"]}
  bind:this={host}
  role="region"
  aria-label={definition.title}
  aria-busy={stoppable}
  tabindex="-1"
  data-surface
  {onkeydown}
  onfocusin={() => (held = true)}
  onfocusout={(event) => {
    if (event.relatedTarget && !host?.contains(event.relatedTarget as Node)) held = false;
  }}
>
  <span class="spoken" role="status">{announcement}</span>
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
          {#if loading}<span aria-hidden="true"><Loader size={16} label={$t("report.querying")} /></span>{/if}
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
              {#if notice.kind === "offline"}<WifiOff size={14} aria-hidden="true" />{:else}<RefreshCw size={14} aria-hidden="true" />{/if}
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
              {@const choices = choicesOf(parameter)}
              <Select
                compact
                quiet
                label={parameter.label}
                value={values[parameter.id] ?? ""}
                searchable={choices.length > 12}
                options={[{ value: "", label: $t("report.any", { label: parameter.label }) }, ...choices.map((value) => ({ value, label: value }))]}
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
            <div class="ui-segmented" use:glide={'[aria-checked="true"]'} use:radioKeys role="radiogroup" aria-label={$t("report.view")}>
              {#each definition.nodes as node, index (node.id)}
                <button type="button" role="radio" aria-checked={node === shownNode} onclick={() => (view = index)}>{node.label}</button>
              {/each}
            </div>
          {/if}
        </div>
          <span class="actions">
            <button
              type="button"
              class="ui-icon-button"
              aria-label={loading ? $t("report.stop") : $t("report.undo")}
              aria-disabled={!loading && surface.past.length === 0}
              use:tooltip={loading ? { label: $t("report.stop"), shortcut: "Esc" } : { label: $t("report.undo"), shortcut: "Ctrl+Z" }}
              onclick={() => (loading ? surfaces.cancel(surface.id) : surfaces.undo(surface.id))}
            >
              {#if loading}<Square size={16} aria-hidden="true" />{:else}<Undo2 size={16} aria-hidden="true" />{/if}
            </button>
            {#if report}
              <button
                type="button"
                class="ui-icon-button"
                aria-label={$t("report.sql")}
                aria-expanded={sqlOpen}
                use:tooltip={$t("report.sql")}
                onclick={() => (sqlOpen = !sqlOpen)}
              >
                <Code size={16} aria-hidden="true" />
              </button>
            {/if}
            <button
              type="button"
              class="ui-icon-button"
              class:saved
              aria-label={saved ? $t("report.saved") : $t("common.save")}
              aria-disabled={saved}
              use:tooltip={saved ? null : { label: $t("common.save"), shortcut: saveKeys }}
              onclick={() => saved || onsave()}
            >
              {#if saved}<Check size={16} aria-hidden="true" />{$t("report.saved")}{:else}<Save size={16} aria-hidden="true" />{/if}
            </button>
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
              <Download size={16} aria-hidden="true" />
            </button>
          </span>
      </header>

      {#if report && (finding || report.subtitle)}
        <div class="said">
          {#if report.subtitle}<p>{report.subtitle}</p>{/if}
          {#if finding}
            <p class="finding">
              {#if finding.since}<span>{$t("report.since", { date: new Intl.DateTimeFormat($locale, { dateStyle: "medium" }).format(finding.since) })}</span>{/if}
              {finding.text}
            </p>
          {/if}
        </div>
      {/if}

      {#if sqlOpen && report}
        <div class="sql">
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <pre class="review-sql" tabindex="0" aria-label="SQL">{@html highlightSql(tidy)}</pre>
          <button type="button" class="action-button secondary" onclick={() => onopensql(tidy)}>{$t("report.openSql")}</button>
        </div>
      {/if}

      <div class="content">
        {#if pageWorking}
          <div class="page-veil" aria-hidden="true" transition:fade={{ duration: motion }}>
            <Loader size={56} label={$t("report.querying")} />
          </div>
        {/if}
        <div class="pieces" class:dimmed={pageWorking}>
          {#if empty}
            <div class="void" role="status">
              <Inbox size={56} strokeWidth={2} aria-hidden="true" />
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
                {#each lead as node, index (node.id)}
                  <div class="cell" class:wide={node.type === "figures"} animate:flip={{ duration: motion }} in:fade={{ duration: motion }}>{@render piece(node, index)}</div>
                {/each}
              </div>
            {/if}
            {#if placed.length > 0}
              <div class="grid">
                {#each placed as item, index (item.id)}
                  <div class="cell" style:--span={item.span} animate:flip={{ duration: motion }} in:fade={{ duration: motion }}>
                    {#if item.node}
                      {@render piece(item.node, Math.min(index + 1, 3))}
                    {:else}
                      <div class="slot" data-node={item.id} aria-hidden="true">
                        <Loader size={56} label={$t("report.querying")} />
                      </div>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
            {#if notes.length > 0}
              <footer>
                <h3>{$t("report.notes")}</h3>
                {#each notes as note, index (index)}<p>{note}</p>{/each}
              </footer>
            {/if}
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
        </div>
      </div>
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

{#if pieceMenu}
  <ContextMenu
    align={pieceMenu.align}
    x={pieceMenu.x}
    y={pieceMenu.y}
    items={pieceItems}
    onclose={() => {
      const from = pieceMenu?.from;
      pieceMenu = null;
      from?.focus({ preventScroll: true });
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

  /* Cabecera y cuerpo comparten ancho y margen. El margen lateral es mayor que
     el relleno de una pieza: su halo no toca el borde. */
  .column {
    --report-section: calc(var(--space-6) * 2);
    --report-gutter: calc(var(--space-6) * 2);

    position: relative;
    display: flex;
    max-width: 1120px;
    min-height: 100%;
    box-sizing: border-box;
    flex-direction: column;
    gap: var(--report-section);
    margin: 0 auto;
    padding: var(--space-6) clamp(var(--space-6), 6cqi, 48px) var(--report-gutter);
  }

  .title,
  .controls,
  .compare,
  .actions {
    display: flex;
    align-items: center;
  }

  /* Los filtros siguen a la vista: explican lo que cambia mas abajo. */
  header {
    position: sticky;
    z-index: 3;
    top: 0;
    display: grid;
    grid-template: "title controls actions" auto / minmax(0, auto) minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--space-2) var(--space-4);
    margin-top: calc(var(--space-3) * -1);
    padding-block: var(--space-3) var(--space-2);
    background: var(--surface-content);
    margin-bottom: calc(var(--report-section) * -1);
  }

  .title {
    grid-area: title;
    min-width: 0;
    gap: var(--space-2);
  }

  h2 {
    margin: 0;
    overflow-wrap: anywhere;
    font-size: 1.375rem;
    font-weight: 600;
    letter-spacing: -0.015em;
    line-height: 1.25;
  }

  h3 {
    margin: 0;
    overflow-wrap: anywhere;
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.35;
  }

  /* De que trata y, si se pidio un juicio, la respuesta. */
  .said {
    display: grid;
    max-width: 64ch;
    gap: var(--space-3);
    margin-bottom: calc(var(--space-4) * -1);
  }

  .said p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 0.875rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
    text-wrap: pretty;
  }

  .said .finding {
    color: var(--text-primary);
    font-size: 1rem;
  }

  .finding span {
    color: var(--text-secondary);
  }

  .controls {
    grid-area: controls;
    min-width: 0;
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
    grid-area: actions;
    gap: 2px;
  }

  /* Lo que hay que saber para no leerlo mal, al final y pequeño. */
  footer {
    display: grid;
    max-width: 76ch;
    gap: 2px;
    color: var(--text-secondary);
    font-size: 0.75rem;
    line-height: 1.5;
  }

  footer h3 {
    color: var(--text-primary);
    font-size: 0.75rem;
  }

  footer p {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .saved {
    width: auto;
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

  .ui-icon-button.saved[aria-disabled="true"] {
    opacity: 1;
  }

  .spoken {
    position: absolute;
    overflow: hidden;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* --- Piezas ------------------------------------------------------------- */
  /* El relleno se compensa con margen: el contenido sigue en la reticula y el
     halo tiene aire sin mover nada. */
  .piece {
    position: relative;
    min-width: 0;
    margin: calc(var(--space-4) * -1);
    padding: var(--space-4);
    border-radius: var(--radius-md);
    outline: 2px solid transparent;
    outline-offset: 0;
    cursor: pointer;
    transition:
      background-color var(--duration-fast),
      box-shadow var(--duration-fast);
  }

  .piece:hover {
    background: color-mix(in srgb, var(--text-primary) 3%, transparent);
  }

  .piece.selected {
    background: color-mix(in srgb, var(--accent) 8%, transparent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  .piece:focus-visible {
    outline-color: var(--focus-ring);
  }

  .body {
    transition: opacity 220ms var(--report-soft);
  }

  .piece.working .body,
  .pieces.dimmed {
    opacity: 0.35;
  }

  .veil {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
  }

  /* Un claro bajo el cargador: sus puntos no se mezclan con las cifras. */
  .veil :global(> *) {
    padding: var(--space-3);
    border-radius: 50%;
    background: var(--surface-content);
  }

  .slot {
    display: grid;
    min-height: 220px;
    place-items: center;
    border-radius: var(--radius-md);
    background: color-mix(in srgb, var(--text-primary) 3%, transparent);
  }

  .piece :global(.report-label) {
    display: block;
    margin-bottom: var(--space-3);
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .head {
    display: flex;
    min-height: 1.75rem;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
  }

  .heading {
    min-width: 0;
    padding-top: 3px;
  }

  .heading p {
    margin: 2px 0 0;
    color: var(--text-secondary);
    font-size: 0.8125rem;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .head.floating {
    position: absolute;
    z-index: 1;
    top: var(--space-1);
    right: var(--space-1);
    min-height: 0;
    margin: 0;
  }

  /* Aparecen si el puntero se queda en la pieza, no al cruzarla. */
  .tools {
    display: flex;
    flex: none;
    gap: 2px;
    opacity: 0;
    transition: opacity 160ms ease;
  }

  .piece:hover .tools {
    opacity: 1;
    transition-delay: 90ms;
  }

  .piece.selected .tools,
  .piece:focus-visible .tools,
  .tools:focus-within,
  .tools:has([aria-expanded="true"]) {
    opacity: 1;
  }

  .content,
  .pieces {
    display: flex;
    flex: 1;
    flex-direction: column;
  }

  .pieces {
    gap: var(--report-section);
    transition: opacity 220ms var(--report-soft);
  }

  /* En medio de lo que se ve, aunque el reporte sea mas largo. */
  .page-veil {
    position: sticky;
    z-index: 1;
    top: 50%;
    display: grid;
    height: 0;
    place-items: center;
    pointer-events: none;
  }

  .lead {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: calc(var(--space-6) + var(--space-4)) 64px;
  }

  .cell {
    min-width: 0;
  }

  .cell.wide {
    flex: 1 1 340px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(12, minmax(0, 1fr));
    align-items: start;
    gap: var(--report-section) var(--report-gutter);
  }

  .grid .cell {
    grid-column: span var(--span);
  }

  /* El titulo y sus acciones arriba; los filtros, en su propia fila. */
  @container (max-width: 700px) {
    header {
      grid-template: "title actions" auto "controls controls" auto / minmax(0, 1fr) auto;
    }

    /* Con el titulo largo no se apretan: bajan enteras. */
    .actions {
      align-self: start;
    }

    .controls:empty {
      display: none;
    }

    .lead {
      row-gap: var(--space-6);
    }
  }

  @container (max-width: 760px) {
    /* Una sola columna: doce con su separacion no caben. */
    .grid {
      grid-template-columns: minmax(0, 1fr);
      row-gap: calc(var(--space-6) + var(--space-4));
    }

    .grid .cell {
      grid-column: 1 / -1;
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
    padding: var(--space-1) 10px;
    text-align: left;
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

  .sql {
    margin-top: calc(var(--space-6) * -1);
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
      animation: flash 1.8s ease-out;
    }

    .piece.touched .body {
      animation: appear 260ms var(--report-soft);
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
    .body,
    .pieces,
    .explained,
    .tools {
      transition: none;
    }

    .piece.touched {
      box-shadow: inset 0 0 0 1px var(--accent);
    }
  }

  @keyframes -global-report-rise {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.985);
    }
  }

  @keyframes flash {
    0%,
    30% {
      background: color-mix(in srgb, var(--accent) 9%, transparent);
    }
  }

  @keyframes appear {
    from {
      opacity: 0.35;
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
