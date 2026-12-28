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
    // Ocupa el lugar del boton en la barra: el campo de buscar.
    field?: Snippet;
    run: (button: HTMLElement) => void;
  }
</script>

<script lang="ts">
  import { tick } from "svelte";
  import { Ellipsis, Pin } from "@lucide/svelte";
  import { t } from "$lib/i18n";
  import { tooltip } from "$lib/tooltip";
  import { gridSettings, toggleToolbarAction } from "$lib/stores/gridSettings";
  import ToolbarButton from "$lib/components/results/ToolbarButton.svelte";

  // Las acciones de la barra del resultado: se ven las fijadas, en el orden en
  // que se fijaron, y detras las que tienen algo encendido; "···" las lista
  // todas y deja fijar o quitar cada una.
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

  async function show() {
    const rect = trigger!.getBoundingClientRect();
    position = { left: Math.min(rect.left, window.innerWidth - 288), top: rect.bottom + 4 };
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

{#each visible as action (action.id)}
  {#if action.field}
    {@render action.field()}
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
    onclick={action.run}
  />
  {/if}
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
