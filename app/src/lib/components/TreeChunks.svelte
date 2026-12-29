<script lang="ts" generics="T extends { key: string }">
  import { flushSync, onMount, tick, untrack, type Snippet } from "svelte";
  import { focusRow } from "$lib/treeKeys";
  import { chunkAt, chunksBetween, isPainted, itemAt, treeChunks } from "$lib/treeWindow";

  // Una lista larga del arbol: solo se pintan los tramos cerca de la vista; los
  // demas dejan un hueco de su alto exacto (treeWindow.ts).
  let {
    items,
    rowsOf,
    row,
  }: {
    items: T[];
    rowsOf: (item: T) => number;
    row: Snippet<[T, number]>;
  } = $props();

  const ROW_REM = 1.5;
  const chunks = $derived(treeChunks(items, rowsOf));

  let start = $state<HTMLLIElement>();
  let view = $state.raw({ from: 0, to: -1 });
  // Los extremos, a donde saltan Inicio y Fin, llegan tras el primer cuadro o
  // con la primera tecla: con varias conexiones eran miles de nodos sin ver.
  let edges = $state(false);
  // El elemento con el foco, por su clave: al refrescar puede cambiar de tramo.
  let focusedKey = $state.raw<string | null>(null);
  // Y cual de sus filas: una columna de una tabla abierta.
  let focusedRow = 0;
  const focused = $derived.by(() => {
    if (focusedKey === null) return null;
    const index = chunks.findIndex((chunk) => chunk.items.some((item) => item.key === focusedKey));
    return index < 0 ? null : index;
  });

  const rowHeight = () => ROW_REM * parseFloat(getComputedStyle(document.documentElement).fontSize);

  // Cambiar de tramo vuelve a crear la fila, y el foco se perderia con ella.
  let hadFocus = false;
  $effect.pre(() => {
    void chunks;
    hadFocus = !!start?.parentElement?.contains(document.activeElement);
  });
  // Lo que cambia en una lista mueve las de debajo, aunque el alto total siga
  // igual: se avisa a todas.
  const MOVED = "treemoved";
  $effect(() => {
    void chunks;
    untrack(() => {
      start?.closest(".tree-scroll")?.dispatchEvent(new Event(MOVED));
      if (hadFocus && focused !== null) void keepFocus();
    });
  });

  async function keepFocus() {
    await tick();
    const list = start?.parentElement;
    if (!list || document.activeElement !== document.body) return;
    const index = items.findIndex((item) => item.key === focusedKey);
    const rows = list.querySelectorAll<HTMLElement>(`:scope > [aria-posinset="${index + 1}"] .row`);
    const row = rows[focusedRow] ?? rows[0];
    if (row) focusRow(row, false);
  }

  onMount(() => {
    const anchor = start!;
    const scroller = anchor.closest<HTMLElement>(".tree-scroll");
    if (!scroller) return;

    function update() {
      const box = scroller!.getBoundingClientRect();
      const top = box.top - anchor.getBoundingClientRect().top;
      const height = rowHeight();
      const { from, to } = chunksBetween(chunks, (top - box.height / 2) / height, (top + box.height * 1.5) / height);
      if (from !== view.from || to !== view.to) view = { from, to };
    }
    function onFocusIn(event: FocusEvent) {
      const list = anchor.parentElement;
      const target = event.target as HTMLElement;
      if (!list?.contains(target)) return void (focusedKey = null);
      const at = Math.floor((target.getBoundingClientRect().top - anchor.getBoundingClientRect().top + 1) / rowHeight());
      focusedKey = itemAt(chunks[chunkAt(chunks, at)], rowsOf, at)?.key ?? null;
      const own = [...list.children].find((child) => child.contains(target));
      focusedRow = Math.max(0, [...(own?.querySelectorAll(".row") ?? [])].findIndex((row) => row.contains(target)));
    }

    const showEdges = () => {
      if (!edges) flushSync(() => (edges = true));
    };
    const later = setTimeout(showEdges, 100);
    scroller.addEventListener("keydown", showEdges, { capture: true });

    // Lo de encima tambien mueve la lista: otra conexion que se despliega.
    const sizes = new ResizeObserver(update);
    sizes.observe(scroller);
    for (const child of scroller.children) sizes.observe(child);
    const passive = { capture: true, passive: true } as const;
    scroller.addEventListener("scroll", update, passive);
    scroller.addEventListener("focusin", onFocusIn);
    scroller.addEventListener(MOVED, update);
    update();
    return () => {
      clearTimeout(later);
      scroller.removeEventListener("keydown", showEdges, { capture: true });
      sizes.disconnect();
      scroller.removeEventListener("scroll", update, passive);
      scroller.removeEventListener("focusin", onFocusIn);
      scroller.removeEventListener(MOVED, update);
    };
  });
</script>

<li role="none" bind:this={start}></li>
{#each chunks as chunk, index (index)}
  {#if isPainted(index, chunks.length, view, focused, edges)}
    {#each chunk.items as item, offset (item.key)}
      {@render row(item, chunk.start + offset)}
    {/each}
  {:else}
    <li role="none" style:height={`${chunk.rows * ROW_REM}rem`}></li>
  {/if}
{/each}
