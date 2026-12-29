<script lang="ts">
  import { Layers, Plus, Search } from "@lucide/svelte";
  import { tick, untrack } from "svelte";
  import SpaceLogos from "$lib/components/SpaceLogos.svelte";
  import { itemDetail } from "$lib/connections/startText";
  import { t } from "$lib/i18n";
  import { scrollFade } from "$lib/scrollFade";
  import { matchesItem, type StartItem } from "$lib/stores/spaces";
  import { tooltip } from "$lib/tooltip";

  // El selector de conexiones y espacios: cambiar a otro, o añadir una conexion
  // al abierto. El foco se queda en el campo; las flechas mueven la marca.
  let { mode, items, query: initialQuery = "", onswitch, onadd, onnew, onsavespace, onclose }: {
    mode: "switch" | "add";
    // Lo que se ofrece: sin lo que ya esta abierto.
    items: { switchable: StartItem[]; addable: string[] };
    // Con lo que se habia escrito, al volver del formulario.
    query?: string;
    onswitch: (item: StartItem) => void;
    onadd: (item: StartItem) => void;
    onnew: (query: string) => void;
    // null: lo abierto ya tiene nombre, o es una sola conexion.
    onsavespace: (() => void) | null;
    onclose: () => void;
  } = $props();

  let dialog = $state<HTMLDialogElement>();
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();
  let query = $state(untrack(() => initialQuery));
  // Al abrir no hay ninguna; al buscar, la primera que coincide.
  const first = () => (query.trim() ? 0 : -1);
  let marked = $state(untrack(first));
  // Lo elegido corre cuando el dialogo termino de cerrarse: nunca hay dos.
  let chosen: (() => void) | null = null;

  const title = $derived($t(mode === "switch" ? "connections.finder.switch" : "explorer.connection.addExisting"));
  const found = $derived(items.switchable.filter((item) => matchesItem(item, query) && (mode === "switch" || (item.profile && items.addable.includes(item.id)))));
  const spaces = $derived(found.filter((item) => !item.profile));
  const rows = $derived([...spaces, ...found.filter((item) => item.profile)]);
  const at = $derived(Math.min(marked, rows.length - 1));

  $effect(() => {
    if (dialog && !dialog.open) {
      dialog.showModal();
      input?.focus();
      input?.select();
    }
  });

  function finish(action: () => void) {
    chosen = action;
    dialog?.close();
  }

  const pick = (item: StartItem) => finish(() => (mode === "switch" ? onswitch(item) : onadd(item)));
  const canAdd = (item: StartItem) => mode === "switch" && item.profile !== null && items.addable.includes(item.id);

  async function onKeydown(event: KeyboardEvent) {
    // Con un IME a medias, las teclas son suyas.
    if (event.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      marked = Math.min(rows.length - 1, Math.max(0, at + step));
      await tick();
      list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && rows[at]) {
      event.preventDefault();
      const item = rows[at];
      if (event.ctrlKey && canAdd(item)) finish(() => onadd(item));
      else if (!event.ctrlKey) pick(item);
    }
  }
</script>

{#snippet row(item: StartItem, index: number)}
  <div class="row" class:marked={index === at} id={`finder-${index}`} role="option" aria-selected={index === at}>
    <button type="button" class="row-main" tabindex="-1" data-start-item={item.id} onclick={() => pick(item)}>
      <span class="logos-cell"><SpaceLogos profiles={item.members} size={20} /></span>
      <strong>{item.name}</strong>
      <span>{itemDetail(item, $t)}</span>
      <span class:production={item.profile?.environment === "production"}>
        {item.profile?.environment ? $t(`connections.environment.${item.profile.environment}`) : ""}
      </span>
    </button>
    {#if mode === "switch"}
      {#if canAdd(item)}
        <button type="button" class="ui-icon-button" aria-label={$t("connections.finder.addNamed", { name: item.name })} use:tooltip={$t("connections.finder.add")} onclick={() => finish(() => onadd(item))}>
          <Plus size={14} aria-hidden="true" />
        </button>
      {:else}
        <span class="no-add"></span>
      {/if}
    {/if}
  </div>
{/snippet}

<dialog
  bind:this={dialog}
  aria-label={title}
  onclose={() => (chosen ?? onclose)()}
  onclick={(event) => {
    if (event.target === dialog) dialog?.close();
  }}
>
  <div class="ui-field">
    <Search size={14} aria-hidden="true" />
    <input
      bind:this={input}
      bind:value={query}
      type="text"
      role="combobox"
      aria-expanded="true"
      aria-controls="finder-list"
      aria-activedescendant={at >= 0 ? `finder-${at}` : undefined}
      aria-label={title}
      placeholder={title}
      autocomplete="off"
      spellcheck="false"
      oninput={() => (marked = first())}
      onkeydown={onKeydown}
    />
  </div>
  <div class="list" id="finder-list" role="listbox" aria-label={title} bind:this={list} use:scrollFade>
    {#if spaces.length > 0}
      <div role="group" aria-label={$t("connections.spaces.title")}>
        <h2 role="presentation">{$t("connections.spaces.title")}</h2>
        {#each spaces as item, index (item.id)}{@render row(item, index)}{/each}
      </div>
    {/if}
    {#if rows.length > spaces.length}
      <div role="group" aria-label={$t("connections.spaces.connections")}>
        <h2 role="presentation">{$t("connections.spaces.connections")}</h2>
        {#each rows.slice(spaces.length) as item, index (item.id)}{@render row(item, spaces.length + index)}{/each}
      </div>
    {/if}
    {#if rows.length === 0}<p>{$t("connections.search.none")}</p>{/if}
  </div>
  <footer>
    {#if mode === "switch"}
      <button type="button" class="start-quiet" onclick={() => finish(() => onnew(query))}><Plus size={14} aria-hidden="true" />{$t("connections.newConnection")}</button>
    {/if}
    {#if mode === "switch" && onsavespace}
      <button type="button" class="start-quiet" onclick={() => onsavespace && finish(onsavespace)}><Layers size={14} aria-hidden="true" />{$t("connections.spaces.saveAs")}</button>
    {/if}
    <span class="keys ui-keys" aria-hidden="true">
      <kbd>Enter</kbd>{$t(mode === "switch" ? "connections.finder.go" : "connections.finder.add")}
      {#if mode === "switch"}<kbd>Ctrl</kbd><kbd>Enter</kbd>{$t("connections.finder.add")}{/if}
    </span>
  </footer>
</dialog>

<style>
  dialog {
    font-variant-numeric: tabular-nums;
    width: min(40rem, calc(100vw - 2rem));
    max-width: none;
    margin: var(--finder-top) auto 0;
    padding: var(--space-2);
    box-sizing: border-box;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-elevated);
    box-shadow: var(--shadow-elevated);
    color: var(--text-primary);
    font-size: 0.8125rem;
  }

  dialog > .ui-field {
    height: 2.25rem;
  }

  .list {
    max-height: min(23.25rem, calc(100vh - var(--finder-top) - 9rem));
    overflow: auto;
  }

  h2 {
    margin: var(--space-2) 0 0;
    padding: var(--space-1) var(--space-3);
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 500;
  }

  .row {
    display: flex;
    align-items: center;
    border-radius: var(--radius-sm);
  }

  .row:hover {
    background: color-mix(in srgb, var(--text-primary) 6%, transparent);
  }

  .row.marked {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }

  .row-main {
    display: grid;
    min-width: 0;
    height: 2.375rem;
    flex: 1;
    grid-template-columns: 56px minmax(0, 1fr) minmax(0, 1fr) 100px;
    align-items: center;
    padding: 0 var(--space-3);
    border: 0;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .row-main > :not(.logos-cell) {
    overflow: hidden;
    padding-right: var(--space-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .logos-cell {
    display: inline-flex;
  }

  strong {
    color: var(--text-primary);
    font-weight: 500;
  }

  .production {
    color: var(--danger);
  }

  .row .ui-icon-button,
  .no-add {
    width: 1.75rem;
    flex: none;
    margin-right: 6px;
  }

  p {
    margin: var(--space-5) var(--space-3);
    color: var(--text-secondary);
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    margin-top: var(--space-2);
  }

  .keys {
    gap: var(--space-1);
    margin-left: auto;
    padding-right: var(--space-2);
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .keys kbd:not(:first-child) {
    margin-left: var(--space-1);
  }

  .start-quiet:hover {
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
  }
</style>
