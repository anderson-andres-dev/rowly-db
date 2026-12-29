<script lang="ts">
  import { Menu } from "@lucide/svelte";
  import { tick } from "svelte";
  import { get } from "svelte/store";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import { activeZone, focusZone, zoneOf, type Zone } from "$lib/focusZones";
  import { t } from "$lib/i18n";
  import { shortcuts } from "$lib/stores/shortcuts";
  import { appMenus, entryTarget, type MenuEntry } from "$lib/workspace/appMenu";
  import { commandAvailable, registerCommand, runCommand } from "$lib/workspace/commands";

  // La barra de menus de la app, plegada en un icono: los nombres salen al pasar
  // el raton o al abrir uno. Que hay en cada uno: workspace/appMenu.ts.
  // `open` avisa afuera, para que los atajos no actuen con un menu abierto.
  let { open = $bindable(false) }: { open?: boolean } = $props();

  let bar: HTMLElement;
  let index = $state<number | null>(null);
  // Al pasar de un menu a otro ya abierto, el siguiente aparece sin animar.
  let moving = $state(false);
  let place = $state({ x: 0, y: 0 });
  // Donde estaba el foco: ahi vuelve, y ahi actuan Buscar o Deshacer.
  let previous: HTMLElement | null = null;
  let from = $state<Zone | null>(null);

  const buttons = () => [...bar.querySelectorAll<HTMLButtonElement>("[role=menubar] > button")];

  // Al salir se pliega con una pausa: un desvio del raton no los esconde.
  const LEAVE_MS = 300;
  let hovering = $state(false);
  let leaving: ReturnType<typeof setTimeout> | undefined;
  const unfolded = $derived(hovering || index !== null);

  function hover(inside: boolean) {
    clearTimeout(leaving);
    if (inside) hovering = true;
    else leaving = setTimeout(() => (hovering = false), LEAVE_MS);
  }

  $effect(() => () => clearTimeout(leaving));

  function remember(active: Element | null = document.activeElement) {
    if (index !== null || bar.contains(active)) return;
    previous = active instanceof HTMLElement && active !== document.body ? active : null;
    from = zoneOf(previous) ?? get(activeZone);
  }

  function show(next: number) {
    remember();
    moving = index !== null;
    const bounds = buttons()[next].getBoundingClientRect();
    place = { x: bounds.left, y: bounds.bottom + 4 };
    index = next;
    open = true;
  }

  function close() {
    if (index === null) return;
    index = null;
    open = false;
    previous?.focus({ preventScroll: true });
  }

  async function run(entry: MenuEntry) {
    const { command, zone } = entryTarget(entry, from);
    await tick();
    // El comando del editor pide su foco (la consola que se usaba).
    if (zone && zoneOf(document.activeElement) !== zone) await focusZone(zone);
    runCommand(command, zone);
  }

  const items = $derived.by((): ContextMenuItem[] => {
    if (index === null) return [];
    return appMenus[index].entries.map((entry) => {
      const { command, zone } = entryTarget(entry, from);
      return {
        label: $t(entry.label),
        shortcut: $shortcuts.find((shortcut) => shortcut.id === command)?.keys,
        separatorBefore: entry.separatorBefore,
        disabled: !commandAvailable(command, zone),
        action: () => run(entry),
      };
    });
  });

  function handleKeydown(event: KeyboardEvent) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step && index !== null) {
      event.preventDefault();
      show((index + step + appMenus.length) % appMenus.length);
    } else if (index === null && event.key === "ArrowDown") {
      event.preventDefault();
      show(0);
    } else if (event.key === "F10") {
      event.preventDefault();
      close();
    }
  }

  // Un clic en la zona de arrastre con el menu abierto solo lo cierra: si
  // llegara a Tauri, moveria la ventana en el mismo gesto (ConnectionSwitcher).
  let closing = false;
  function guardDrag(event: MouseEvent) {
    if (!closing || !(event.target instanceof Element) || !event.target.closest("[data-tauri-drag-region]")) return;
    event.stopPropagation();
    event.preventDefault();
  }

  $effect(() => registerCommand("open-menu", "global", () => show(0)));
</script>

<svelte:window onpointerdowncapture={() => (closing = index !== null)} onmousedowncapture={guardDrag} />

<!-- Los clics en la barra no cierran el menu abierto (ContextMenu escucha en
     document): los resuelve cada boton. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="app-menu"
  class:moving
  class:unfolded
  bind:this={bar}
  onpointerenter={() => hover(true)}
  onpointerleave={() => hover(false)}
  onpointerdown={(event) => {
    event.stopPropagation();
    remember();
  }}
  onmousedown={(event) => event.preventDefault()}
  onfocusin={(event) => {
    if (event.relatedTarget instanceof HTMLElement && !bar.contains(event.relatedTarget)) remember(event.relatedTarget);
  }}
  onkeydown={handleKeydown}
>
  <button type="button" class="fold" aria-label={$t("shell.menu.label")} aria-haspopup="menu" aria-expanded={index !== null} onclick={() => (index === null ? show(0) : close())}>
    <Menu size={16} aria-hidden="true" />
  </button>
  <div class="names" role="menubar" tabindex="-1" aria-label={$t("shell.menu.label")}>
    {#each appMenus as menu, position (menu.label)}
      <button
        type="button"
        role="menuitem"
        tabindex="-1"
        aria-haspopup="menu"
        aria-expanded={index === position}
        onclick={() => (index === position ? close() : show(position))}
        onpointerenter={() => index !== null && index !== position && show(position)}
      >
        {$t(menu.label)}
      </button>
    {/each}
  </div>
  {#if index !== null}
    {#key index}
      <ContextMenu x={place.x} y={place.y} label={$t(appMenus[index].label)} {items} onclose={close} />
    {/key}
  {/if}
</div>

<style>
  .app-menu {
    z-index: 1;
    display: flex;
    flex-shrink: 0;
  }

  /* Sobre el hueco de la barra: al salir no mueven nada, y plegados dejan
     arrastrar la ventana por ahi. */
  .names {
    position: absolute;
    top: 0;
    left: 100%;
    display: flex;
    height: 100%;
    padding-left: var(--space-1);
    opacity: 0;
    outline: none;
    visibility: hidden;
    white-space: nowrap;
    transition:
      opacity var(--duration-fast),
      visibility var(--duration-fast);
  }

  .unfolded .names {
    opacity: 1;
    visibility: visible;
  }

  .fold,
  .names > button {
    display: inline-flex;
    height: 1.75rem;
    align-items: center;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
    transition:
      background-color var(--duration-fast),
      color var(--duration-fast);
  }

  /* Del texto y no gris: la barra lleva el color de la conexion debajo. */
  .fold:hover,
  .names > button:hover,
  .names > button[aria-expanded="true"] {
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
    color: var(--text-primary);
  }

  .fold:focus-visible,
  .names > button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .moving :global(.ui-menu) {
    animation: none;
  }
</style>
