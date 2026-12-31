<script lang="ts">
  import { ArrowLeft, Ellipsis, LoaderCircle, Pencil, Plus, Search, Trash2, PlugZap } from "@lucide/svelte";
  import Button from "$lib/components/Button.svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import SpaceLogos from "$lib/components/SpaceLogos.svelte";
  import { itemDetail } from "$lib/connections/startText";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import { t } from "$lib/i18n";
  import { matchesItem, type StartItem } from "$lib/stores/spaces";

  // Todo lo guardado, en filas: abrir, editar y eliminar.
  let { items, connectingId = null, error = null, onback, onopen, onedit, ondelete, onnew }: {
    items: StartItem[];
    connectingId?: string | null;
    error?: string | null;
    onback: () => void;
    onopen: (item: StartItem) => void;
    onedit: (item: StartItem) => void;
    ondelete: (item: StartItem) => void;
    onnew: () => void;
  } = $props();

  let query = $state("");
  let input = $state<HTMLInputElement>();
  let menu = $state<{ x: number; y: number; id: string; from: HTMLElement } | null>(null);

  const busy = $derived(connectingId !== null);
  const found = $derived(items.filter((item) => matchesItem(item, query)));
  const byName = (list: StartItem[]) => [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const sections = $derived([
    { title: "connections.spaces.title" as const, items: byName(found.filter((item) => !item.profile)) },
    { title: "connections.spaces.connections" as const, items: byName(found.filter((item) => item.profile)) },
  ].filter((section) => section.items.length > 0));

  $effect(() => input?.focus());

  const menuItem = $derived(items.find((item) => item.id === menu?.id));
  const actions = $derived.by((): ContextMenuItem[] => {
    const item = menuItem;
    if (!item) return [];
    return [
      { label: $t("connections.row.open"), icon: PlugZap, action: () => onopen(item) },
      { label: $t("connections.row.edit"), icon: Pencil, action: () => onedit(item) },
      { label: $t("connections.row.delete"), icon: Trash2, separatorBefore: true, action: () => ondelete(item) },
    ];
  });

  function openMenu(event: MouseEvent, id: string, pointed: boolean) {
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    const from = event.currentTarget as HTMLElement;
    const box = from.getBoundingClientRect();
    menu = { x: pointed ? event.clientX : box.right, y: pointed ? event.clientY : box.bottom + 4, id, from };
  }

  function closeMenu() {
    menu?.from.focus({ preventScroll: true });
    menu = null;
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.isComposing || menu || event.key !== "Escape") return;
    event.preventDefault();
    if (query) query = "";
    else onback();
  }

  function onSearchKeydown(event: KeyboardEvent) {
    if (!event.isComposing && event.key === "Enter" && sections[0] && !busy) onopen(sections[0].items[0]);
  }

  // De una fila a la otra, con el campo antes de la primera.
  function onRowsKeydown(event: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || event.isComposing) return;
    const stops = [input, ...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(".row-main")];
    const at = stops.findIndex((stop) => stop === event.target || stop?.parentElement?.contains(event.target as Node));
    if (at < 0) return;
    event.preventDefault();
    stops[at + step]?.focus();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="start-page ui-panel" aria-labelledby="all-title" onkeydown={onKeydown}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="column" onkeydown={onRowsKeydown}>
    <header>
      <button type="button" class="ui-icon-button start-back" aria-label={$t("connections.start.back")} onclick={onback}>
        <ArrowLeft size={16} aria-hidden="true" />
      </button>
      <h1 id="all-title" class="start-hidden">{$t("connections.start.all")}</h1>
      <div class="start-search">
        <div class="ui-field">
          <Search size={14} aria-hidden="true" />
          <input bind:this={input} bind:value={query} type="text" placeholder={$t("connections.search.label")} aria-label={$t("connections.search.label")} autocomplete="off" spellcheck="false" onkeydown={onSearchKeydown} />
        </div>
        <Button type="button" variant="primary" disabled={busy} onclick={onnew}><Plus size={14} aria-hidden="true" />{$t("connections.newConnection")}</Button>
      </div>
    </header>
    {#if error}<p class="error" role="alert">{error}</p>{/if}

    {#each sections as section (section.title)}
      <section aria-label={$t(section.title)}>
        <h2>{$t(section.title)}</h2>
        {#each section.items as item (item.id)}
          {@const environment = item.profile?.environment}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="row" class:open={menu?.id === item.id} oncontextmenu={(event) => openMenu(event, item.id, true)}>
            <button type="button" class="row-main" data-start-item={item.id} disabled={busy} aria-busy={connectingId === item.id} onclick={() => onopen(item)}>
              <span class="logos-cell">
                {#if connectingId === item.id}<LoaderCircle size={16} class="spin" aria-label={$t("connections.connecting")} />{:else}<SpaceLogos profiles={item.members} size={22} />{/if}
              </span>
              <strong>{item.name}</strong>
              <span>{itemDetail(item, $t)}</span>
              <span class:production={environment === "production"}>{environment ? $t(`connections.environment.${environment}`) : ""}</span>
            </button>
            <button type="button" class="ui-icon-button" aria-label={$t("connections.row.options", { name: item.name })} aria-haspopup="menu" aria-expanded={menu?.id === item.id} disabled={busy} onclick={(event) => openMenu(event, item.id, false)}>
              <Ellipsis size={16} aria-hidden="true" />
            </button>
          </div>
        {/each}
      </section>
    {:else}
      <p class="start-empty">{$t("connections.search.none")}</p>
    {/each}
  </div>
</section>

{#if menu && menuItem}
  <ContextMenu x={menu.x} y={menu.y} align="end" label={$t("connections.row.options", { name: menuItem.name })} items={actions} onclose={closeMenu} />
{/if}

<style>
  .column {
    display: flex;
    max-width: 45rem;
    flex-direction: column;
    gap: var(--space-6);
    margin: 0 auto;
    padding: 0 48px 32px;
  }

  header {
    position: sticky;
    z-index: 1;
    top: 0;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 32px 0 var(--space-3);
    background: var(--surface-content);
  }

  .start-search {
    flex: 1;
  }

  h2 {
    margin: 0;
    padding: 0 var(--space-3) var(--space-1);
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 500;
  }

  .row {
    display: flex;
    align-items: center;
    padding-right: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .row:hover,
  .row.open {
    background: var(--surface-hover);
  }

  .row-main {
    display: grid;
    min-width: 0;
    height: 2.5rem;
    flex: 1;
    grid-template-columns: 56px minmax(0, 1.1fr) minmax(0, 1.1fr) 7.5rem;
    align-items: center;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.8125rem;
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
    align-items: center;
  }

  strong {
    color: var(--text-primary);
    font-weight: 500;
  }

  .production,
  .error {
    color: var(--danger);
  }

  .error {
    margin: 0;
    font-size: 0.8125rem;
  }

  .row-main:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .row :global(.spin) {
    animation: row-spin 0.8s linear infinite;
  }

  @keyframes row-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .row :global(.spin) {
      animation: none;
    }
  }
</style>
