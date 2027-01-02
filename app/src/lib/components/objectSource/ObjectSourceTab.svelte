<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { ArrowUpFromLine, Check, Lock, RotateCw, TriangleAlert, Undo2 } from "@lucide/svelte";
  import SqlEditor from "$lib/SqlEditor.svelte";
  import { opticalIconSize } from "$lib/iconOptics";
  import { t } from "$lib/i18n";
  import { unfold } from "$lib/motion";
  import { sources } from "$lib/objectSource/sources";
  import { EMPTY_SOURCE } from "$lib/objectSource/sourceTabs";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { isQueryConsoleDirty, updateQueryConsoleSql, type QueryConsole } from "$lib/stores/queryConsoles";
  import { tooltip } from "$lib/tooltip";
  import type { CatalogTableRef } from "$lib/sqlDefinitionLink";
  import type { CatalogTable, DatabaseExplorer, ObjectRef } from "$lib/types";
  import Loader from "$lib/components/Loader.svelte";
  import ObjectIcon from "$lib/components/icons/ObjectIcon.svelte";
  import TableIcon from "$lib/components/icons/TableIcon.svelte";
  import SourceReview from "./SourceReview.svelte";

  let { item, profile = null, explorer = null, tables, connect, onopen, ondata, ondefinition, onconsole }: {
    item: QueryConsole;
    profile?: ConnectionProfile | null;
    explorer?: DatabaseExplorer | null;
    tables?: CatalogTable[];
    // Abre su conexion si se cerro.
    connect: () => Promise<boolean>;
    // La funcion que ejecuta un trigger.
    onopen: (object: ObjectRef) => void;
    // Las filas de una vista.
    ondata: (object: ObjectRef) => void;
    // La tabla o vista bajo el cursor.
    ondefinition: (ref: CatalogTableRef) => void;
    onconsole: (sql: string) => void;
  } = $props();

  const source = $derived($sources[item.id] ?? EMPTY_SOURCE);
  const dirty = $derived(isQueryConsoleDirty(item));
  const ready = $derived(dirty && !source.busy);
  const failure = $derived(source.notice?.kind === "failed" ? source.notice : null);
  const isView = $derived(item.object?.kind === "view" || item.object?.kind === "materializedView");
  const gone = $derived(failure?.left === "lost");

  // Un cuerpo en otro lenguaje (Python, Perl) se queda como texto.
  const SQL_BODY = /\blanguage\s+'?(plpgsql|sql)\b/i;

  let editor = $state<ReturnType<typeof SqlEditor>>();

  export const focus = () => editor?.focus();

  async function connected(run: (id: string) => unknown) {
    const { id } = item;
    await connect();
    await run(id);
  }

  const read = () => void connected(sources.read);

  // Ctrl+S, Ctrl+Enter y el boton.
  export function apply() {
    void connected(sources.review);
  }

  onMount(() => {
    if (!source.server) read();
  });

  // Releido, descartado o aplicado: el texto cambio fuera del editor.
  const text = $derived(item.sql);
  $effect(() => {
    const next = text;
    untrack(() => editor?.syncText(next));
  });

  $effect(() => {
    const shown = failure;
    untrack(() => editor?.showFailure(shown && { message: shown.message, position: shown.position }));
  });
</script>

{#snippet link(label: string, run: () => void)}
  <button type="button" class="link" onclick={run}>{label}</button>
{/snippet}

<div class="object-source" data-surface tabindex="-1">
  {#if source.server?.source != null}
    {@const server = source.server}
    <div class="bar">
      <button type="button" class="ui-icon-button apply" disabled={!ready} aria-label={$t("source.apply")} use:tooltip={{ label: $t("source.apply"), shortcut: "Ctrl+S" }} onclick={apply}>
        <ArrowUpFromLine size={opticalIconSize(ArrowUpFromLine)} aria-hidden="true" />
      </button>
      <button type="button" class="ui-icon-button" disabled={!ready} aria-label={$t("source.discard")} use:tooltip={$t("source.discard")} onclick={() => sources.discard(item.id)}>
        <Undo2 size={opticalIconSize(Undo2)} aria-hidden="true" />
      </button>
      <button type="button" class="ui-icon-button" disabled={!!source.busy} aria-label={$t("source.reload")} use:tooltip={$t("source.reload")} onclick={read}>
        <RotateCw size={opticalIconSize(RotateCw)} aria-hidden="true" />
      </button>
      {#if isView}
        <button type="button" class="ui-icon-button" aria-label={$t("explorer.menu.open")} use:tooltip={$t("explorer.menu.open")} onclick={() => ondata(server.object)}>
          <TableIcon size={15} />
        </button>
      {/if}
      <span class="state" role="status">
        {#if source.busy === "applying"}
          <Loader size={12} label={$t("source.applying")} />
        {:else if source.applied && !dirty}
          <span class="done"><Check size={13} aria-hidden="true" /></span>{$t("source.applied")}
        {/if}
      </span>
      <span class="meta">
        {server.object.kind === "trigger" ? $t("source.on", { table: server.object.table }) : server.object.kind.replace(/([A-Z])/g, " $1").toUpperCase()}
        {#if server.function}
          {@const run = server.function}
          <button type="button" class="link" use:tooltip={$t("source.openFunction")} onclick={() => onopen(run)}>{run.name}()</button>
        {/if}
      </span>
    </div>
    {#if source.notice}
      {@const notice = source.notice}
      <div class="notice" class:error={notice.kind === "failed" || notice.kind === "error"} role="alert" transition:unfold>
        <TriangleAlert size={14} aria-hidden="true" />
        <p>
          {#if notice.kind === "failed"}
            {#if notice.recreate}
              {$t("source.columns")}
            {:else if notice.left === "unknown"}
              {$t("source.failed.unknown")}
            {:else}
              <span class="selectable">{notice.message}</span>
              {#if notice.left !== "intact"}{$t(`source.failed.${notice.left}`)}{/if}
            {/if}
            {#if notice.recreate}{@render link($t("source.recreate"), () => void connected(sources.recreate))}{/if}
            {#if gone}{@render link($t("source.console"), () => onconsole(item.sql))}{/if}
          {:else if notice.kind === "stale"}
            {$t(`source.changed.${notice.source.object.kind}`)}
            {@render link($t("source.stale.take"), () => sources.takeServer(item.id))}
            {@render link($t("source.stale.over"), () => void connected(sources.applyOver))}
          {:else if notice.kind === "signature"}
            {$t("source.signature", { expected: notice.expected })}
            {@render link($t("source.console"), () => onconsole(item.sql))}
          {:else}
            <span class="selectable">{notice.message}</span>
          {/if}
        </p>
      </div>
    {/if}
    <div class="code">
      <SqlEditor
        bind:this={editor}
        value={item.sql}
        {explorer}
        {tables}
        onchange={(sql) => updateQueryConsoleSql(item.id, sql)}
        onsubmit={apply}
        onopentabledefinition={ondefinition}
        openBodies={SQL_BODY.test(server.source ?? "")}
      >
        {#snippet target()}<span class="connection">{profile?.name ?? ""}</span>{/snippet}
      </SqlEditor>
    </div>
  {:else if source.server}
    <div class="empty">
      <span class="sign"><ObjectIcon kind={source.server.object.kind} size={34} /><Lock size={15} aria-hidden="true" /></span>
      <p>{$t("source.denied")}</p>
      {#if source.server.missingPrivilege}<p>{$t("source.deniedPrivilege", { privilege: source.server.missingPrivilege })}</p>{/if}
      <button type="button" class="action-button secondary" disabled={!!source.busy} onclick={read}>{$t("source.retry")}</button>
    </div>
  {:else if source.notice?.kind === "error"}
    <div class="empty" role="alert">
      <p>{$t("source.unread")}</p>
      <p class="selectable">{source.notice.message}</p>
      <button type="button" class="action-button secondary" onclick={read}>{$t("source.retry")}</button>
    </div>
  {:else}
    <div class="empty" role="status"><p class="waiting">{$t("source.reading")}</p></div>
  {/if}
</div>

{#if source.review}
  <SourceReview
    source={source.review.source}
    statements={source.review.statements}
    {profile}
    oncancel={() => sources.cancelReview(item.id)}
    onconfirm={() => void sources.apply(item.id)}
  />
{/if}

<style>
  .object-source {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    outline: none;
  }

  .bar {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 2px;
    padding: var(--space-1) var(--space-2);
  }

  .bar .ui-icon-button:disabled {
    opacity: 0.4;
    pointer-events: none;
  }

  .state {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    margin-left: var(--space-2);
    color: var(--text-secondary);
    font-size: 0.75rem;
    white-space: nowrap;
  }

  /* Con cambios, aplicar es lo que toca. */
  .apply:not(:disabled) {
    color: var(--accent);
  }

  .done {
    display: inline-flex;
    color: var(--success);
    animation: land 320ms var(--ease-out);
  }

  @keyframes land {
    from {
      opacity: 0;
      transform: scale(0.3) rotate(-25deg);
    }
    60% {
      opacity: 1;
      transform: scale(1.25);
    }
  }

  .sign {
    position: relative;
    display: inline-flex;
    margin-bottom: var(--space-1);
  }

  .sign > :global(.lucide) {
    position: absolute;
    right: -0.5rem;
    bottom: -0.125rem;
    border-radius: 50%;
    background: var(--surface-content);
    color: var(--warning);
  }

  .meta {
    min-width: 0;
    margin-left: auto;
    overflow: hidden;
    color: var(--text-secondary);
    font-size: 0.75rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .link {
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }

  .link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .link:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .notice {
    display: flex;
    flex-shrink: 0;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    font-size: 0.75rem;
    line-height: 1.5;
  }

  .notice > :global(svg) {
    flex-shrink: 0;
    margin-top: 0.125rem;
    color: var(--warning);
  }

  .notice.error > :global(svg) {
    color: var(--danger);
  }

  .notice p {
    display: flex;
    min-width: 0;
    flex-wrap: wrap;
    gap: 0 var(--space-3);
    margin: 0;
    overflow-wrap: anywhere;
  }

  .code {
    position: relative;
    min-height: 0;
    flex: 1;
  }

  .connection {
    overflow: hidden;
    padding-right: var(--space-2);
    color: var(--text-secondary);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .empty {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    padding: var(--space-5);
    color: var(--text-secondary);
    font-size: 0.8125rem;
    text-align: center;
  }

  .empty p {
    max-width: 26rem;
    margin: 0;
    overflow-wrap: anywhere;
  }

  .empty .action-button {
    margin-top: var(--space-2);
  }

  /* Lo normal es que tarde menos: que no parpadee. */
  .waiting {
    animation: appear 150ms 300ms both;
  }

  @keyframes appear {
    from {
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .done,
    .waiting {
      animation: none;
    }
  }
</style>
