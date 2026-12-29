<script lang="ts">
  import type { ConnectionDriver } from "$lib/connections";
  import { ChevronsRight } from "@lucide/svelte";
  import { tick } from "svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import { t } from "$lib/i18n";
  import { tooltip } from "$lib/tooltip";

  // Cuando las pestañas de una fila no caben, la lista de todas. Va detras de
  // su franja desplazable (.result-tabs-scroll) y elige pulsando la pestaña.
  let host = $state<HTMLElement>();
  let button = $state<HTMLButtonElement>();
  let overflows = $state(false);
  let menu = $state<{ x: number; y: number; items: ContextMenuItem[] } | null>(null);

  const strip = () => host?.parentElement?.querySelector<HTMLElement>(".result-tabs-scroll");

  $effect(() => {
    const scroller = strip();
    if (!scroller) return;
    // El propio boton ocupa sitio: sin contarlo apareceria y desapareceria.
    const measure = () => (overflows = scroller.scrollWidth > scroller.clientWidth + (overflows ? (button?.offsetWidth ?? 0) : 0) + 1);
    const sizes = new ResizeObserver(measure);
    sizes.observe(scroller);
    const tabs = new MutationObserver(measure);
    tabs.observe(scroller, { childList: true, subtree: true, characterData: true });
    return () => {
      sizes.disconnect();
      tabs.disconnect();
    };
  });

  // El mismo logo que lleva la pestaña.
  function engineOf(tab: HTMLElement) {
    const logo = tab.querySelector<HTMLElement>(".driver-logo")?.dataset;
    return logo?.driver ? { driver: logo.driver as ConnectionDriver, color: logo.color } : undefined;
  }

  async function toggle() {
    const box = button!.getBoundingClientRect();
    const tabs = [...(strip()?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    // El pointerdown del menu abierto ya lo cerro.
    await tick();
    menu = {
      x: box.left,
      y: box.bottom + 4,
      items: tabs.map((tab) => ({
        engine: engineOf(tab),
        label: tab.querySelector(":scope > span:last-of-type")?.textContent?.trim() ?? "",
        checked: tab.getAttribute("aria-selected") === "true",
        action: () => tab.click(),
      })),
    };
  }
</script>

<span class="host" bind:this={host}>
  {#if overflows}
    <button type="button" aria-haspopup="menu" aria-expanded={menu !== null} aria-label={$t("workspace.tabs.all")} use:tooltip={$t("workspace.tabs.all")} bind:this={button} onclick={toggle}>
      <ChevronsRight size={14} aria-hidden="true" />
    </button>
  {/if}
</span>
{#if menu}
  <ContextMenu
    x={menu.x}
    y={menu.y}
    items={menu.items}
    onclose={() => {
      menu = null;
      button?.focus();
    }}
  />
{/if}

<style>
  .host {
    display: contents;
  }

  button {
    display: grid;
    width: 1.75rem;
    height: 1.75rem;
    flex-shrink: 0;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  button:hover,
  button[aria-expanded="true"] {
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
    color: var(--text-primary);
  }

  button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
</style>
