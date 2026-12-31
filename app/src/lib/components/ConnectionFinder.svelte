<script lang="ts">
  import { Layers, Plus, Search } from "@lucide/svelte";
  import { onMount, tick, untrack } from "svelte";
  import { get } from "svelte/store";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import SpaceLogos from "$lib/components/SpaceLogos.svelte";
  import { itemDetail } from "$lib/connections/startText";
  import { t } from "$lib/i18n";
  import { closeWithoutDrag } from "$lib/closeWithoutDrag";
  import { scrollFade } from "$lib/scrollFade";
  import { switcher, type MenuPlace } from "$lib/stores/connectionFlow";
  import { matchesItem, type StartItem } from "$lib/stores/spaces";
  import { tooltip } from "$lib/tooltip";

  // El selector de conexiones y espacios, colgado de donde se abrio: cambiar a
  // otro, o añadir una conexion al abierto. No es un modal: se cierra en el acto.
  // El foco se queda en el campo; las flechas mueven la marca.
  let { mode, place, items, query: initialQuery = "", onswitch, onadd, onnew, onsavespace, onclose }: {
    mode: "switch" | "add";
    place: MenuPlace;
    // Lo que se ofrece: sin lo que ya esta abierto.
    items: { switchable: StartItem[]; addable: string[] };
    // Con lo que se habia escrito, al volver del formulario.
    query?: string;
    onswitch: (item: StartItem) => void;
    onadd: (item: StartItem) => void;
    onnew: (query: string) => void;
    // null: lo abierto ya tiene nombre, o es una sola conexion.
    onsavespace: (() => void) | null;
    onclose: () => void;
  } = $props();

  let popover = $state<HTMLElement>();
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();
  let query = $state(untrack(() => initialQuery));
  // Al abrir no hay ninguna; al buscar, la primera que coincide.
  const first = () => (query.trim() ? 0 : -1);
  let marked = $state(untrack(first));

  const title = $derived($t(mode === "switch" ? "connections.finder.switch" : "explorer.connection.addExisting"));
  const found = $derived(items.switchable.filter((item) => matchesItem(item, query) && (mode === "switch" || (item.profile && items.addable.includes(item.id)))));
  const spaces = $derived(found.filter((item) => !item.profile));
  const rows = $derived([...spaces, ...found.filter((item) => item.profile)]);
  const at = $derived(Math.min(marked, rows.length - 1));

  // Quien tenia el foco lo recupera, salvo que se haya ido a otra parte.
  const opener = document.activeElement;
  function giveBack() {
    if (popover?.contains(document.activeElement) && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  }

  function dismiss() {
    giveBack();
    onclose();
  }

  // El boton que lo abre tambien lo cierra: un clic en el es suyo.
  const isOutside = (target: Node) => !popover?.contains(target) && !get(switcher)?.contains(target);

  onMount(() => {
    input?.focus();
    input?.select();
    const outside = (event: PointerEvent) => {
      if (!isOutside(event.target as Node)) return;
      closeWithoutDrag(event);
      dismiss();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("khipu:context-menu", dismiss);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("khipu:context-menu", dismiss);
    };
  });

  // Quien recibe lo elegido lo cierra: antes necesita lo que se habia pedido.
  // Devolver el foco no es irse: sin la marca, se cerraria antes de entregarlo.
  let finishing = false;
  function finish(action: () => void) {
    finishing = true;
    giveBack();
    action();
  }

  const pick = (item: StartItem) => finish(() => (mode === "switch" ? onswitch(item) : onadd(item)));
  const canAdd = (item: StartItem) => mode === "switch" && item.profile !== null && items.addable.includes(item.id);

  async function onKeydown(event: KeyboardEvent) {
    // Con un IME a medias, las teclas son suyas.
    if (event.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      marked = Math.min(rows.length - 1, Math.max(0, at + step));
      await tick();
      list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && rows[at]) {
      event.preventDefault();
      const item = rows[at];
      if (event.ctrlKey && canAdd(item)) finish(() => onadd(item));
      else if (!event.ctrlKey) pick(item);
    }
  }
</script>

{#snippet row(item: StartItem, index: number)}
  <div class="row" id={`finder-${index}`} role="option" aria-selected={index === at}>
    <button type="button" class="ui-menu-item" class:active={index === at} tabindex="-1" data-start-item={item.id} onclick={() => pick(item)}>
      <span class="logos-cell" class:space={!item.profile}><SpaceLogos profiles={item.members} size={20} /></span>
      <span class="name">{item.name}</span>
      {#if item.profile?.environment}<EnvironmentBadge environment={item.profile.environment} />{/if}
      <span class="detail">{itemDetail(item, $t)}</span>
    </button>
    {#if canAdd(item)}
      <button
        type="button"
        class="ui-icon-button"
        aria-label={$t("connections.finder.addNamed", { name: item.name })}
        use:tooltip={{ label: $t("connections.finder.add"), shortcut: "Ctrl+Enter" }}
        onclick={() => finish(() => onadd(item))}
      >
        <Plus size={14} aria-hidden="true" />
      </button>
    {/if}
  </div>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="ui-menu finder"
  class:above={place.above}
  class:switching={mode === "switch"}
  role="dialog"
  tabindex="-1"
  aria-label={title}
  bind:this={popover}
  style:--x={`${place.x}px`}
  style:--y={`${place.y}px`}
  onfocusout={(event) => {
    const next = event.relatedTarget;
    if (!finishing && next instanceof Node && isOutside(next)) onclose();
  }}
  onkeydown={(event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  }}
>
  <div class="ui-menu-head">
    <Search size={14} aria-hidden="true" />
    <input
      bind:this={input}
      bind:value={query}
      type="text"
      role="combobox"
      aria-expanded="true"
      aria-controls="finder-list"
      aria-activedescendant={at >= 0 ? `finder-${at}` : undefined}
      aria-label={title}
      placeholder={title}
      autocomplete="off"
      spellcheck="false"
      oninput={() => (marked = first())}
      onkeydown={onKeydown}
    />
  </div>
  <div class="list" id="finder-list" role="listbox" aria-label={title} bind:this={list} use:scrollFade>
    {#if spaces.length > 0}
      <div role="group" aria-label={$t("connections.spaces.title")}>
        <div class="ui-menu-caption" role="presentation">{$t("connections.spaces.title")}</div>
        {#each spaces as item, index (item.id)}{@render row(item, index)}{/each}
      </div>
    {/if}
    {#if rows.length > spaces.length}
      <div role="group" aria-label={$t("connections.spaces.connections")}>
        <div class="ui-menu-caption" role="presentation">{$t("connections.spaces.connections")}</div>
        {#each rows.slice(spaces.length) as item, index (item.id)}{@render row(item, spaces.length + index)}{/each}
      </div>
    {/if}
    {#if rows.length === 0}<p>{$t("connections.search.none")}</p>{/if}
  </div>
  {#if mode === "switch"}
    <div class="ui-menu-separator" role="separator"></div>
    <button type="button" class="ui-menu-item" onclick={() => finish(() => onnew(query))}><Plus size={14} aria-hidden="true" />{$t("connections.newConnection")}…</button>
    {#if onsavespace}
      <button type="button" class="ui-menu-item" onclick={() => finish(onsavespace)}><Layers size={14} aria-hidden="true" />{$t("connections.spaces.saveAs")}…</button>
    {/if}
  {/if}
</div>

<style>
  .finder {
    --width: 22rem;
    position: fixed;
    z-index: 1000;
    top: var(--y);
    left: min(var(--x), calc(100vw - var(--width) - var(--space-2)));
    width: var(--width);
    max-height: min(28rem, calc(100vh - var(--y) - var(--space-2)));
    font-variant-numeric: tabular-nums;
    outline: none;
  }

  .finder.above {
    top: auto;
    right: min(calc(100vw - var(--x)), calc(100vw - var(--width) - var(--space-2)));
    bottom: calc(100vh - var(--y));
    left: auto;
    max-height: min(28rem, calc(var(--y) - var(--space-2)));
    transform-origin: bottom;
  }

  /* En la lista la marca es el fondo; las acciones de abajo si toman el foco. */
  .finder > .ui-menu-item:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .list {
    min-height: 0;
    overflow: auto;
  }

  .row {
    display: flex;
    align-items: center;
  }

  .row .ui-menu-item {
    min-width: 0;
    flex: 1;
  }

  /* Los nombres de cada grupo empiezan a la misma altura. */
  .logos-cell {
    display: inline-flex;
    flex-shrink: 0;
  }

  .logos-cell.space {
    width: 36px;
    margin-right: var(--space-1);
  }

  .name {
    overflow: hidden;
    font-weight: 500;
    text-overflow: ellipsis;
  }

  .detail {
    max-width: 50%;
    flex-shrink: 0;
    overflow: hidden;
    margin-left: auto;
    color: var(--text-secondary);
    font-size: 0.75rem;
    text-overflow: ellipsis;
  }

  /* La que ya esta abierta no se añade: deja el hueco del boton. */
  .switching .row > :only-child {
    padding-right: calc(var(--space-2) + 1.75rem);
  }

  .row .ui-icon-button {
    width: 1.75rem;
    flex: none;
  }

  p {
    margin: var(--space-3) var(--space-2);
    color: var(--text-secondary);
  }
</style>
