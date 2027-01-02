<script lang="ts">
  import { ICON_STROKE_STRONG } from "$lib/iconStroke";
  import { scrollFade } from "$lib/scrollFade";
  import { onMount, tick, untrack } from "svelte";
  import { ArrowDown01, ArrowDown10, ArrowDownAZ, ArrowDownWideNarrow, ArrowDownZA, ArrowUpNarrowWide, Check, ClockArrowDown, ClockArrowUp, Minus, Search } from "@lucide/svelte";
  import { tooltip } from "$lib/tooltip";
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
    // `top` bajo el encabezado y `above` encima, por si abajo no entra.
    position: { left: number; top: number; above: number };
    onchange: (filter: ColumnFilter) => void;
    onclose: () => void;
  } = $props();

  // Pintar decenas de miles de filas de golpe traba; buscar acota.
  const MAX_SHOWN = 500;
  // Al abrir, las que caben y algo mas; el resto, segun se acerca el final.
  const STEP = 40;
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
    void tick().then(() => (searchInput ?? popover?.querySelector<HTMLElement>(".row button") ?? popover)?.focus());
  });

  // El orden se lee en el icono; el nombre va en su tooltip.
  const SORT_ICONS = {
    number: [ArrowDown01, ArrowDown10],
    text: [ArrowDownAZ, ArrowDownZA],
    date: [ClockArrowUp, ClockArrowDown],
    other: [ArrowUpNarrowWide, ArrowDownWideNarrow],
  } as const;
  const directions = $derived(
    (["ascending", "descending"] as const).map((direction, index) => ({
      direction,
      icon: SORT_ICONS[kind][index],
      label: $t(`grid.sort.${kind === "other" ? "any" : kind}.${direction}`),
    })),
  );
  const most = $derived(values.reduce((max, item) => Math.max(max, item.count), 1));
  // Con todos iguales la barra no compara nada.
  const uneven = $derived(values.some((item) => item.count !== most));
  // Una clave, un token: contar «1» en cada fila no dice nada.
  const unique = $derived(many && most === 1);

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
  const total = $derived($numberFormat.format(visible.length) + (complete ? "" : "+"));
  let reached = $state(STEP);
  const shown = $derived(visible.slice(0, Math.min(reached, MAX_SHOWN)));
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

  function onListScroll(event: Event) {
    const list = event.currentTarget as HTMLElement;
    if (reached < MAX_SHOWN && list.scrollTop + 2 * list.clientHeight > list.scrollHeight) reached += STEP;
  }

  function onSearchInput() {
    reached = STEP;
    locked ??= popover?.offsetHeight ?? null;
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

  async function onKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onclose();
      return;
    }
    // A su lado, «Solo».
    const row = (event.target as Element).closest(".row");
    if (row && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      event.preventDefault();
      row.querySelector<HTMLElement>(event.key === "ArrowRight" ? ".only" : ".ui-checkbox")?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const findStops = () => [...popover!.querySelectorAll<HTMLElement>("button:not(:disabled):not(.only), input")];
    let stops = findStops();
    const at = stops.indexOf((row?.querySelector(".ui-checkbox") ?? document.activeElement) as HTMLElement);
    // Subir desde arriba da la vuelta al final: tiene que estar pintado.
    if (event.key === "ArrowUp" && at <= 0 && reached < MAX_SHOWN) {
      reached = MAX_SHOWN;
      await tick();
      stops = findStops();
    }
    stops[(at + (event.key === "ArrowDown" ? 1 : -1) + stops.length) % stops.length]?.focus();
  }

  // Compacto, y del lado del encabezado donde entra: sin taparlo ni salirse.
  const EDGE = 8;
  const TALL = 368;
  const SHORT = 240;
  let windowWidth = $state(window.innerWidth);
  let windowHeight = $state(window.innerHeight);
  // Al buscar la lista se acorta, pero el campo no se mueve.
  let locked = $state<number | null>(null);
  const style = $derived.by(() => {
    const width = many ? 288 : 248;
    const left = Math.max(EDGE, Math.min(position.left, windowWidth - width - EDGE));
    const below = windowHeight - position.top - EDGE;
    const above = position.above - EDGE;
    // Cabecera, pie y una fila por valor.
    const wanted = many ? TALL : 88 + 26 * values.length;
    const up = below < wanted && above > below;
    const height = Math.min(wanted, Math.max(SHORT, up ? above : below));
    const place = up
      ? `bottom:${Math.min(windowHeight - position.above, windowHeight - height - EDGE)}px`
      : `top:${Math.max(EDGE, Math.min(position.top, windowHeight - height - EDGE))}px`;
    return `left:${left}px; ${place}; width:${width}px; max-height:${height}px; min-height:${Math.min(locked ?? 0, height)}px;`;
  });

  // Lo que coincide con la busqueda, partido para resaltarlo.
  function matchOf(text: string): [string, string, string] {
    const at = searching ? text.toLowerCase().indexOf(needle) : -1;
    return at < 0 ? [text, "", ""] : [text.slice(0, at), text.slice(at, at + needle.length), text.slice(at + needle.length)];
  }
</script>

<svelte:window onpointerdown={onWindowPointerDown} bind:innerWidth={windowWidth} bind:innerHeight={windowHeight} />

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
  <div class="ui-menu-head">
    <Icon size={14} aria-hidden="true" />
    <strong>{column}</strong>
    <span class="type" use:tooltip={{ label: type, whenCut: true }}>{type}</span>
    {#if onsort}
      <div class="sorting" role="group" aria-label={$t("grid.sort.by", { column })}>
        {#each directions as { direction, label, icon: SortIcon } (direction)}
          <button
            type="button"
            aria-label={label}
            aria-pressed={sorted === direction}
            use:tooltip={{ label, placement: "above" }}
            onclick={() => onsort(direction)}
          >
            <SortIcon size={16} aria-hidden="true" />
          </button>
        {/each}
      </div>
    {/if}
  </div>
  {#if many}
  <div class="find">
    <button type="button" class="ui-checkbox" role="checkbox" aria-checked={allState} aria-label={$t(searching ? "grid.filter.selectFound" : "grid.selectAll")} use:tooltip={{ label: $t(searching ? "grid.filter.selectFound" : "grid.selectAll"), placement: "above" }} disabled={visible.length === 0} onclick={toggleAll}>
      <span class="ui-checkbox-box" aria-hidden="true">
        {#if allState === "true"}<Check size={10} strokeWidth={ICON_STROKE_STRONG} />{:else if allState === "mixed"}<Minus
            size={10}
            strokeWidth={ICON_STROKE_STRONG}
          />{/if}
      </span>
    </button>
    <label>
    <Search size={14} aria-hidden="true" />
    <input
      class="ui-menu-input"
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
    <span class="count" use:tooltip={{ label: $t("grid.filter.values", { count: total }), placement: "above" }}>{total}</span>
  </div>
  {/if}
  <div class="list" class:unique role="group" use:scrollFade onscroll={onListScroll}>
    {#each shown as item (item.key)}
      {@const checked = passes(filter, item.key)}
      {@const [before, hit, after] = matchOf(label(item.value))}
      <div class="row" class:zero={item.count === 0} class:checked style={`--share:${uneven ? Math.round((item.count / most) * 100) : 0}%`}>
        <button type="button" class="ui-checkbox" role="checkbox" aria-checked={checked} onclick={() => toggle(item.key)}>
          <span class="ui-checkbox-box" aria-hidden="true">
            {#if checked}<Check size={10} strokeWidth={ICON_STROKE_STRONG} />{/if}
          </span>
          <span class="value" class:special={item.value === null || item.value === ""} use:tooltip={{ label: label(item.value), whenCut: true, placement: "beside" }}
            >{before}{#if hit}<mark>{hit}</mark>{/if}{after}</span
          >
        </button>
        <button type="button" class="only" tabindex="-1" onclick={() => only(item)}>{$t("grid.filter.only")}</button>
        {#if !unique}<span class="count">{$numberFormat.format(item.count)}</span>{/if}
      </div>
    {:else}
      <p class="empty">{$t("grid.filter.noValues")}</p>
    {/each}
    {#if visible.length > MAX_SHOWN}
      <p class="more">{$t("grid.filter.more", { count: $numberFormat.format(visible.length - MAX_SHOWN) })}</p>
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
    outline: none;
  }

  /* El nombre manda: el tipo cede el lugar que haga falta. */
  .type {
    min-width: 0;
    flex: 1 1 0;
    overflow: hidden;
    font-family: var(--font-mono);
    font-size: 0.6875rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sorting {
    display: flex;
    flex-shrink: 0;
    gap: 2px;
    margin-right: calc(var(--space-1) * -1);
  }

  .sorting button {
    display: grid;
    width: 1.625rem;
    height: 1.625rem;
    padding: 0;
    place-items: center;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .sorting button:hover {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    color: var(--text-primary);
  }

  .sorting button[aria-pressed="true"] {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    color: var(--accent);
  }

  .sorting button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  /* Marcar todo, buscar y cuantos son: una sola fila, sobre la misma columna
     de casillas. */
  .find {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-2);
    height: 1.875rem;
    margin-bottom: 2px;
    padding: 0 var(--space-2);
    border-radius: 4px;
    background: var(--control-track);
  }

  .find label {
    display: flex;
    min-width: 0;
    flex: 1;
    align-items: center;
    gap: 6px;
    color: var(--text-secondary);
    cursor: text;
  }

  .find .count {
    min-width: 0;
  }

  /* El valor ocupa todo lo que queda y se corta recien junto al conteo. */
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) max-content;
    align-items: center;
    column-gap: var(--space-3);
    padding: 0 var(--space-2);
  }

  mark {
    background: transparent;
    color: var(--accent);
    font-weight: 600;
  }

  /* Barra propia con su carril: la nativa (flotante en WebKitGTK) tapaba
     los conteos. */
  .list {
    min-height: 0;
    flex: 1;
    overflow-y: auto;
  }


  .row {
    position: relative;
    min-height: 1.625rem;
    border-radius: 4px;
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
    color: var(--accent-hover);
    font: inherit;
    font-size: 0.6875rem;
    cursor: pointer;
    opacity: 0;
  }

  .unique .only {
    right: var(--space-2);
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
    margin: var(--space-1) calc(var(--menu-padding) * -1) 0;
    padding: var(--space-2) var(--space-3) var(--space-1);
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
