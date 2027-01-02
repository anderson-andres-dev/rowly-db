<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Check, Search } from "@lucide/svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import type { ContextMenuHead, ContextMenuItem } from "$lib/contextMenu";
  import { menuFocus } from "$lib/menuKeys";
  import { t } from "$lib/i18n";
  import { closeWithoutDrag } from "$lib/closeWithoutDrag";

  let {
    x,
    y,
    align = "start",
    above = false,
    head = null,
    label,
    search,
    items,
    onclose,
    compact = false,
  }: {
    // Pocas opciones cortas (un intervalo): angosto y de filas bajas.
    compact?: boolean;
    // El borde del menu que cae en x: el derecho si sale de un boton.
    align?: "start" | "end";
    // `y` es su borde de abajo: para lo que esta al pie.
    above?: boolean;
    x: number;
    y: number;
    head?: ContextMenuHead | null;
    // Nombre accesible, si no es un menu contextual.
    label?: string;
    // Un campo arriba que filtra, para una lista larga: lo que dice el campo.
    search?: string;
    items: ContextMenuItem[];
    onclose: () => void;
  } = $props();

  let menu: HTMLDivElement;
  // Quien tenia el foco al abrirlo. Si al cerrar nadie lo pide, vuelve a el: con
  // el menu se iria a ninguna parte.
  const opener = document.activeElement;

  function dismiss() {
    onclose();
    if (menu?.contains(document.activeElement) && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  }

  // Un clic en el boton de este menu solo lo cierra: el menu se va en
  // pointerdown, y el clic lo volveria a abrir.
  function swallowOwnClick(event: PointerEvent) {
    const button = event.target instanceof Element ? event.target.closest('[aria-haspopup="menu"]') : null;
    if (!button || (button !== opener && button.getAttribute("aria-expanded") !== "true")) return;
    const swallow = (click: MouseEvent) => {
      if (!button.contains(click.target as Node)) return;
      click.stopPropagation();
      click.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    // Si se suelta fuera no hay clic: que no se trague el siguiente.
    window.addEventListener("pointerdown", () => window.removeEventListener("click", swallow, true), { capture: true, once: true });
  }
  let query = $state("");
  let left = $state(0);

  // Lo que va aparte (tras un separador) no se filtra.
  const shown = $derived.by(() => {
    const text = query.trim().toLocaleLowerCase();
    return text ? items.filter((item) => item.separatorBefore || item.label.toLocaleLowerCase().includes(text)) : items;
  });
  let top = $state(0);

  async function placeMenu() {
    const requestedX = x;
    const requestedY = y;
    await tick();
    if (!menu) return;
    // Sin la escala con la que entra: medido a medio animar, no alinea a la derecha.
    const bounds = { width: menu.offsetWidth, height: menu.offsetHeight };
    left = Math.max(8, Math.min(align === "end" ? requestedX - bounds.width : requestedX, window.innerWidth - bounds.width - 8));
    top = Math.max(8, Math.min(above ? requestedY - bounds.height : requestedY, window.innerHeight - bounds.height - 8));
    // Bajo su boton y sin lugar: arriba de el, para no taparlo.
    const button = opener?.closest('[aria-haspopup="menu"]')?.getBoundingClientRect();
    let upward = above;
    if (button && !above && top < requestedY && Math.abs(requestedY - button.bottom - 4) <= 1) {
      const over = button.top - 4 - bounds.height;
      if (over >= 8) {
        top = over;
        upward = true;
      }
    }
    // Crece desde donde se pidio.
    menu.style.transformOrigin = `${align === "end" ? "right" : "left"} ${upward ? "bottom" : "top"}`;
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
      return;
    }

    // Tab sale del menu: se cierra y el recorrido sigue desde quien lo abrio.
    if (event.key === "Tab") return dismiss();

    const typing = event.target instanceof HTMLInputElement;
    if (event.isComposing) return;
    if (typing && event.key === "Enter") {
      event.preventDefault();
      const first = shown.find((item) => !item.disabled);
      if (first) void run(first);
      return;
    }
    if (!(typing ? ["ArrowDown", "ArrowUp"] : ["ArrowDown", "ArrowUp", "Home", "End"]).includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    if (buttons.length === 0) return;
    const step = event.key === "ArrowDown" ? 1 : -1;
    // Desde el campo, abajo es la primera y arriba la ultima.
    let current = typing ? (step > 0 ? -1 : 0) : buttons.indexOf(document.activeElement as HTMLButtonElement);
    // Sin ninguna marcada, abajo es la primera y arriba la ultima.
    if (current < 0 && step < 0) current = 0;
    if (event.key === "Home") buttons[0].focus();
    else if (event.key === "End") buttons[buttons.length - 1].focus();
    else buttons[(current + step + buttons.length) % buttons.length].focus();
  }

  async function run(item: ContextMenuItem) {
    if (item.disabled) return;
    dismiss();
    await item.action();
  }

  // Con alguna marca, todas dejan su lugar: los textos quedan alineados.
  const marks = $derived(items.some((item) => item.checked !== undefined));

  $effect(() => {
    x;
    y;
    void placeMenu();
  });

  onMount(() => {
    let release: (() => void) | undefined;
    // Un dialogo es la referencia de lo que lleva dentro y lo recorta: el menu
    // va en la capa de arriba, donde cuenta la ventana.
    if (menu.closest("dialog") && menu.showPopover) {
      menu.setAttribute("popover", "manual");
      menu.showPopover();
    }
    const close = () => onclose();
    const outside = (event: PointerEvent) => {
      closeWithoutDrag(event);
      swallowOwnClick(event);
      onclose();
    };
    // La rueda, y no cualquier desplazamiento: la salida de una terminal o una
    // pestaña que se acomoda tambien lo son, y cerraban el menu recien abierto.
    const wheel = (event: WheelEvent) => {
      if (!menu.contains(event.target as Node)) onclose();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("contextmenu", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("wheel", wheel, { capture: true, passive: true });
    window.addEventListener("khipu:context-menu", close);
    void placeMenu().then(() => {
      if (!menu) return;
      // Con campo de busqueda, el foco es suyo: se abrio para escribir.
      const field = search ? menu.querySelector<HTMLElement>("input") : null;
      if (field) field.focus();
      else release = menuFocus(menu, menu.querySelector<HTMLElement>("button:not(:disabled)"));
    });

    return () => {
      release?.();
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("contextmenu", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("wheel", wheel, true);
      window.removeEventListener("khipu:context-menu", close);
    };
  });
</script>

<div
  class="ui-menu context-menu"
  class:compact
  role="menu"
  tabindex="-1"
  aria-label={label ?? $t("shell.contextMenu")}
  bind:this={menu}
  style:left={`${left}px`}
  style:top={`${top}px`}
  onpointerdown={(event) => event.stopPropagation()}
  oncontextmenu={(event) => event.preventDefault()}
  onkeydown={handleKeydown}
>
  {#if head}
    {@const Icon = head.icon}
    <div class="ui-menu-head">
      {#if Icon}<Icon size={14} aria-hidden="true" />{/if}
      <strong>{head.title}</strong>
      {#if head.detail}<span class:code={head.code}>{head.detail}</span>{/if}
    </div>
  {/if}
  {#if search}
    <div class="ui-field search">
      <Search size={14} aria-hidden="true" />
      <input type="text" bind:value={query} placeholder={search} aria-label={search} autocomplete="off" spellcheck="false" />
    </div>
  {/if}
  <div class="items" class:scrolls={search !== undefined} class:engines={items.some((item) => item.engine)}>
  {#each shown as item}
    {@const Icon = item.icon}
    {#if item.separatorBefore}<div class="ui-menu-separator" role="separator"></div>{/if}
    {#if item.section}<div class="menu-section" role="presentation">{item.section}</div>{/if}
    <button
      type="button"
      class="ui-menu-item"
      class:danger={item.danger}
      role={item.checked === undefined ? "menuitem" : item.toggle ? "menuitemcheckbox" : "menuitemradio"}
      aria-checked={item.checked}
      disabled={item.disabled}
      onclick={() => run(item)}
    >
      {#if item.engine}<DriverLogo driver={item.engine.driver} color={item.engine.color} size={13} tile />{:else if Icon}<Icon size={14} aria-hidden="true" />{/if}
      <span class="ui-menu-label">{item.label}</span>
      {#if item.environment}<span class="environment" class:production={item.environment === "production"}>{$t(`connections.environment.${item.environment}`)}</span>{/if}
      {#if item.detail}<span class="ui-menu-hint">{item.detail}</span>{/if}
      {#if item.shortcut}<kbd class="ui-menu-hint">{item.shortcut}</kbd>{/if}
      {#if marks}<span class="ui-menu-check">{#if item.checked}<Check size={14} aria-hidden="true" />{/if}</span>{/if}
    </button>
  {/each}
  </div>
</div>

<style>
  .context-menu {
    position: fixed;
    z-index: 1000;
    min-width: 12rem;
  }

  .context-menu:global([popover]) {
    right: auto;
    bottom: auto;
    margin: 0;
    color: var(--text-primary);
  }

  .menu-section {
    padding: var(--space-2) var(--space-2) var(--space-1);
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .context-menu.compact {
    min-width: 0;
    --menu-padding: 3px;
    font-size: 0.75rem;
  }

  .compact .ui-menu-item {
    min-height: 1.375rem;
    gap: var(--space-3);
  }

  .compact .ui-menu-check {
    width: 12px;
  }

  .compact .ui-menu-check :global(svg) {
    width: 12px;
    height: 12px;
  }

  .environment {
    flex-shrink: 0;
    color: var(--text-secondary);
    font-size: 0.6875rem;
  }

  .environment.production {
    color: var(--danger);
  }

  /* Sobre la fila resaltada, el rojo solo no llega a 4,5:1. */
  .ui-menu-item:is(:hover, :focus-visible) .environment.production {
    color: color-mix(in srgb, var(--danger) 60%, var(--text-primary));
  }

  .ui-menu-item.danger {
    color: var(--danger);
  }

  /* Sobre la fila resaltada, el rojo solo no llega a 4,5:1. */
  .ui-menu-item.danger:is(:hover, :focus-visible) {
    color: color-mix(in srgb, var(--danger) 60%, var(--text-primary));
  }

  .search {
    flex-shrink: 0;
    margin-bottom: var(--space-1);
  }

  .items {
    display: contents;
  }

  /* Los iconos ocupan lo que la ficha de un motor: los textos quedan alineados. */
  .engines .ui-menu-item > :global(svg:first-child) {
    width: 18px;
  }

  .items.scrolls {
    display: flex;
    max-height: 20rem;
    flex-direction: column;
    overflow-y: auto;
  }

  .ui-menu-head {
    max-width: 20rem;
  }

  .ui-menu-head span {
    min-width: 3rem;
    margin-left: auto;
    overflow: hidden;
    padding-left: var(--space-3);
    font-size: 0.75rem;
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ui-menu-head .code {
    font-family: var(--font-mono);
  }
</style>
