<script lang="ts">
  import { tick } from "svelte";

  // El tipo se escribe libre (varchar(20), enum(...)); la lista solo ayuda.
  // Con la lista abierta las flechas la recorren; cerrada, no las toma.
  let { value, types, label, column, locked = false, onchange, onkeydown }: {
    value: string;
    types: readonly string[];
    label: string;
    column: number;
    locked?: boolean;
    onchange: (value: string) => void;
    onkeydown: (event: KeyboardEvent) => void;
  } = $props();

  let input = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();
  let at = $state<{ x: number; y: number; width: number; up: boolean } | null>(null);
  // -1: Enter no elige nada de la lista, se queda lo escrito.
  let active = $state(-1);
  let typed = $state(false);

  const shown = $derived.by(() => {
    const needle = typed ? value.trim().toLowerCase().replace(/\(.*/, "") : "";
    return types.filter((type) => type.toLowerCase().includes(needle));
  });

  const topLayer = (node: HTMLElement) => node.showPopover();

  async function open() {
    if (locked) return;
    const box = input?.getBoundingClientRect();
    if (!box) return;
    const up = window.innerHeight - box.bottom < 250 && box.top > window.innerHeight - box.bottom;
    at = { x: box.left, y: up ? window.innerHeight - box.top : box.bottom, width: Math.max(box.width, 200), up };
    active = shown.indexOf(value);
    await tick();
    list?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }

  // Elegir deja el cursor entre los parentesis de un tipo con longitud.
  async function choose(type: string) {
    onchange(type);
    at = null;
    await tick();
    input?.focus();
    const paren = type.indexOf("(");
    if (paren >= 0) input?.setSelectionRange(paren + 1, type.length - 1);
  }

  function keydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") return;
    if (at && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      event.stopPropagation();
      const last = shown.length - 1;
      active = event.key === "ArrowDown" ? (active >= last ? 0 : active + 1) : active <= 0 ? last : active - 1;
      void tick().then(() => list?.querySelector(".active")?.scrollIntoView({ block: "nearest" }));
    } else if (at && event.key === "Enter" && shown[active]) {
      event.preventDefault();
      event.stopPropagation();
      void choose(shown[active]);
    } else if (at && event.key === "Enter") {
      at = null;
      onkeydown(event);
    } else if (at && (event.key === "Escape" || event.key === "Tab")) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
      at = null;
    } else if (event.key === "ArrowDown" && event.altKey === false && event.ctrlKey) {
      event.preventDefault();
      void open();
    } else {
      onkeydown(event);
    }
  }
</script>

<input
  bind:this={input}
  class="cell"
  data-column={column}
  data-field="type"
  role="combobox"
  aria-label={label}
  aria-expanded={!!at}
  aria-controls="type-list"
  autocomplete="off"
  spellcheck="false"
  readonly={locked}
  {value}
  oninput={(event) => {
    onchange(event.currentTarget.value);
    typed = true;
    if (!at) void open().then(() => (active = -1));
    active = -1;
  }}
  onclick={() => {
    typed = false;
    void open();
  }}
  onblur={() => (at = null)}
  onkeydown={keydown}
/>
{#if at && shown.length}
  <div
    bind:this={list}
    id="type-list"
    class="ui-menu types"
    popover="manual"
    use:topLayer
    role="listbox"
    aria-label={label}
    style:left={`${at.x}px`}
    style:top={at.up ? "auto" : `${at.y}px`}
    style:bottom={at.up ? `${at.y}px` : "auto"}
    style:min-width={`${at.width}px`}
  >
    {#each shown as type, index (type)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div
        class="ui-menu-item"
        class:active={index === active}
        role="option"
        tabindex="-1"
        aria-selected={index === active}
        onpointerdown={(event) => event.preventDefault()}
        onclick={() => void choose(type)}
      >{type}</div>
    {/each}
  </div>
{/if}

<style>
  .types {
    position: fixed;
    inset: auto;
    margin: 0;
    max-height: 15rem;
    overflow: auto;
    font-family: var(--font-mono);
    font-size: 0.75rem;
  }
</style>
