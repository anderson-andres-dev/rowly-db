<script lang="ts">
  import { tooltip } from "$lib/tooltip";
  import { Menu } from "@lucide/svelte";
  import { tick } from "svelte";
  import { get } from "svelte/store";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import { currentZone, focusZone, zoneOf, type Zone } from "$lib/focusZones";
  import { closeWithoutDrag } from "$lib/closeWithoutDrag";
  import { t } from "$lib/i18n";
  import { agentPanelOpen } from "$lib/stores/agentPanel";
  import { shortcuts } from "$lib/stores/shortcuts";
  import { sidebarCollapsed } from "$lib/stores/sidebarLayout";
  import { appMenus, entryTarget, type MenuEntry } from "$lib/workspace/appMenu";
  import { commandAvailable, commandToggle, registerCommand, runCommand } from "$lib/workspace/commands";

  // La barra de menus de la app, plegada en un icono. Solo un clic (o F10) la
  // despliega y abre un menu; el raton apenas cambia de uno ya abierto. Se pliega
  // entera: Esc, clic fuera o al elegir. Que hay en cada menu: workspace/appMenu.ts.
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

  // Los nombres a la vista, con o sin un menu abierto.
  let unfolded = $state(false);

  function remember(active: Element | null = document.activeElement) {
    if (index !== null || bar.contains(active)) return;
    previous = active instanceof HTMLElement && active !== document.body ? active : null;
    from = zoneOf(previous) ?? currentZone();
  }

  function show(next: number) {
    remember();
    moving = index !== null;
    const bounds = buttons()[next].getBoundingClientRect();
    place = { x: bounds.left, y: bounds.bottom + 4 };
    index = next;
    unfolded = true;
    open = true;
  }

  // Cierra el desplegable y deja la barra.
  function closeMenu() {
    if (index === null) return;
    const inside = bar.contains(document.activeElement);
    index = null;
    open = false;
    if (inside) previous?.focus({ preventScroll: true });
  }

  function close() {
    closeMenu();
    unfolded = false;
  }

  function toggleBar(event: MouseEvent) {
    if (unfolded) close();
    // Con el teclado no hay a donde apuntar: va directo al primer menu.
    else if (event.detail === 0) show(0);
    else {
      remember();
      unfolded = true;
    }
  }

  // Desplegada y sin menu abierto, la cierra lo mismo que a un menu.
  $effect(() => {
    if (!unfolded || index !== null) return;
    const outside = (event: PointerEvent) => {
      if (bar.contains(event.target as Node)) return;
      closeWithoutDrag(event);
      close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", close);
    };
  });

  // Lo que se muestra u oculta lleva marca; marcado, elegirlo lo oculta (su
  // tecla, en cambio, primero le lleva el foco).
  function view(command: string) {
    if (command === "toggle-sidebar") return { shown: !$sidebarCollapsed, hide: () => sidebarCollapsed.set(true) };
    if (command === "open-agent") return { shown: $agentPanelOpen, hide: () => agentPanelOpen.set(false) };
    const toggle = commandToggle(command);
    return toggle && { shown: toggle.shown(), hide: toggle.hide };
  }

  async function run(entry: MenuEntry) {
    const { command, zone } = entryTarget(entry, from);
    const current = view(command);
    if (current?.shown) return current.hide();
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
        checked: view(command)?.shown,
        toggle: true,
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
      show(Math.max(0, buttons().indexOf(document.activeElement as HTMLButtonElement)));
    } else if (event.key === "F10") {
      event.preventDefault();
      close();
    }
  }

  $effect(() => registerCommand("open-menu", "global", () => show(0)));
</script>

<!-- Los clics en la barra no cierran el menu abierto (ContextMenu escucha en
     document): los resuelve cada boton. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="app-menu"
  class:moving
  class:unfolded
  bind:this={bar}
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
  <button type="button" class="fold" use:tooltip={{ label: $t("shell.menu.label"), shortcut: $shortcuts.find((shortcut) => shortcut.id === "open-menu")?.keys }} aria-label={$t("shell.menu.label")} aria-haspopup="menu" aria-expanded={unfolded} onclick={toggleBar}>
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
        onclick={() => (index === position ? closeMenu() : show(position))}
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
    display: flex;
    flex-shrink: 0;
  }

  /* Sobre el hueco de la barra: al salir no mueven nada, y plegados dejan
     arrastrar la ventana por ahi. El nivel va aqui y no en .app-menu: ahi
     encerraria al desplegable por debajo de un informe. */
  .names {
    position: absolute;
    z-index: 1;
    top: 0;
    left: 100%;
    display: flex;
    height: 100%;
    padding-left: var(--space-1);
    opacity: 0;
    outline: none;
    translate: -6px 0;
    visibility: hidden;
    white-space: nowrap;
    transition:
      opacity var(--duration-fast) var(--ease-out),
      translate var(--duration-fast) var(--ease-out),
      visibility var(--duration-fast);
  }

  .unfolded .names {
    opacity: 1;
    translate: 0;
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
