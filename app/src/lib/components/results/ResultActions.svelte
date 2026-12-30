<script module lang="ts">
  import type { Component, Snippet } from "svelte";
  import type { ToolbarAction } from "$lib/results/toolbarFit";

  export interface ResultAction {
    id: ToolbarAction;
    icon: Component<any>;
    label: string;
    // El nombre en la barra, corto; se ve si hay ancho.
    text: string;
    shortcut?: string;
    disabled?: boolean;
    disabledReason?: string | null;
    tone?: "default" | "submit" | "active" | "danger";
    badge?: number;
    // Algo encendido que hay que ver: no pasa al menu.
    forced?: boolean;
    // Abre un menu, junto al boton que recibe `run`.
    popup?: boolean;
    // Ocupa el lugar del boton en la barra: el campo de buscar.
    field?: Snippet;
    run: (button: HTMLElement) => void;
  }
</script>

<script lang="ts">
  import { tick } from "svelte";
  import { Ellipsis } from "@lucide/svelte";
  import { t } from "$lib/i18n";
  import { tooltip } from "$lib/tooltip";
  import { MOVE_MS, squeeze } from "$lib/motion";
  import { EDIT_GROUPS, ICON_WIDTH, READ_GROUPS, fitToolbar } from "$lib/results/toolbarFit";
  import ToolbarButton from "$lib/components/results/ToolbarButton.svelte";

  // Las acciones del resultado, todas a la vista en bloques: a la izquierda lo
  // que cambia las filas; a la derecha lo que las busca, las saca y las vuelve
  // a pedir. "···" aparece solo si algo no cabe, y lista solo eso.
  let { actions }: { actions: ResultAction[] } = $props();

  let bar = $state<HTMLElement>();
  let width = $state(0);
  let open = $state(false);
  let position = $state({ left: 0, top: 0 });
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLElement>();

  // El ancho del nombre, con la letra de la barra (ToolbarButton: 12 px).
  const canvas = document.createElement("canvas").getContext("2d");
  const FIELD_WIDTH = 280;
  const FIELD_MAX = 400;

  const widths = new Map<string, number>();
  let font = "";

  // Medir obliga a calcular estilos: una vez por nombre.
  function textWidth(text: string): number {
    if (!canvas || !bar) return text.length * 7;
    const known = widths.get(text);
    if (known !== undefined) return known;
    font ||= `12px ${getComputedStyle(bar).fontFamily}`;
    canvas.font = font;
    const measured = Math.ceil(canvas.measureText(text).width);
    widths.set(text, measured);
    return measured;
  }

  const fit = $derived(
    fitToolbar(
      width,
      actions.map((action) => ({
        id: action.id,
        label: 6 + textWidth(action.text) + (action.popup ? 16 : 0),
        keep: action.forced,
        width: action.field ? Math.min(FIELD_WIDTH, width) : undefined,
      })),
    ),
  );
  const shown = $derived(actions.filter((action) => !fit.hidden.has(action.id)));
  const hidden = $derived(actions.filter((action) => fit.hidden.has(action.id)));
  // Mientras el campo se encoge, su boton espera: es la misma pieza.
  let closing = $state<ToolbarAction | null>(null);
  const inGroups = (groups: ToolbarAction[][]) =>
    groups
      .map((ids) => ({
        id: ids[0],
        items: ids.flatMap((id) => shown.find((action) => action.id === id && !action.field && id !== closing) ?? []),
      }))
      .filter((group) => group.items.length > 0);
  const edit = $derived(inGroups(EDIT_GROUPS));
  const read = $derived(inGroups(READ_GROUPS));
  const searching = $derived(actions.find((action) => action.field));

  // Lo que mide el boton de buscar: de ahi sale el campo y ahi vuelve.
  let searchWidth = $state(ICON_WIDTH);
  $effect(() => {
    const search = actions.find((action) => action.id === "search");
    if (search && !search.field) searchWidth = ICON_WIDTH + (fit.labels.has("search") ? 6 + textWidth(search.text) : 0);
  });

  $effect(() => {
    if (hidden.length === 0) open = false;
  });

  async function show() {
    const rect = trigger!.getBoundingClientRect();
    position = { left: Math.max(8, Math.min(rect.right - 240, window.innerWidth - 248)), top: rect.bottom + 4 };
    open = true;
    await tick();
    // Sin lugar abajo, se abre hacia arriba.
    const height = menu!.offsetHeight;
    if (position.top + height > window.innerHeight - 8) position.top = Math.max(8, rect.top - 4 - height);
    menu?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }

  function close(refocus: boolean) {
    open = false;
    if (refocus) trigger?.focus();
  }

  function onKeydown(event: KeyboardEvent) {
    const items = [...menu!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const at = items.indexOf(event.target as HTMLElement);
    let next: HTMLElement | undefined;
    if (event.key === "ArrowDown") next = items[(at + 1) % items.length];
    else if (event.key === "ArrowUp") next = items[(at - 1 + items.length) % items.length];
    else if (event.key === "Home") next = items[0];
    else if (event.key === "End") next = items.at(-1);
    else if (event.key === "Escape") close(true);
    else if (event.key === "Tab") close(false);
    else return;
    if (event.key !== "Tab") event.preventDefault();
    event.stopPropagation();
    next?.focus();
  }

  function onPointerDown(event: PointerEvent) {
    const target = event.target as Node;
    if (open && !menu?.contains(target) && !trigger?.contains(target)) close(false);
  }
</script>

<svelte:window onpointerdown={onPointerDown} />

{#snippet block(group: ResultAction[])}
  <div class="group" transition:squeeze={{ duration: group.every((action) => action.id === "search") ? 0 : MOVE_MS }}>
    {#each group as action (action.id)}
      <span class="slot" transition:squeeze={{ duration: action.id === "search" ? 0 : MOVE_MS }}>
      <ToolbarButton
        icon={action.icon}
        label={action.label}
        shortcut={action.shortcut}
        disabled={action.disabled}
        disabledReason={action.disabledReason}
        tone={action.tone}
        badge={action.badge}
        popup={action.popup}
        text={fit.labels.has(action.id) ? action.text : ""}
        onclick={action.run}
      />
      </span>
    {/each}
  </div>
{/snippet}

<div class="bar" bind:this={bar} bind:clientWidth={width}>
  {#each edit as group (group.id)}{@render block(group.items)}{/each}
  <span class="space"></span>
  <!-- El boton de buscar se abre en campo y empuja a los demas; al cerrar,
       vuelve a su tamaño. -->
  {#if searching}
    {@const id = searching.id}
    <div
      class="field"
      transition:squeeze={{ from: searchWidth, to: FIELD_MAX }}
      onintrostart={() => (closing = null)}
      onoutrostart={() => (closing = id)}
      onoutroend={() => (closing = null)}
    >
      {@render searching.field?.()}
    </div>
  {/if}
  {#each read as group (group.id)}{@render block(group.items)}{/each}
  {#if hidden.length > 0}
    <button
      type="button"
      class="more"
      class:open
      aria-label={$t("results.actions.more")}
      aria-haspopup="menu"
      aria-expanded={open}
      use:tooltip={$t("results.actions.more")}
      bind:this={trigger}
      onclick={() => (open ? close(false) : void show())}
    >
      <Ellipsis size={16} aria-hidden="true" />
    </button>
  {/if}
</div>
{#if open}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    class="ui-menu actions-menu"
    role="menu"
    aria-label={$t("results.actions.more")}
    bind:this={menu}
    style={`left:${position.left}px; top:${position.top}px;`}
    onkeydown={onKeydown}
  >
    {#each hidden as action (action.id)}
      {@const Icon = action.icon}
      <button
        type="button"
        role="menuitem"
        class="ui-menu-item"
        disabled={action.disabled}
        onclick={() => {
          close(true);
          action.run(trigger!);
        }}
      >
        <Icon size={14} aria-hidden="true" />
        <span class="ui-menu-label">{action.label}</span>
        {#if action.shortcut}<kbd class="ui-menu-hint">{action.shortcut}</kbd>{/if}
      </button>
    {/each}
  </div>
{/if}

<style>
  /* Bloques solidos separados como las tarjetas del area de trabajo. */
  .bar {
    display: flex;
    min-width: 0;
    flex: 1;
    align-items: center;
    gap: var(--frame-gap);
  }

  .group {
    display: flex;
    flex-shrink: 0;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--text-primary) 6%, transparent);
  }

  .slot {
    display: flex;
    flex-shrink: 0;
  }

  .field {
    display: flex;
    min-width: 0;
    flex: 0 1 25rem;
  }

  .space {
    min-width: 0;
    flex: 1;
  }

  .more {
    display: inline-flex;
    width: 1.75rem;
    height: 1.75rem;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--text-primary) 6%, transparent);
    color: var(--text-secondary);
    cursor: pointer;
  }

  .more:hover,
  .more.open {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .more:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .actions-menu {
    position: fixed;
    z-index: 1000;
    width: 15rem;
    max-height: calc(100vh - 1rem);
    overflow-y: auto;
  }
</style>
