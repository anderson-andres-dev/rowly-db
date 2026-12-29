<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Check } from "@lucide/svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import type { ContextMenuHead, ContextMenuItem } from "$lib/contextMenu";
  import { t } from "$lib/i18n";

  let {
    x,
    y,
    align = "start",
    head = null,
    label,
    items,
    onclose,
  }: {
    // El borde del menu que cae en x: el derecho si sale de un boton.
    align?: "start" | "end";
    x: number;
    y: number;
    head?: ContextMenuHead | null;
    // Nombre accesible, si no es un menu contextual.
    label?: string;
    items: ContextMenuItem[];
    onclose: () => void;
  } = $props();

  let menu: HTMLDivElement;
  let left = $state(0);
  let top = $state(0);

  async function placeMenu() {
    const requestedX = x;
    const requestedY = y;
    await tick();
    if (!menu) return;
    const bounds = menu.getBoundingClientRect();
    left = Math.max(8, Math.min(align === "end" ? requestedX - bounds.width : requestedX, window.innerWidth - bounds.width - 8));
    top = Math.max(8, Math.min(requestedY, window.innerHeight - bounds.height - 8));
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
      return;
    }

    // Tab sale del menu: se cierra y el recorrido sigue desde quien lo abrio.
    if (event.key === "Tab") return onclose();

    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Home") buttons[0].focus();
    else if (event.key === "End") buttons[buttons.length - 1].focus();
    else buttons[(current + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length].focus();
  }

  async function run(item: ContextMenuItem) {
    if (item.disabled) return;
    onclose();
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
    const close = () => onclose();
    // La rueda, y no cualquier desplazamiento: la salida de una terminal o una
    // pestaña que se acomoda tambien lo son, y cerraban el menu recien abierto.
    const wheel = (event: WheelEvent) => {
      if (!menu.contains(event.target as Node)) onclose();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("contextmenu", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("wheel", wheel, { capture: true, passive: true });
    window.addEventListener("khipu:context-menu", close);
    void placeMenu().then(() => menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus());

    return () => {
      document.removeEventListener("pointerdown", close);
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
  {#each items as item}
    {@const Icon = item.icon}
    {#if item.separatorBefore}<div class="ui-menu-separator" role="separator"></div>{/if}
    <button
      type="button"
      class="ui-menu-item"
      role={item.checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={item.checked}
      disabled={item.disabled}
      onclick={() => run(item)}
    >
      {#if item.engine}<DriverLogo driver={item.engine.driver} color={item.engine.color} size={13} tile />{:else if Icon}<Icon size={14} aria-hidden="true" />{/if}
      <span class="ui-menu-label">{item.label}</span>
      {#if item.environment}<EnvironmentBadge environment={item.environment} />{/if}
      {#if item.shortcut}<kbd class="ui-menu-hint">{item.shortcut}</kbd>{/if}
      {#if marks}<span class="ui-menu-check">{#if item.checked}<Check size={14} aria-hidden="true" />{/if}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .context-menu {
    position: fixed;
    z-index: 1000;
    min-width: 12rem;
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
