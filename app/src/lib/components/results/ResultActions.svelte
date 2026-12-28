<script module lang="ts">
  import type { Component, Snippet } from "svelte";
  import type { ToolbarAction } from "$lib/stores/gridSettings";

  export interface ResultAction {
    id: ToolbarAction;
    icon: Component<any>;
    label: string;
    shortcut?: string;
    disabled?: boolean;
    disabledReason?: string | null;
    tone?: "default" | "submit" | "active" | "danger";
    badge?: number;
    // Se ve en la barra aunque no este fijada: algo encendido que hay que ver.
    forced?: boolean;
    // Abre un menu, junto al boton que recibe `run`.
    popup?: boolean;
    // Junto al icono, si la barra tiene ancho.
    text?: string;
    // Ocupa el lugar del boton en la barra: el campo de buscar.
    field?: Snippet;
    run: (button: HTMLElement) => void;
  }
</script>

<script lang="ts">
  import { tick } from "svelte";
  import { Ellipsis, Pin, Search } from "@lucide/svelte";
  import { t } from "$lib/i18n";
  import { tooltip } from "$lib/tooltip";
  import { gridSettings, toggleToolbarAction } from "$lib/stores/gridSettings";
  import ToolbarButton from "$lib/components/results/ToolbarButton.svelte";

  // Las acciones de la barra del resultado. Se ven las fijadas, en el orden en
  // que se fijaron dentro de su grupo, y detras las que tienen algo encendido;
  // "···" las lista todas y deja fijar o quitar cada una. A la izquierda, encontrar;
  // a la derecha, lo que se hace con las filas, lo que sale y la consulta.
  const FIND: ToolbarAction[] = ["search", "filter"];
  const GROUPS: ToolbarAction[][] = [["add", "delete", "undo", "redo", "preview", "apply"], ["copy", "export"], ["reload", "pin"]];
  let { actions }: { actions: ResultAction[] } = $props();

  let open = $state(false);
  let position = $state({ left: 0, top: 0 });
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLElement>();

  const pinned = $derived(new Set($gridSettings.toolbar));
  const visible = $derived([
    ...$gridSettings.toolbar.flatMap((id) => actions.find((action) => action.id === id) ?? []),
    ...actions.filter((action) => action.forced && !pinned.has(action.id)),
  ]);
  const inGroup = (ids: ToolbarAction[]) => visible.filter((action) => ids.includes(action.id));
  const groups = $derived(GROUPS.map(inGroup).filter((group) => group.length > 0));

  async function show() {
    const rect = trigger!.getBoundingClientRect();
    position = { left: Math.max(8, Math.min(rect.right - 280, window.innerWidth - 288)), top: rect.bottom + 4 };
    open = true;
    await tick();
    // Sin lugar abajo, se abre hacia arriba.
    const height = menu!.offsetHeight;
    if (position.top + height > window.innerHeight - 8) position.top = Math.max(8, rect.top - 4 - height);
    menu?.querySelector<HTMLElement>(".run:not(:disabled)")?.focus();
  }

  function close(refocus: boolean) {
    open = false;
    if (refocus) trigger?.focus();
  }

  // Arriba y abajo recorren la columna; izquierda y derecha, accion y alfiler.
  function onKeydown(event: KeyboardEvent) {
    const item = event.target as HTMLElement;
    const column = item.classList.contains("keep") ? ".keep" : ".run";
    const items = [...menu!.querySelectorAll<HTMLElement>(`${column}:not(:disabled)`)];
    const at = items.indexOf(item);
    let next: HTMLElement | null | undefined;
    if (event.key === "ArrowDown") next = items[(at + 1) % items.length];
    else if (event.key === "ArrowUp") next = items[(at - 1 + items.length) % items.length];
    else if (event.key === "Home") next = items[0];
    else if (event.key === "End") next = items.at(-1);
    else if (event.key === "ArrowRight") next = item.parentElement?.querySelector(".keep");
    else if (event.key === "ArrowLeft") next = item.parentElement?.querySelector(".run");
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

{#snippet item(action: ResultAction)}
  {#if action.field}
    {@render action.field()}
  {:else if action.id === "search"}
    <button type="button" class="search" aria-label={action.label} use:tooltip={{ label: action.label, shortcut: action.shortcut }} onclick={(event) => action.run(event.currentTarget)}>
      <Search size={14} aria-hidden="true" />
      <span class="name">{action.label}</span>
      <kbd>{action.shortcut}</kbd>
    </button>
  {:else}
  <ToolbarButton
    icon={action.icon}
    label={action.label}
    shortcut={action.shortcut}
    disabled={action.disabled}
    disabledReason={action.disabledReason}
    tone={action.tone}
    badge={action.badge}
    popup={action.popup}
    text={action.text}
    onclick={action.run}
  />
  {/if}
{/snippet}

<div class="group find">
  {#each inGroup(FIND) as action (action.id)}{@render item(action)}{/each}
</div>
{#each groups as group (group[0].id)}
  <div class="group">
    {#each group as action (action.id)}{@render item(action)}{/each}
  </div>
{/each}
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
    {#each actions as action (action.id)}
      {@const Icon = action.icon}
      <div class="row" role="none">
        <button
          type="button"
          role="menuitem"
          class="ui-menu-item run"
          disabled={action.disabled}
          onclick={() => {
            close(true);
            action.run(trigger!);
          }}
        >
          <Icon size={14} aria-hidden="true" />
          <span class="name">{action.label}</span>
          {#if action.shortcut}<kbd>{action.shortcut}</kbd>{/if}
        </button>
        <button
          type="button"
          role="menuitemcheckbox"
          class="keep"
          aria-checked={pinned.has(action.id)}
          aria-label={$t("results.actions.pin", { action: action.label })}
          onclick={() => toggleToolbarAction(action.id)}
        >
          <Pin size={13} aria-hidden="true" />
        </button>
      </div>
    {/each}
  </div>
{/if}

<style>
  .group {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 2px;
  }

  /* Los grupos se separan con aire y una marca corta, la de la cabecera. */
  .group:not(.find)::after {
    width: 1px;
    height: 0.875rem;
    margin: 0 var(--space-1);
    background: color-mix(in srgb, var(--text-primary) 16%, transparent);
    content: "";
  }

  .find {
    min-width: 0;
    flex: 1;
    gap: var(--space-1);
  }

  /* Un campo como el del explorador; al usarlo se abre FindBar en su lugar. */
  .search {
    display: flex;
    width: 15rem;
    height: 1.625rem;
    min-width: 0;
    align-items: center;
    gap: 6px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--text-primary) 5%, transparent);
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.75rem;
    cursor: text;
  }

  .search :global(svg) {
    flex-shrink: 0;
  }

  .search:hover {
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
  }

  /* Angosta: sin rotulos; mas angosta, buscar queda en su icono. */
  @container (max-width: 40rem) {
    .group {
      --button-text: none;
    }

    .group :global(.chevron),
    .search kbd {
      display: none;
    }

    /* Buscando, la fila es del campo. */
    .find:has(:global([role="search"])) ~ .group,
    .find:has(:global([role="search"])) > :global(:not([role="search"])) {
      display: none;
    }
  }

  @container (max-width: 30rem) {
    .search {
      width: 1.75rem;
      justify-content: center;
      padding: 0;
      background: transparent;
      cursor: pointer;
    }

    .search .name {
      display: none;
    }

    .group:not(.find)::after {
      display: none;
    }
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
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .more:hover,
  .more.open {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .more:focus-visible,
  .keep:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .actions-menu {
    position: fixed;
    z-index: 1000;
    width: 17.5rem;
    max-height: calc(100vh - 1rem);
    overflow-y: auto;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }

  .row .run {
    min-width: 0;
    flex: 1;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  kbd {
    margin-left: auto;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.7rem;
  }

  .keep {
    display: inline-flex;
    width: 1.75rem;
    height: 1.75rem;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    opacity: 0.35;
  }

  .keep:hover,
  .keep:focus-visible {
    background: var(--surface-hover);
    opacity: 1;
  }

  .keep[aria-checked="true"] {
    color: var(--accent);
    opacity: 1;
  }
</style>
