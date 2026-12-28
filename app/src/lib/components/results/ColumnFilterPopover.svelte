<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { ArrowDown, ArrowUp, Check, Minus, Search } from "@lucide/svelte";
  import type { Component } from "svelte";
  import type { ColumnKind } from "$lib/results/columnKind";
  import type { SortDirection } from "$lib/results/gridSort";
  import { t } from "$lib/i18n";
  import { numberFormat } from "$lib/i18n";
  import { NO_FILTER, confirmSearch, headState, isActive, onlyThese, passes, toggleHead, toggleValue, type ColumnFilter, type ValueCount } from "$lib/results/columnFilters";

  // El menu de una columna: de que tipo es, su orden y su filtro
  // (results/columnFilters.ts). El filtro son sus valores distintos
  // con cuantas filas quedan de cada uno, para marcar o desmarcar (de todo el
  // resultado si filtra la base, de lo cargado si no). Se aplica al
  // instante; buscar solo acota la lista y Enter deja lo encontrado. Esc o un
  // clic afuera lo cierran.
  let {
    column,
    type,
    icon: Icon,
    kind,
    sorted = null,
    onsort,
    values,
    loading = false,
    complete = true,
    filter,
    matches,
    position,
    onchange,
    onclose,
  }: {
    column: string;
    // Su tipo y si es clave, como se lee en la cabecera.
    type: string;
    icon: Component<any>;
    // Decide como se nombran los dos sentidos.
    kind: ColumnKind;
    sorted?: SortDirection | null;
    // Ausente si el resultado no se puede ordenar en la base.
    onsort?: (direction: SortDirection) => void;
    values: ValueCount[];
    // Todavia son los de las filas cargadas: faltan los de la base.
    loading?: boolean;
    // No hay mas valores que esos.
    complete?: boolean;
    filter: ColumnFilter;
    // Filas que se ven con todos los filtros.
    matches: number;
    position: { left: number; top: number };
    onchange: (filter: ColumnFilter) => void;
    onclose: () => void;
  } = $props();

  // Pintar decenas de miles de filas de golpe traba; buscar acota.
  const MAX_SHOWN = 500;
  // Con pocos valores se eligen de un vistazo: sin buscador ni encabezado.
  const FEW_VALUES = 8;

  let query = $state("");
  let popover = $state<HTMLDivElement>();
  let searchInput = $state<HTMLInputElement>();

  // Si los valores de la base resultan ser mas, el buscador aparece y ya se queda.
  let many = $state(false);
  $effect.pre(() => {
    if (values.length > FEW_VALUES) many = true;
  });

  onMount(() => {
    void tick().then(() => (searchInput ?? popover?.querySelector<HTMLElement>('[aria-checked="true"], button'))?.focus());
  });

  const directions = $derived(
    (["ascending", "descending"] as const).map((direction) => ({
      direction,
      label: $t(`grid.sort.${kind === "other" ? "any" : kind}.${direction}`),
    })),
  );
  const most = $derived(values.reduce((max, item) => Math.max(max, item.count), 1));
  // Con todos iguales la barra no compara nada.
  const uneven = $derived(values.some((item) => item.count !== most));

  function label(value: string | null): string {
    return value === null ? "NULL" : value === "" ? $t("grid.filter.empty") : value;
  }

  const needle = $derived(query.trim().toLowerCase());
  const searching = $derived(needle !== "");
  const visible = $derived.by(() => {
    const found = needle === "" ? values : values.filter((item) => label(item.value).toLowerCase().includes(needle));
    // Lo que las otras columnas ya dejaron sin filas, al final.
    return [...found.filter((item) => item.count > 0), ...found.filter((item) => item.count === 0)];
  });
  const shown = $derived(visible.slice(0, MAX_SHOWN));
  const allState = $derived(headState(values, filter, visible, searching));

  // Se marco o desmarco algo de lo que muestra esta busqueda.
  let picked = false;
  // Enter antes de que lleguen los valores de la base: con los cargados
  // quedarian fuera del filtro los que faltan.
  let confirming = $state(false);

  function confirm() {
    if (searching && visible.length === 0) return;
    if (searching) onchange(confirmSearch(filter, visible, picked));
    onclose();
  }

  $effect(() => {
    if (!confirming || loading) return;
    confirming = false;
    untrack(confirm);
  });

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    confirming = true;
  }

  function onSearchInput() {
    picked = false;
    confirming = false;
  }

  function toggle(key: string) {
    picked = true;
    onchange(toggleValue(filter, key, values, complete));
  }

  function toggleAll() {
    picked = false;
    onchange(toggleHead(values, filter, visible, searching));
  }

  // Solo este valor.
  function only(item: ValueCount) {
    picked = true;
    onchange(onlyThese([item.key]));
  }

  // El embudo de un encabezado no cierra: su clic abre otra columna o, en la
  // misma, cierra (ResultPane).
  function onWindowPointerDown(event: PointerEvent) {
    const target = event.target as Element;
    if (popover && !popover.contains(target) && !target.closest?.(".filter-button")) onclose();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onclose();
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const stops = [...popover!.querySelectorAll<HTMLElement>("button:not(:disabled):not(.only), input")];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    stops[(at + (event.key === "ArrowDown" ? 1 : -1) + stops.length) % stops.length]?.focus();
  }

  // Dentro de la ventana aunque la columna este cerca del borde.
  const style = $derived.by(() => {
    const width = many ? 320 : 256;
    const left = Math.max(8, Math.min(position.left, window.innerWidth - width - 8));
    const top = Math.min(position.top, window.innerHeight - 200);
    return `left:${left}px; top:${top}px; width:${width}px; max-height:${Math.max(200, window.innerHeight - top - 12)}px;`;
  });
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="column-filter ui-menu"
  role="dialog"
  aria-label={$t("grid.filter.title", { column })}
  tabindex="-1"
  bind:this={popover}
  {style}
  onkeydown={onKeydown}
>
  <div class="heading">
    <Icon size={13} aria-hidden="true" />
    <strong>{column}</strong>
    <span>{type}</span>
  </div>
  {#if onsort}
    <div class="sorting" role="group" aria-label={$t("grid.sort.by", { column })}>
      {#each directions as { direction, label } (direction)}
        <button type="button" aria-pressed={sorted === direction} onclick={() => onsort(direction)}>
          {#if direction === "ascending"}<ArrowUp size={13} aria-hidden="true" />{:else}<ArrowDown size={13} aria-hidden="true" />{/if}
          {label}
        </button>
      {/each}
    </div>
  {/if}
  {#if many}
  <label class="search">
    <Search size={13} aria-hidden="true" />
    <input
      bind:this={searchInput}
      bind:value={query}
      spellcheck="false"
      autocomplete="off"
      aria-label={$t("grid.filter.search")}
      placeholder={$t("grid.filter.search")}
      oninput={onSearchInput}
      onkeydown={onSearchKeydown}
    />
  </label>
  <div class="list-head">
    <button type="button" class="ui-checkbox" role="checkbox" aria-checked={allState} disabled={visible.length === 0} onclick={toggleAll}>
      <span class="ui-checkbox-box" aria-hidden="true">
        {#if allState === "true"}<Check size={10} strokeWidth={3} />{:else if allState === "mixed"}<Minus
            size={10}
            strokeWidth={3}
          />{/if}
      </span>
      <span>{$t(searching ? "grid.filter.selectFound" : "grid.selectAll")}</span>
    </button>
    <span class="count">{$t("grid.filter.count")}</span>
  </div>
  {/if}
  <div class="list" role="group">
    {#each shown as item (item.key)}
      {@const checked = passes(filter, item.key)}
      <div class="row" class:zero={item.count === 0} class:checked style={`--share:${uneven ? Math.round((item.count / most) * 100) : 0}%`}>
        <button type="button" class="ui-checkbox" role="checkbox" aria-checked={checked} onclick={() => toggle(item.key)}>
          <span class="ui-checkbox-box" aria-hidden="true">
            {#if checked}<Check size={10} strokeWidth={3} />{/if}
          </span>
          <span class="value" class:special={item.value === null || item.value === ""} title={label(item.value)}
            >{label(item.value)}</span
          >
        </button>
        <button type="button" class="only" onclick={() => only(item)}>{$t("grid.filter.only")}</button>
        <span class="count">{$numberFormat.format(item.count)}</span>
      </div>
    {:else}
      <p class="empty">{$t("grid.filter.noValues")}</p>
    {/each}
    {#if visible.length > shown.length}
      <p class="more">{$t("grid.filter.more", { count: $numberFormat.format(visible.length - shown.length) })}</p>
    {/if}
  </div>
  {#if isActive(filter)}
    <div class="footer">
      <span>{$t("grid.filter.matches", { count: $numberFormat.format(matches) })}</span>
      <button type="button" class="clear" onclick={() => onchange(NO_FILTER)}>{$t("grid.filter.clear")}</button>
    </div>
  {/if}
</div>

<style>
  .column-filter {
    position: fixed;
    z-index: 30;
    gap: var(--space-2);
    padding: var(--space-2);
    outline: none;
  }

  .heading {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0 calc(var(--space-2) * -1);
    padding: 0 var(--space-3) var(--space-2);
    border-bottom: 1px solid var(--border);
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .heading > :global(svg) {
    flex-shrink: 0;
  }

  .heading strong {
    min-width: 3rem;
    flex-shrink: 1;
    overflow: hidden;
    color: var(--text-primary);
    font-weight: 600;
    text-overflow: ellipsis;
  }

  .heading span {
    min-width: 0;
    margin-left: auto;
    overflow: hidden;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    text-overflow: ellipsis;
  }

  .sorting {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-1);
  }

  .sorting button {
    display: flex;
    min-height: 1.875rem;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--text-primary) 6%, transparent);
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
  }

  .sorting button:hover {
    background: color-mix(in srgb, var(--text-primary) 11%, transparent);
  }

  .sorting button[aria-pressed="true"] {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }

  .sorting button[aria-pressed="true"] :global(svg) {
    color: var(--accent);
  }

  .sorting button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .search {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-shrink: 0;
    height: 1.875rem;
    padding: 0 var(--space-2);
    border: 1px solid var(--control-border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text-secondary);
  }

  .search:focus-within {
    border-color: var(--focus-ring);
  }

  .search input {
    min-width: 0;
    flex: 1;
    border: 0;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    outline: none;
    -webkit-user-select: text;
    user-select: text;
  }

  /* El valor ocupa todo lo que queda y se corta recien junto al conteo. */
  .list-head,
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) max-content;
    align-items: center;
    column-gap: var(--space-3);
    padding: 0 var(--space-2) 0 var(--space-1);
  }

  .list-head {
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  /* Barra propia con su carril: la nativa (flotante en WebKitGTK) tapaba
     los conteos. */
  .list {
    min-height: 0;
    flex: 1;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }

  .list::-webkit-scrollbar {
    width: 8px;
  }

  .list::-webkit-scrollbar-thumb {
    border: 2px solid transparent;
    border-radius: 6px;
    background-color: var(--scrollbar-thumb);
    background-clip: padding-box;
  }

  .list::-webkit-scrollbar-thumb:hover {
    background-color: var(--scrollbar-thumb-hover);
  }

  .list::-webkit-scrollbar-track {
    background: transparent;
  }

  .row {
    position: relative;
    min-height: 1.75rem;
    border-radius: var(--radius-sm);
    isolation: isolate;
  }

  /* Cuantas filas tiene, al lado de las demas. */
  .row::before {
    position: absolute;
    z-index: -1;
    top: 3px;
    bottom: 3px;
    left: 0;
    width: var(--share);
    border-radius: 4px;
    background: color-mix(in srgb, var(--text-primary) 5%, transparent);
    content: "";
  }

  .row.checked::before {
    background: color-mix(in srgb, var(--accent) 13%, transparent);
  }

  .row:hover {
    background: var(--surface-hover);
  }

  .row .ui-checkbox {
    min-width: 0;
  }

  .value {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .value.special {
    color: var(--text-secondary);
    font-style: italic;
  }

  /* Valores sin filas con los otros filtros: se ven, mas tenues. */
  .row.zero .value,
  .row.zero .count {
    opacity: 0.55;
  }

  .count {
    min-width: 3rem;
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  /* "Solo" aparece al pasar por la fila, encima del final del valor: no le
     quita ancho. */
  .only {
    position: absolute;
    right: calc(var(--space-2) + 3rem + var(--space-3));
    padding: 1px var(--space-2);
    border: 0;
    border-radius: 3px;
    background: var(--surface-hover);
    box-shadow: -10px 0 8px var(--surface-hover);
    color: var(--accent);
    font: inherit;
    font-size: 0.6875rem;
    cursor: pointer;
    opacity: 0;
  }

  .row:hover .only,
  .only:focus-visible {
    opacity: 1;
  }

  .empty,
  .more {
    margin: var(--space-2) var(--space-1);
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-1) var(--space-1) 0;
    border-top: 1px solid var(--border);
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .clear {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }
</style>
