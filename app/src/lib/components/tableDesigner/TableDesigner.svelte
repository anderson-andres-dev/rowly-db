<script lang="ts">
  import { radioKeys } from "$lib/radioKeys";
  import { tick, untrack } from "svelte";
  import { ArrowDown, ArrowUp, Check, ChevronRight, Copy, Link, Pencil, Plus, Redo2, Trash2, TriangleAlert, Undo2 } from "@lucide/svelte";
  import ObjectIcon from "$lib/components/icons/ObjectIcon.svelte";
  import { ICON_STROKE_STRONG } from "$lib/iconStroke";
  import { recoverFocus } from "$lib/focusZones";
  import { pointerDrag } from "$lib/pointerDrag";
  import { locale, t } from "$lib/i18n";
  import { tooltip } from "$lib/tooltip";
  import { writeClipboard } from "$lib/clipboard";
  import { blocksHeldEnter } from "$lib/dialogKeys";
  import { holdEditorFocus } from "$lib/editor/dialogFocus";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import Select from "$lib/components/Select.svelte";
  import SqlStatements from "$lib/components/results/SqlStatements.svelte";
  import { applyTable, designTable, loadTable, type Design } from "$lib/tableDesign/tableDesign";
  import { History, addColumn, changes, fromWire, newIndex, recoverColumn, type WireDraft, columnById, fitColumns, foreignKeyName, emptyForeignKey, moveColumn, newDraft, removeColumn, risks, setNotNull, setPrimaryKey, toWire, type TableDraft } from "$lib/tableDesign/draft";
  import { someNames } from "$lib/objectActions/objectActions";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import TypeInput from "./TypeInput.svelte";
  import SidePanel from "./SidePanel.svelte";
  import "$lib/styles/review-dialog.css";

  // Diseñar una tabla, nueva o la que hay (`table`): el borrador, lo que el
  // motor avisa y su SQL, en vivo. Nada se ejecuta hasta confirmarlo.
  let { connection, profile, schema, table, onclose, onapplied, onconsole }: {
    connection: number | null;
    profile: ConnectionProfile | undefined;
    schema: string;
    table?: string;
    onclose: () => void;
    onapplied: (table: string) => void;
    onconsole: (sql: string) => void;
  } = $props();

  // Los rechazos llegan ya traducidos: solos o como `message`.
  const reason = (error: unknown) => (typeof error === "string" ? error : ((error as { message?: string } | null)?.message ?? String(error)));

  type Tab = "columns" | "foreignKeys" | "indexes" | "options";

  let draft = $state<TableDraft>(untrack(() => newDraft(schema)));
  let design = $state<Design | null>(null);
  // El diseño del borrador actual: hasta que llega no se puede crear.
  let settled = $state(false);
  let failure = $state<string | null>(null);
  let tab = $state<Tab>("columns");
  let column = $state<number | null>(untrack(() => draft.columns[0]?.id ?? null));
  let foreignKey = $state(0);
  let index = $state(0);
  let reviewing = $state(false);
  let applying = $state(false);
  let leaving = $state(false);
  let sqlHeight = $state(8);
  let dialog = $state<HTMLDialogElement>();
  let nameInput = $state<HTMLInputElement>();

  // La tabla del servidor, tal como llego, y como borrador para comparar.
  let original = $state.raw<WireDraft | null>(null);
  let initial = $state.raw<TableDraft | null>(null);
  let loading = $state(untrack(() => !!table));
  let history = untrack(() => new History(draft));
  let steps = $state({ undo: false, redo: false });
  const refreshSteps = () => (steps = { undo: history.canUndo, redo: history.canRedo });

  const production = $derived(profile?.environment === "production");
  const problems = $derived(design?.problems ?? []);
  const blocked = $derived(problems[0]?.message ?? failure);
  // Que falta el nombre ya lo dice el boton apagado: no se escribe.
  const notice = $derived(problems.find((problem) => problem.message !== $t("backend.design.tableUnnamed"))?.message ?? (problems.length ? null : failure));
  const statements = $derived(design?.statements ?? []);
  const ready = $derived(settled && !blocked && !!design && !loading && (!table || statements.length > 0));
  const changed = $derived(changes(original, toWire(draft)));
  const counts = $derived((["add", "edit", "del"] as const).map((tone) => ({ tone, count: changed.filter((item) => item.tone === tone).length })));
  const risk = $derived(risks(original, toWire(draft)));
  // Sin nada de eso se aplica sin preguntar: los cambios ya estan a la vista.
  const asks = $derived(production || risk.removes || risk.converted.length > 0 || risk.renamed.length > 0);
  // Lo que se pierde es lo primero que hay que saber.
  const summary = $derived.by(() => {
    if (!table) return $t(draft.columns.length === 1 ? "tableDesign.willHaveOne" : "tableDesign.willHaveOther", { count: draft.columns.length });
    const columns = goneColumns.map((item) => item.name);
    if (columns.length > 0) return $t(columns.length === 1 ? "tableDesign.losesOne" : "tableDesign.losesOther", { names: someNames(columns, $t, $locale) });
    const rest = [...goneForeignKeys, ...goneIndexes].map((item) => item.name);
    if (rest.length > 0) return $t(rest.length === 1 ? "tableDesign.dropsOne" : "tableDesign.dropsOther", { names: someNames(rest, $t, $locale) });
    if (risk.converted.length > 0) return $t("tableDesign.converts", { names: someNames(risk.converted, $t, $locale) });
    if (risk.renamed.length > 0) return $t("tableDesign.renames", { names: someNames(risk.renamed, $t, $locale) });
    return $t(changed.length === 1 ? "tableDesign.changeOne" : "tableDesign.changeOther", { count: changed.length });
  });
  const movable = $derived(!table || !!design?.rules.reorder);
  const goneColumns = $derived((initial?.columns ?? []).filter((old) => !draft.columns.some((item) => item.origin === old.origin)));
  const goneForeignKeys = $derived((initial?.foreignKeys ?? []).filter((old) => !draft.foreignKeys.some((key) => key.origin === old.origin)));
  const goneIndexes = $derived((initial?.indexes ?? []).filter((old) => !draft.indexes.some((item) => item.origin === old.origin)));
  // La columna como esta en el servidor, para marcar lo que cambio.
  const was = (item: TableDraft["columns"][number]) => initial?.columns.find((old) => old.origin === item.origin);
  const differs = (item: TableDraft["columns"][number], ...fields: (keyof TableDraft["columns"][number])[]) => {
    const old = was(item);
    return !!old && fields.some((field) => JSON.stringify(old[field]) !== JSON.stringify(item[field]));
  };
  const sql = $derived((design?.statements ?? []).join("\n\n"));
  const dirty = $derived(table ? changed.length > 0 : !!draft.name || draft.columns.length > 1 || draft.indexes.length > 0 || draft.foreignKeys.length > 0);

  $effect(() => {
    if (!table) return;
    untrack(() =>
      loadTable(connection, schema, table).then(
        (found) => {
          original = found;
          initial = fromWire(found);
          draft = fromWire(found);
          history = new History($state.snapshot(draft));
          column = draft.columns[0]?.id ?? null;
          loading = false;
        },
        (error: unknown) => (failure = reason(error)),
      ),
    );
  });

  let asked = 0;
  $effect(() => {
    void JSON.stringify(toWire(draft));
    if (loading) return;
    const request = ++asked;
    settled = false;
    untrack(() =>
      designTable(connection, draft, original).then(
        (next) => {
          if (request !== asked) return;
          design = next;
          failure = null;
          // Un tipo nuevo suelta lo que no admite; eso vuelve a pedirlo.
          if (!fitColumns(draft, next.columns, original ?? undefined)) settled = true;
        },
        (error: unknown) => {
          if (request !== asked) return;
          design = null;
          failure = reason(error);
        },
      ),
    );
  });

  // Un paso de deshacer por pausa, no por tecla.
  $effect(() => {
    void JSON.stringify(draft);
    const timer = setTimeout(() => {
      history.record(draft);
      refreshSteps();
    }, 400);
    return () => clearTimeout(timer);
  });

  function travel(direction: "undo" | "redo") {
    const next = history[direction]($state.snapshot(draft));
    if (next) draft = { ...next, nextId: Math.max(next.nextId, draft.nextId) };
    refreshSteps();
  }

  $effect(() => {
    const modal = dialog;
    if (!modal) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const restoreEditor = holdEditorFocus();
    modal.showModal();
    untrack(() => nameInput?.focus());
    return () => {
      modal.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      restoreEditor();
      if (!opener?.isConnected) void tick().then(recoverFocus);
    };
  });

  const field = (id: number, name = "name") => dialog?.querySelector<HTMLInputElement>(`[data-column="${id}"][data-field="${name}"]`);

  async function add() {
    tab = "columns";
    column = addColumn(draft);
    await tick();
    field(column)?.focus();
  }

  async function remove() {
    if (tab === "options" || nothingToRemove) return;
    if (tab === "columns" && column !== null) {
      const at = draft.columns.findIndex((item) => item.id === column);
      removeColumn(draft, column);
      column = draft.columns[Math.min(at, draft.columns.length - 1)]?.id ?? null;
    } else if (tab === "foreignKeys") {
      draft.foreignKeys.splice(foreignKey, 1);
      foreignKey = Math.max(0, Math.min(foreignKey, draft.foreignKeys.length - 1));
    } else if (tab === "indexes") {
      draft.indexes.splice(index, 1);
      index = Math.max(0, Math.min(index, draft.indexes.length - 1));
    }
    // Quitar lo que tenia el foco no deja al teclado sin donde seguir.
    await tick();
    const neighbour = tab === "columns" && column !== null ? field(column) :
      dialog?.querySelector<HTMLElement>('.pickrow[aria-current="true"]');
    (neighbour ?? dialog?.querySelector<HTMLElement>('[data-designer-add]:not(:disabled)') ??
      dialog?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus();
  }

  function move(delta: number) {
    if (movable && tab === "columns" && column !== null) moveColumn(draft, column, delta);
  }

  async function addForeignKey() {
    foreignKey = draft.foreignKeys.push(emptyForeignKey(null, design?.rules.actions ?? [])) - 1;
    await tick();
    dialog?.querySelector<HTMLElement>("#designer-reference")?.focus();
  }

  async function addIndex() {
    index = draft.indexes.push(newIndex()) - 1;
    await tick();
    dialog?.querySelector<HTMLElement>("#designer-index-first")?.focus();
  }

  // Enter pasa a la columna siguiente (o agrega una); las flechas, de fila.
  function rowKeys(event: KeyboardEvent, id: number, name: string) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const at = draft.columns.findIndex((item) => item.id === id);
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" || event.key === "Enter" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = draft.columns[at + step];
    if (next) field(next.id, name)?.focus();
    else if (event.key === "Enter") void add();
  }

  function keys(event: KeyboardEvent) {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    // Lo que se teclea aqui no llega a los atajos del area de trabajo; Esc lo
    // atiende dialogMotion.ts.
    if (event.key !== "Escape") event.stopPropagation();
    if (reviewing || leaving || event.isComposing) return;
    if (event.altKey && event.key === "Insert") void add();
    else if (event.altKey && event.key === "Delete") void remove();
    else if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) move(event.key === "ArrowUp" ? -1 : 1);
    else if (mod && key === "z") travel(event.shiftKey ? "redo" : "undo");
    else if (mod && (key === "s" || (key === "enter" && !event.shiftKey && !event.altKey && !event.repeat))) {
      if (ready) void submit();
    } else return;
    event.preventDefault();
  }

  function close() {
    if (applying) return;
    if (dirty) leaving = true;
    else onclose();
  }

  // Lo que falla sin haber preguntado se cuenta en el mismo aviso.
  async function submit() {
    if (applying) return;
    applyError = null;
    if (asks) return void (reviewing = true);
    await apply(false);
    if (applied) onapplied(draft.name);
    else reviewing = true;
  }

  let applied = $state(false);
  let applyError = $state<{ message: string; statement: number | null } | null>(null);
  // Sin DDL transaccional, lo anterior al fallo ya quedo aplicado.
  const partial = $derived(!!applyError?.statement && design?.rules.transactional === false);
  async function apply(confirmed: boolean) {
    applying = true;
    applyError = null;
    try {
      await applyTable(connection, $state.snapshot(draft), original, confirmed);
      applied = true;
    } catch (error) {
      const statement = (error as { statementIndex?: number | null } | null)?.statementIndex ?? null;
      applyError = { message: reason(error), statement };
    } finally {
      applying = false;
    }
  }

  function resizeSql(event: PointerEvent) {
    const from = { y: event.clientY, height: sqlHeight };
    pointerDrag(event, {
      move: (next) => (sqlHeight = Math.min(20, Math.max(4, from.height + (from.y - next.clientY) / 16))),
    });
  }

  const tabs = $derived<{ id: Tab; label: string; count: number }[]>([
    { id: "columns", label: $t("tableDesign.columns"), count: draft.columns.length },
    { id: "foreignKeys", label: "Foreign keys", count: draft.foreignKeys.length },
    { id: "indexes", label: "Indexes", count: draft.indexes.length },
    { id: "options", label: $t("tableDesign.options"), count: 0 },
  ]);

  function tabKeys(event: KeyboardEvent & { currentTarget: HTMLElement }) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (tabs.findIndex((item) => item.id === tab) + step + tabs.length) % tabs.length;
    tab = tabs[next].id;
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }

  const defaultText = (item: TableDraft["columns"][number]) =>
    item.autoNumber ? (design?.rules.autoNumber ?? "") : item.default.kind === "null" ? "NULL" : item.default.kind === "literal" ? `'${item.default.value}'` : item.default.value;
  const referenceOf = (id: number) => {
    const key = draft.foreignKeys.find((item) => item.columns.includes(id));
    return key ? (key.refTable ? `${key.refTable}.${key.refColumns[key.columns.indexOf(id)]}` : $t("tableDesign.chooseTable")) : null;
  };
  const names = (ids: (number | null)[]) => ids.map((id) => columnById(draft, id)?.name ?? "").join(", ");
  const nothingToRemove = $derived(tab === "columns" ? column === null : tab === "foreignKeys" ? !draft.foreignKeys[foreignKey] : !draft.indexes[index]);
</script>

{#snippet recover(action: () => void, name: string)}
  <button type="button" class="ui-icon-button recover" aria-label="{$t('tableDesign.recover')} {name}" use:tooltip={$t("tableDesign.recover")} onclick={action}><Undo2 size={13} aria-hidden="true" /></button>
{/snippet}

{#snippet tool(Icon: typeof Copy, label: string, action: () => void, disabled: boolean)}
  <button type="button" class="ui-icon-button" aria-label={label} use:tooltip={label} {disabled} onclick={action}><Icon size={14} aria-hidden="true" /></button>
{/snippet}

<dialog
  class="review-dialog table-designer"
  class:production
  aria-label={$t(table ? "tableDesign.editTitle" : "tableDesign.title")}
  bind:this={dialog}
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
  onkeydown={keys}
  onkeydowncapture={(event) => {
    if (blocksHeldEnter(event)) event.preventDefault();
  }}
>
  <header>
    <span class="db" use:tooltip={profile?.name ?? ""}><ObjectIcon kind="schema" size={18} /><span>{schema}</span></span>
    <ChevronRight size={14} aria-hidden="true" />
    <ObjectIcon kind="table" size={18} />
    <input
      class="name"
      bind:this={nameInput}
      bind:value={draft.name}
      aria-label={$t("tableDesign.tableName")}
      placeholder={$t("tableDesign.tablePlaceholder")}
      size={Math.max((draft.name || $t("tableDesign.tablePlaceholder")).length, 8)}
      spellcheck="false"
      autocomplete="off"
      onkeydown={(event) => {
        if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && draft.columns[0]) field(draft.columns[0].id)?.focus();
      }}
    />
    <span class="grow"></span>
    {#if table}
      {#each counts as item (item.tone)}
        {#if item.count}<span class="count {item.tone}">{item.tone === "add" ? "+" : item.tone === "del" ? "−" : "~"}{item.count}</span>{/if}
      {/each}
    {/if}
  </header>

  <div class="box editor">
    <div class="bar">
      <div class="tabs" role="tablist" tabindex="-1" onkeydown={tabKeys}>
        {#each tabs as item (item.id)}
          <button type="button" role="tab" aria-selected={tab === item.id} tabindex={tab === item.id ? 0 : -1} onclick={() => (tab = item.id)}>
            {item.label}<em>{item.count || ""}</em>
          </button>
        {/each}
      </div>
      <span class="grow"></span>
      {#if tab === "columns" && movable}
        {@render tool(ArrowUp, $t("tableDesign.up"), () => move(-1), draft.columns[0]?.id === column)}
        {@render tool(ArrowDown, $t("tableDesign.down"), () => move(1), draft.columns.at(-1)?.id === column)}
      {/if}
      {#if tab !== "options"}{@render tool(Trash2, $t("tableDesign.remove"), remove, nothingToRemove)}{/if}
      <span class="rule"></span>
      {@render tool(Undo2, $t("tableDesign.undo"), () => travel("undo"), !steps.undo)}
      {@render tool(Redo2, $t("tableDesign.redo"), () => travel("redo"), !steps.redo)}
    </div>

    {#if tab === "options"}
      <div class="options">
        <label><span>COMMENT</span><input class="input" bind:value={draft.comment} /></label>
        {#if design?.rules.storageEngines.length}
          <div class="option">
            <span>ENGINE</span>
            <div class="choices" use:radioKeys role="radiogroup" aria-label="ENGINE">
              {#each design.rules.storageEngines as engine, position (engine)}
                <button type="button" role="radio" aria-checked={draft.storageEngine ? draft.storageEngine.toLowerCase() === engine.toLowerCase() : position === 0} onclick={() => (draft.storageEngine = !table && position === 0 ? "" : engine)}>{engine}</button>
              {/each}
            </div>
          </div>
          <div class="option">
            <span>COLLATE</span>
            <Select
              value={draft.collation}
              options={[{ value: "", label: "DEFAULT" }, ...[...new Set([...(original?.collation ? [original.collation] : []), ...design.rules.collations])].map((value) => ({ value, label: value }))].filter((option) => !table || option.value)}
              label="COLLATE"
              wide
              compact
              onchange={(value) => (draft.collation = value)}
            />
          </div>
        {/if}
      </div>
    {:else}
      <div class="work">
        <div class="grid">
          {#if tab === "columns"}
            <table class="columns">
              <thead>
                <tr><th class="num"></th><th>{$t("tableDesign.name")}</th><th class="type">{$t("tableDesign.type")}</th><th class="nn">NOT NULL</th><th class="default">DEFAULT</th><th>REFERENCES</th></tr>
              </thead>
              <tbody>
                {#each draft.columns as item, position (item.id)}
                  {@const reference = referenceOf(item.id)}
                  <tr class:current={item.id === column} class:inserted={!!table && !item.origin} onfocusin={() => (column = item.id)} onpointerdown={() => (column = item.id)}>
                    <td class="num">{position + 1}</td>
                    <td class:modified={differs(item, "name", "primaryKey")}>
                      <div class="named">
                        <button type="button" class="pk" aria-pressed={item.primaryKey} aria-label="PRIMARY KEY" use:tooltip={"PRIMARY KEY"} disabled={item.locked || (!item.primaryKey && design?.columns[position]?.primaryKey === false)} onclick={() => setPrimaryKey(item, !item.primaryKey)}>
                          <ObjectIcon kind="key" />
                        </button>
                        <input class="cell" data-column={item.id} data-field="name" aria-label={$t("tableDesign.name")} placeholder={$t("tableDesign.column").toLowerCase()} spellcheck="false" autocomplete="off" readonly={item.locked} bind:value={item.name} onkeydown={(event) => rowKeys(event, item.id, "name")} />
                      </div>
                    </td>
                    <td class:modified={differs(item, "dataType", "unsigned")}>
                      <TypeInput value={item.dataType} types={design?.rules.types ?? []} label={$t("tableDesign.type")} column={item.id} locked={item.locked} onchange={(value) => (item.dataType = value)} onkeydown={(event) => rowKeys(event, item.id, "type")} />
                    </td>
                    <td class="nn" class:modified={differs(item, "notNull")}>
                      <button type="button" class="ui-checkbox" role="checkbox" aria-checked={item.notNull} aria-label="NOT NULL" disabled={item.locked || item.primaryKey || item.autoNumber} onclick={() => setNotNull(item, !item.notNull)}>
                        <span class="ui-checkbox-box" aria-hidden="true">{#if item.notNull}<Check size={10} strokeWidth={ICON_STROKE_STRONG} />{/if}</span>
                      </button>
                    </td>
                    <td class="shown" class:modified={differs(item, "default", "autoNumber")}>{defaultText(item)}</td>
                    <td class="shown">{#if reference}<Link size={12} aria-hidden="true" /> {reference}{/if}</td>
                  </tr>
                {/each}
                {#each goneColumns as item (item.id)}
                  <tr class="deleted">
                    <td class="num"></td>
                    <td class="shown">{item.name}</td>
                    <td class="shown">{item.dataType}</td>
                    <td></td>
                    <td></td>
                    <td>{@render recover(() => initial && recoverColumn(draft, initial, item.id), item.name)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
            <button type="button" class="addrow" data-designer-add onclick={() => void add()}><Plus size={14} aria-hidden="true" />{$t("tableDesign.column")}</button>
          {:else if tab === "foreignKeys"}
            {#if draft.foreignKeys.length || goneForeignKeys.length}
              <table>
                <thead><tr><th class="num"></th><th>{$t("tableDesign.name")}</th><th>{$t("tableDesign.columns")}</th><th>REFERENCES</th><th class="default">ON DELETE</th></tr></thead>
                <tbody>
                  {#each draft.foreignKeys as key, position (position)}
                    <tr class:current={position === foreignKey}>
                      <td class="num">{position + 1}</td>
                      <td><button type="button" class="pickrow" aria-current={position === foreignKey} onclick={() => (foreignKey = position)}>{foreignKeyName(draft, key)}</button></td>
                      <td class="shown">{names(key.columns)}</td>
                      <td class="shown">{key.refTable ? `${key.refTable} (${key.refColumns.join(", ")})` : ""}</td>
                      <td class="shown">{key.onDelete}</td>
                    </tr>
                  {/each}
                  {#each goneForeignKeys as key (key.origin)}
                    <tr class="deleted">
                      <td class="num"></td>
                      <td class="shown">{key.name}</td>
                      <td class="shown">{key.columns.map((id) => columnById(initial!, id)?.name ?? "").join(", ")}</td>
                      <td class="shown">{key.refTable}</td>
                      <td>
                        {#if key.columns.every((id) => columnById(draft, id))}
                          {@render recover(() => draft.foreignKeys.push(structuredClone(key)), key.name)}
                        {/if}
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
              <button type="button" class="addrow" data-designer-add onclick={addForeignKey}><Plus size={14} aria-hidden="true" />Foreign key</button>
            {:else}
              <div class="empty">{$t("tableDesign.noForeignKeys")}<button type="button" class="action-button secondary" disabled={!design?.keys.length} data-designer-add onclick={addForeignKey}><Plus size={14} aria-hidden="true" />Foreign key</button></div>
            {/if}
          {:else if draft.indexes.length || goneIndexes.length}
            <table>
              <thead><tr><th class="num"></th><th>{$t("tableDesign.name")}</th><th>{$t("tableDesign.columns")}</th><th class="nn">UNIQUE</th></tr></thead>
              <tbody>
                {#each draft.indexes as item, position (position)}
                  <tr class:current={position === index}>
                    <td class="num">{position + 1}</td>
                    <td><button type="button" class="pickrow" aria-current={position === index} onclick={() => (index = position)}>{item.name || $t("tableDesign.newIndex")}</button></td>
                    <td class="shown">{names(item.columns)}</td>
                    <td class="nn">{#if item.unique}<Check size={12} />{/if}</td>
                  </tr>
                {/each}
                {#each goneIndexes as item (item.origin)}
                  <tr class="deleted">
                    <td class="num"></td>
                    <td class="shown">{item.name}</td>
                    <td class="shown">{item.columns.map((id) => columnById(initial!, id)?.name ?? "").join(", ")}</td>
                    <td class="nn">
                      {#if item.columns.every((id) => columnById(draft, id))}
                        {@render recover(() => draft.indexes.push(structuredClone(item)), item.name)}
                      {/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
            <button type="button" class="addrow" data-designer-add onclick={addIndex}><Plus size={14} aria-hidden="true" />Index</button>
          {:else}
            <div class="empty">{$t("tableDesign.noIndexes")}<button type="button" class="action-button secondary" data-designer-add onclick={addIndex}><Plus size={14} aria-hidden="true" />Index</button></div>
          {/if}
        </div>
        <aside>
          <SidePanel
            {draft}
            {design}
            {tab}
            {column}
            {foreignKey}
            {index}
            onunlink={async (at) => {
              draft.foreignKeys.splice(at, 1);
              foreignKey = 0;
              await tick();
              if (column !== null) field(column)?.focus();
            }}
          />
        </aside>
      </div>
    {/if}
  </div>

  <div class="split" role="slider" tabindex="0" aria-label={$t("tableDesign.sqlHeight")} aria-orientation="vertical" aria-valuemin={4} aria-valuemax={20} aria-valuenow={Math.round(sqlHeight)} onpointerdown={resizeSql} onkeydown={(event) => {
    const step = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    sqlHeight = Math.min(20, Math.max(4, sqlHeight + step));
  }}></div>
  <div class="box">
    <div class="bar">
      <span class="bar-title">SQL</span>
      <span class="grow"></span>
      {@render tool(Copy, $t("tableDesign.copySql"), () => void writeClipboard(sql), !sql)}
    </div>
    <div class="sql" style:height={`${sqlHeight}rem`}>
      {#if draft.name && statements.length}<SqlStatements {statements} />{:else if table && draft.name}<p class="quiet">{$t("tableDesign.noChanges")}</p>{/if}
    </div>
  </div>

  <footer data-dialog-actions>
    <button type="button" class="action-button secondary" disabled={!ready} onclick={() => onconsole(sql)}>{$t("tableDesign.openConsole")}</button>
    <span class="grow"></span>
    {#if notice}<span class="blocked" role="status"><TriangleAlert size={14} aria-hidden="true" /><span>{notice}</span></span>{/if}
    <button type="button" class="action-button secondary" onclick={close}>{$t("common.cancel")}</button>
    <button type="button" class="action-button primary" disabled={!ready || applying} onclick={() => void submit()}>{$t(!table ? "tableDesign.create" : asks ? "tableDesign.review" : "tableDesign.doEdit")}</button>
  </footer>

  {#if reviewing}
    <ConfirmDialog
      name="table-review"
      tone={risk.removes ? "danger" : "accent"}
      icon={risk.removes ? Trash2 : table ? Pencil : Plus}
      title={$t(table ? "tableDesign.ask.edit" : "tableDesign.ask.create", { name: draft.name })}
      message={partial ? $t("tableDesign.partial", { done: applyError?.statement ?? 0, total: statements.length }) : summary}
      error={applyError?.message}
      {profile}
      {statements}
      failed={applyError?.statement}
      destructive={risk.removes || production}
      cancelLabel={$t("common.back")}
      confirmLabel={$t(table ? "tableDesign.doEdit" : "tableDesign.doCreate")}
      ready={ready && !partial}
      busy={applying}
      locked={applying}
      stay
      dismiss={applied}
      onconfirm={() => void apply(true)}
      oncancel={() => {
        reviewing = false;
        if (applied) onapplied(draft.name);
      }}
    />
  {/if}

  {#if leaving}
    <ConfirmDialog
      icon={Undo2}
      title={$t(table ? "tableDesign.discardChanges" : "tableDesign.discardTitle")}
      message={$t("tableDesign.discardMessage")}
      confirmLabel={$t("tableDesign.discard")}
      onconfirm={onclose}
      oncancel={() => (leaving = false)}
    />
  {/if}
</dialog>

<style>
  .table-designer {
    width: min(72rem, calc(100vw - 2rem));
    height: min(48rem, calc(100vh - 4rem));
    gap: var(--space-3);
  }

  .table-designer[open] {
    gap: var(--space-3);
  }

  .grow {
    flex: 1;
  }

  header {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 2.5rem;
  }

  header > :global(svg) {
    flex: none;
    color: var(--text-secondary);
  }

  .db {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--text-secondary);
    font-family: var(--font-mono);
    font-size: 0.9375rem;
  }

  .name {
    height: 2.125rem;
    max-width: 32rem;
    padding: 0 var(--space-1);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-primary);
    font: 600 1.0625rem var(--font-mono);
    outline: none;
  }

  .name:placeholder-shown {
    border-color: var(--control-border);
    border-style: dashed;
  }

  .name:hover {
    border-color: var(--border);
  }

  .name:focus {
    border-color: var(--focus-ring);
    background: var(--surface-content);
  }

  .box {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-content);
  }

  .editor,
  .fill {
    flex: 1;
  }

  .bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    min-height: var(--card-header);
    padding-right: var(--space-2);
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }

  .bar-title {
    padding: 0 var(--space-3);
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 600;
  }

  .rule {
    width: 1px;
    height: 1rem;
    margin: 0 var(--space-1);
    background: var(--border);
  }

  .tabs {
    display: flex;
    align-self: stretch;
  }

  .tabs button {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 0 var(--space-4);
    border: 0;
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 500;
    cursor: pointer;
  }

  .tabs button[aria-selected="true"] {
    background: var(--surface-content);
    box-shadow: inset 0 2px 0 var(--accent);
    color: var(--text-primary);
  }

  .tabs em {
    font-size: 0.6875rem;
    font-style: normal;
    font-variant-numeric: tabular-nums;
  }

  button:focus-visible,
  .split:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .work {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr) 22rem;
    min-height: 0;
  }

  .grid {
    min-width: 0;
    overflow: auto;
  }

  aside {
    min-height: 0;
    overflow: auto;
    border-left: 1px solid var(--border);
    background: var(--surface);
    font-size: 0.8125rem;
  }

  table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    table-layout: fixed;
    font-size: 0.8125rem;
  }

  th {
    position: sticky;
    top: 0;
    z-index: 1;
    height: 1.875rem;
    padding: 0 var(--space-3);
    border-bottom: 1px solid var(--grid-line);
    background: var(--surface-content);
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 600;
    text-align: left;
    white-space: nowrap;
  }

  td {
    height: 1.875rem;
    padding: 0;
    overflow: hidden;
    border-right: 1px solid var(--grid-line);
    border-bottom: 1px solid var(--grid-line);
    white-space: nowrap;
  }

  .num {
    width: 2.75rem;
    padding: 0;
    color: var(--text-secondary);
    font: 0.6875rem var(--font-mono);
    text-align: center;
  }

  .nn {
    width: 5.25rem;
    padding: 0;
    text-align: center;
  }

  .columns {
    min-width: 40rem;
  }

  .columns .type {
    width: 20%;
  }

  .default {
    width: 18%;
  }

  tr.current td {
    background: color-mix(in srgb, var(--accent) 9%, transparent);
  }

  tr.current td.num {
    color: var(--accent);
  }

  tr.inserted td {
    background: color-mix(in srgb, var(--success) 20%, transparent);
  }

  td.modified,
  tr.current td.modified {
    background: color-mix(in srgb, var(--accent) 24%, transparent);
  }

  tr.deleted td {
    background: color-mix(in srgb, var(--danger-solid) 17%, transparent);
  }

  tr.deleted .shown {
    text-decoration: line-through;
  }

  .recover {
    width: 1.5rem;
    height: 1.5rem;
  }

  .count {
    font: 600 0.75rem var(--font-mono);
    font-variant-numeric: tabular-nums;
  }

  .count.add {
    color: var(--success);
  }

  .count.edit {
    color: var(--accent);
  }

  .count.del {
    color: var(--danger);
  }

  .shown {
    padding: 0 var(--space-3);
    color: var(--text-secondary);
    font: 0.75rem var(--font-mono);
    text-overflow: ellipsis;
  }

  td :global(input.cell) {
    width: 100%;
    height: 1.875rem;
    box-sizing: border-box;
    padding: 0 var(--space-3);
    border: 0;
    background: none;
    color: inherit;
    font: 0.75rem var(--font-mono);
    text-overflow: ellipsis;
    outline: none;
  }

  td :global(input.cell:focus) {
    box-shadow: inset 0 0 0 2px var(--focus-ring);
  }

  .named {
    display: flex;
    align-items: center;
  }

  .pk {
    display: grid;
    flex: none;
    place-items: center;
    width: 1.75rem;
    height: 1.875rem;
    border: 0;
    background: none;
    color: color-mix(in srgb, var(--text-secondary) 40%, transparent);
    cursor: pointer;
  }

  .pk[aria-pressed="true"] {
    color: var(--key-primary);
  }

  .pk:disabled {
    visibility: hidden;
  }

  .named :global(input.cell) {
    padding-left: var(--space-1);
  }

  .nn .ui-checkbox {
    justify-content: center;
  }

  .pickrow {
    width: 100%;
    height: 1.875rem;
    overflow: hidden;
    padding: 0 var(--space-3);
    border: 0;
    background: none;
    color: inherit;
    font: 0.75rem var(--font-mono);
    text-align: left;
    text-overflow: ellipsis;
    cursor: pointer;
  }

  .addrow {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    height: 1.875rem;
    padding: 0 var(--space-4);
    border: 0;
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }

  .addrow:hover {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .empty {
    display: grid;
    height: 100%;
    place-content: center;
    justify-items: center;
    gap: var(--space-3);
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .options {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-3);
    overflow: auto;
    padding: var(--space-4);
    font-size: 0.75rem;
  }

  .options label,
  .option {
    display: grid;
    grid-template-columns: 6.75rem minmax(0, 30rem);
    align-items: center;
    gap: var(--space-2);
  }

  .options span {
    color: var(--text-secondary);
    font-family: var(--font-mono);
  }

  .input {
    height: 1.875rem;
    box-sizing: border-box;
    padding: 0 var(--space-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-content);
    color: var(--text-primary);
    font: 0.75rem var(--font-mono);
    outline: none;
  }

  .input:focus {
    border-color: var(--focus-ring);
    box-shadow: 0 0 0 1px var(--focus-ring);
  }

  .choices {
    display: flex;
    gap: var(--space-2);
  }

  .choices button {
    min-height: 1.75rem;
    padding: 0 var(--space-3);
    border: 1px solid var(--border);
    border-radius: 999px;
    background: none;
    color: var(--text-secondary);
    font: 0.6875rem var(--font-mono);
    cursor: pointer;
  }

  .choices button[aria-checked="true"] {
    border-color: transparent;
    background: color-mix(in srgb, var(--accent) 24%, transparent);
    color: var(--text-primary);
    font-weight: 600;
  }

  .split {
    height: 6px;
    margin: calc(-1 * var(--space-2)) 0;
    border-radius: 3px;
    cursor: row-resize;
    touch-action: none;
  }

  .split:hover {
    background: color-mix(in srgb, var(--accent) 45%, transparent);
  }

  .sql {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .sql > :global(.code),
  .fill > :global(.code) {
    flex: 1;
    min-height: 0;
  }

  .quiet {
    margin: 0;
    padding: var(--space-3);
    color: var(--text-secondary);
    font: 0.75rem var(--font-mono);
  }

  .apply-error {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--danger-solid) 17%, transparent);
    font-size: 0.8125rem;
  }

  footer {
    align-items: center;
  }

  .blocked {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    color: var(--danger);
    font-size: 0.75rem;
  }

  .blocked span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (max-width: 60rem) {
    .work {
      grid-template-columns: minmax(0, 1fr) 17rem;
    }
  }
</style>
