<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Check } from "@lucide/svelte";
  import type { ContextMenuHead, ContextMenuItem } from "$lib/contextMenu";
  import { t } from "$lib/i18n";

  let {
    x,
    y,
    align = "start",
    head = null,
    items,
    onclose,
  }: {
    // El borde del menu que cae en x: el derecho si sale de un boton.
    align?: "start" | "end";
    x: number;
    y: number;
    head?: ContextMenuHead | null;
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
    document.addEventListener("pointerdown", close);
    document.addEventListener("contextmenu", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("khipu:context-menu", close);
    void placeMenu().then(() => menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus());

    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("contextmenu", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("khipu:context-menu", close);
    };
  });
</script>

<div
  class="context-menu"
  role="menu"
  tabindex="-1"
  aria-label={$t("shell.contextMenu")}
  bind:this={menu}
  style:left={`${left}px`}
  style:top={`${top}px`}
  onpointerdown={(event) => event.stopPropagation()}
  oncontextmenu={(event) => event.preventDefault()}
  onkeydown={handleKeydown}
>
  {#if head}
    {@const Icon = head.icon}
    <div class="head">
      {#if Icon}<Icon size={13} aria-hidden="true" />{/if}
      <strong>{head.title}</strong>
      {#if head.detail}<span class:code={head.code}>{head.detail}</span>{/if}
    </div>
  {/if}
  {#each items as item}
    {@const Icon = item.icon}
    {#if item.separatorBefore}<div class="separator" role="separator"></div>{/if}
    <button
      type="button"
      role={item.checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={item.checked}
      disabled={item.disabled}
      onclick={() => run(item)}
    >
      {#if Icon}<Icon size={14} class="item-icon" aria-hidden="true" />{/if}
      <span class="label">{item.label}</span>
      {#if item.shortcut}<kbd>{item.shortcut}</kbd>{/if}
      {#if marks}<span class="mark">{#if item.checked}<Check size={13} aria-hidden="true" />{/if}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .context-menu {
    position: fixed;
    z-index: 1000;
    min-width: 12rem;
    padding: var(--space-1);
    box-sizing: border-box;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface-elevated);
    box-shadow: var(--shadow-elevated);
    color: var(--text-primary);
    font-family: var(--font-family);
    font-size: 0.8125rem;
  }

  button {
    display: flex;
    width: 100%;
    min-height: 1.875rem;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  button:hover,
  button:focus-visible {
    outline: none;
    background: color-mix(in srgb, var(--accent) 22%, var(--surface-elevated));
  }

  button:disabled {
    color: var(--control-disabled);
    cursor: default;
  }

  button:disabled:hover {
    background: transparent;
  }

  button :global(.item-icon) {
    flex-shrink: 0;
    color: var(--text-secondary);
  }

  button:disabled :global(.item-icon) {
    color: inherit;
  }

  .label {
    flex: 1;
    white-space: nowrap;
  }

  .mark {
    display: inline-flex;
    width: 1rem;
    flex-shrink: 0;
    justify-content: flex-end;
    color: var(--accent);
  }

  .head {
    display: flex;
    max-width: 20rem;
    align-items: center;
    gap: var(--space-2);
    margin-bottom: var(--space-1);
    padding: var(--space-1) var(--space-2) var(--space-2);
    border-bottom: 1px solid var(--border);
    color: var(--text-secondary);
  }

  .head > :global(svg) {
    flex-shrink: 0;
  }

  .head strong {
    overflow: hidden;
    color: var(--text-primary);
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .head span {
    min-width: 3rem;
    margin-left: auto;
    overflow: hidden;
    padding-left: var(--space-3);
    font-size: 0.75rem;
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .head .code {
    font-family: var(--font-mono);
  }

  kbd {
    padding-left: var(--space-4);
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.75rem;
  }

  .separator {
    height: 1px;
    margin: var(--space-1) calc(var(--space-1) * -1);
    background: var(--border);
  }
</style>
