<script lang="ts">
  import { menuFocus } from "$lib/menuKeys";
  import { settleTransitions } from "$lib/settleTransitions";
  import { tooltip } from "$lib/tooltip";
  import { tick } from "svelte";
  import { Check, ChevronDown, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, LoaderCircle, Pin, X } from "@lucide/svelte";
  import type { ResultPage } from "$lib/types";
  import { numberFormat, t } from "$lib/i18n";
  import { MAX_PAGE_SIZE, PAGE_SIZE_OPTIONS, clampPageSize, defaultPageSize } from "$lib/stores/resultPaging";

  let {
    page,
    rowCount,
    hasMore,
    totalRows,
    counting,
    busy,
    nextShortcut = "",
    previousShortcut = "",
    onnavigate,
    oncount,
    oncancelcount,
    cancelShortcut = "",
  }: {
    page: ResultPage;
    // Filas de la pagina actual.
    rowCount: number;
    // Hay al menos una fila despues de esta pagina.
    hasMore: boolean;
    totalRows: number | null;
    counting: boolean;
    // Ejecutando (otra pagina o la cuenta): los controles se deshabilitan.
    busy: boolean;
    nextShortcut?: string;
    previousShortcut?: string;
    onnavigate: (offset: number, pageSize: number) => void;
    // Pide el COUNT(*); resuelve con el total, o null si fallo o se cancelo.
    oncount: () => Promise<number | null>;
    oncancelcount: () => void;
    cancelShortcut?: string;
  } = $props();

  const format = (value: number) => $numberFormat.format(value);

  const start = $derived(rowCount === 0 ? 0 : page.offset + 1);
  const end = $derived(page.offset + rowCount);
  const canGoBack = $derived(page.pageable && page.offset > 0 && !busy);
  const canGoForward = $derived(page.pageable && hasMore && !busy);

  function lastOffsetFor(total: number): number {
    return total <= 0 ? 0 : Math.floor((total - 1) / page.pageSize) * page.pageSize;
  }

  function goFirst() {
    onnavigate(0, page.pageSize);
  }

  function goPrevious() {
    onnavigate(Math.max(0, page.offset - page.pageSize), page.pageSize);
  }

  function goNext() {
    onnavigate(page.offset + page.pageSize, page.pageSize);
  }

  // Sin total conocido, la ultima pagina necesita el COUNT(*) primero.
  async function goLast() {
    const total = totalRows ?? (await oncount());
    if (total !== null) onnavigate(lastOffsetFor(total), page.pageSize);
  }

  // Un tamaño nuevo mantiene a la vista la primera fila actual: se va a la
  // pagina (del tamaño nuevo) que la contiene.
  function changePageSize(size: number) {
    sizeButton?.focus({ preventScroll: true });
    menuOpen = false;
    const next = clampPageSize(size);
    if (next === page.pageSize) return;
    onnavigate(Math.floor(page.offset / next) * next, next);
  }

  // Los de siempre, el actual y el predeterminado si son otros, y todas.
  const sizes = $derived(
    [...new Set<number>([...PAGE_SIZE_OPTIONS, page.pageSize, $defaultPageSize, MAX_PAGE_SIZE])].sort((a, b) => a - b),
  );

  // --- Selector de tamaño de pagina ----------------------------------
  let menuOpen = $state(false);
  let customValue = $state("");
  let customInput = $state<HTMLInputElement>();
  let sizeButton = $state<HTMLButtonElement>();
  let menuEl = $state<HTMLDivElement>();
  let menuPosition = $state({ left: 0, top: 0 });

  async function toggleMenu() {
    if (menuOpen) {
      menuOpen = false;
      return;
    }
    customValue = "";
    const rect = sizeButton?.getBoundingClientRect();
    if (rect) menuPosition = { left: rect.left, top: rect.bottom + 4 };
    menuOpen = true;
    await tick();
    // Sin lugar abajo, se abre hacia arriba; nunca fuera de la ventana.
    const { offsetHeight, offsetWidth } = menuEl!;
    if (rect && menuPosition.top + offsetHeight > window.innerHeight - 8) menuPosition.top = Math.max(8, rect.top - 4 - offsetHeight);
    menuPosition.left = Math.max(8, Math.min(menuPosition.left, window.innerWidth - offsetWidth - 8));
    if (menuEl) menuFocus(menuEl, menuEl.querySelector<HTMLElement>('.size[aria-checked="true"]'));
  }

  function applyCustom() {
    const value = Number(customValue);
    if (Number.isFinite(value) && value > 0) changePageSize(value);
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (!menuOpen) return;
    const target = event.target as Node;
    if (menuEl?.contains(target) || sizeButton?.contains(target)) return;
    menuOpen = false;
  }

  function onMenuKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      menuOpen = false;
      sizeButton?.focus();
      return;
    }
    // Un numero va directo al campo.
    if (/^\d$/.test(event.key) && event.target !== customInput) return void customInput?.focus();
    const item = event.target as HTMLElement;
    const pin = item.classList.contains("ui-menu-pin");
    let next: HTMLElement | null | undefined;
    if (item === menuEl && (event.key === "ArrowRight" || event.key === "ArrowLeft")) return;
    if (event.key === "ArrowRight" && !pin) next = item.parentElement?.querySelector<HTMLElement>(".ui-menu-pin");
    else if (event.key === "ArrowLeft" && pin) next = item.parentElement?.querySelector<HTMLElement>(".size");
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const items = [...(menuEl?.querySelectorAll<HTMLElement>(pin ? ".ui-menu-pin" : ".size, .ui-menu-input") ?? [])];
      const at = items.indexOf(item) + (event.key === "ArrowDown" ? 1 : -1);
      next = items[item === menuEl && event.key === "ArrowUp" ? items.length - 1 : (at + items.length) % items.length];
    } else if ((event.key === "Home" || event.key === "End") && event.target !== customInput) {
      next = [...(menuEl?.querySelectorAll<HTMLElement>(pin ? ".ui-menu-pin" : ".size, .ui-menu-input") ?? [])].at(event.key === "Home" ? 0 : -1);
    }
    if (!next) return;
    event.preventDefault();
    next.focus();
  }
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

{#snippet navButton(label: string, shortcut: string, enabled: boolean, action: () => void, Icon: typeof ChevronLeft)}
  <button
    type="button"
    class="nav-button"
    aria-label={label}
    disabled={!enabled}
    use:tooltip={{ label, shortcut }}
    onclick={action}
  >
    <Icon size={16} aria-hidden="true" />
  </button>
{/snippet}

<div class="pager" use:settleTransitions role="group" aria-label={$t("results.pager.label")}>
  {@render navButton($t("results.pager.first"), "", canGoBack, goFirst, ChevronFirst)}
  {@render navButton($t("results.pager.previous"), previousShortcut, canGoBack, goPrevious, ChevronLeft)}

  <button
    type="button"
    class="range-button"
    class:open={menuOpen}
    aria-haspopup="menu"
    aria-expanded={menuOpen}
    disabled={busy}
    bind:this={sizeButton}
    onclick={() => void toggleMenu()}
    use:tooltip={menuOpen ? null : { label: $t("results.pager.changeSize") }}
  >
    <span class="range">{format(start)}-{format(end)}</span>
    <ChevronDown size={14} aria-hidden="true" />
  </button>

  <span class="of">{$t("results.pager.of")}</span>

  {#if totalRows !== null}
    <span class="total">{format(totalRows)}</span>
  {:else if page.pageable}
    <button
      type="button"
      class="total-button"
      class:counting
      disabled={busy && !counting}
      aria-label={counting ? $t("results.pager.cancelCount") : undefined}
      onclick={() => (counting ? oncancelcount() : void oncount())}
      use:tooltip={counting
        ? { label: $t("results.pager.cancelCount"), shortcut: cancelShortcut }
        : { label: $t("results.pager.countHint") }}
    >
      {#if counting}
        <LoaderCircle size={14} class="spin" aria-hidden="true" />
        <X size={14} class="stop" aria-hidden="true" />
      {:else}
        {format(end)}+
      {/if}
    </button>
  {:else}
    <span class="total" use:tooltip={$t("results.pager.notPageable")}>{format(end)}+</span>
  {/if}

  {@render navButton($t("results.pager.next"), nextShortcut, canGoForward, goNext, ChevronRight)}
  {@render navButton($t("results.pager.last"), "", canGoForward, () => void goLast(), ChevronLast)}
</div>

{#if menuOpen}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="ui-menu size-menu"
    role="menu"
    tabindex="-1"
    aria-label={$t("results.pager.pageSize")}
    bind:this={menuEl}
    style={`left:${menuPosition.left}px; top:${menuPosition.top}px;`}
    onkeydown={onMenuKeydown}
  >
    <div class="ui-menu-head"><strong>{$t("results.pager.pageSize")}</strong></div>
    {#each sizes as size (size)}
      {@const all = size === MAX_PAGE_SIZE}
      {@const isDefault = size === $defaultPageSize}
      <div class="ui-menu-row" role="none">
        <button
          type="button"
          role="menuitemradio"
          aria-checked={page.pageSize === size}
          class="ui-menu-item size"
          onclick={() => changePageSize(size)}
        >
          <span class="ui-menu-label">{all ? $t("results.pager.all") : format(size)}</span>
          {#if all}<span class="ui-menu-hint">{$t("results.pager.upTo", { count: format(size) })}</span>{/if}
          <span class="ui-menu-check">{#if page.pageSize === size}<Check size={14} aria-hidden="true" />{/if}</span>
        </button>
        <button
          type="button"
          role="menuitemradio"
          class="ui-menu-pin"
          aria-checked={isDefault}
          aria-label={`${format(size)}: ${$t(isDefault ? "results.pager.default" : "results.pager.setDefault")}`}
          use:tooltip={$t(isDefault ? "results.pager.default" : "results.pager.setDefault")}
          onclick={() => defaultPageSize.set(size)}
        >
          <Pin size={14} aria-hidden="true" />
        </button>
      </div>
    {/each}
    <div class="ui-menu-separator" role="separator"></div>
    <form
      class="ui-menu-item custom"
      onsubmit={(event) => {
        event.preventDefault();
        applyCustom();
      }}
    >
      <input
        class="ui-menu-input"
        type="text"
        inputmode="numeric"
        autocomplete="off"
        placeholder={$t("results.pager.custom")}
        aria-label={$t("results.pager.customSize")}
        bind:this={customInput}
        bind:value={customValue}
        oninput={() => (customValue = customValue.replace(/\D/g, ""))}
      />
      {#if customValue}<kbd class="ui-menu-hint">Enter</kbd>{/if}
    </form>
  </div>
{/if}

<style>
  /* En un mosaico angosto el rango ("1-500") no se parte en dos lineas. */
  .pager {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 2px;
    white-space: nowrap;
    font-size: 0.75rem;
  }

  /* Angosto: el rango y las vecinas; el principio y el final, con sus teclas o
     al ensanchar. */
  @container (max-width: 27rem) {
    .nav-button:first-child,
    .nav-button:last-child,
    .of {
      display: none;
    }
  }

  .nav-button,
  .range-button,
  .total-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 1.75rem;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    cursor: pointer;
    transition:
      background-color var(--duration-fast) ease,
      color var(--duration-fast) ease;
  }

  /* Sin transicion hasta el primer pintado (lib/settleTransitions.ts). */
  .pager:not([data-settled]) button {
    transition: none;
  }

  .nav-button {
    width: 1.75rem;
    padding: 0;
  }

  .range-button {
    gap: 3px;
    margin: 0 var(--space-1);
    padding: 0 var(--space-2);
    color: var(--text-primary);
  }

  .range-button.open {
    background: var(--surface-hover);
  }

  /* Contando, el giro; al llegar al boton, lo que hace: cancelar. */
  .total-button.counting:not(:hover, :focus-visible) :global(.stop),
  .total-button.counting:is(:hover, :focus-visible) :global(.spin) {
    display: none;
  }

  .total-button {
    min-width: 2rem;
    padding: 0 var(--space-1);
    color: var(--text-primary);
    text-decoration: underline dotted color-mix(in srgb, var(--text-secondary) 60%, transparent);
    text-underline-offset: 3px;
  }

  .nav-button:hover:not(:disabled),
  .range-button:hover:not(:disabled),
  .total-button:hover:not(:disabled) {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .nav-button:disabled,
  .range-button:disabled,
  .total-button:disabled {
    cursor: default;
    opacity: 0.4;
  }

  .total-button:disabled:has(:global(.spin)) {
    opacity: 1;
  }

  .nav-button:focus-visible,
  .range-button:focus-visible,
  .total-button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .range,
  .total,
  .total-button {
    font-variant-numeric: tabular-nums;
  }

  .of {
    color: var(--text-secondary);
  }

  .total {
    padding: 0 var(--space-1);
    color: var(--text-primary);
  }

  .size-menu {
    position: fixed;
    z-index: 1000;
    min-width: 13rem;
    outline: none;
  }

  /* Escribir no resalta la fila: ya esta el cursor. */
  .custom:hover {
    background: transparent;
    cursor: text;
  }
</style>
