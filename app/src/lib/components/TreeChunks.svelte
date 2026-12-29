<script lang="ts" generics="T extends { key: string }">
  import { onMount, type Snippet } from "svelte";
  import { chunkAt, isPainted, treeChunks } from "$lib/treeWindow";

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
  let view = $state.raw({ from: 0, to: 0 });
  let focused = $state.raw<number | null>(null);

  const rowHeight = () => ROW_REM * parseFloat(getComputedStyle(document.documentElement).fontSize);

  onMount(() => {
    const anchor = start!;
    const scroller = anchor.closest<HTMLElement>(".tree-scroll");
    if (!scroller) return;

    function update() {
      const box = scroller!.getBoundingClientRect();
      const top = box.top - anchor.getBoundingClientRect().top;
      const height = rowHeight();
      const from = chunkAt(chunks, (top - box.height / 2) / height);
      const to = chunkAt(chunks, (top + box.height * 1.5) / height);
      if (from !== view.from || to !== view.to) view = { from, to };
    }
    function onFocusIn(event: FocusEvent) {
      const list = anchor.parentElement;
      const target = event.target as HTMLElement;
      focused = list?.contains(target)
        ? chunkAt(chunks, Math.floor((target.getBoundingClientRect().top - anchor.getBoundingClientRect().top + 1) / rowHeight()))
        : null;
    }

    // Lo de encima tambien mueve la lista: otra conexion que se despliega.
    const sizes = new ResizeObserver(update);
    sizes.observe(scroller);
    for (const child of scroller.children) sizes.observe(child);
    const passive = { capture: true, passive: true } as const;
    scroller.addEventListener("scroll", update, passive);
    scroller.addEventListener("focusin", onFocusIn);
    update();
    return () => {
      sizes.disconnect();
      scroller.removeEventListener("scroll", update, passive);
      scroller.removeEventListener("focusin", onFocusIn);
    };
  });
</script>

<li role="none" bind:this={start}></li>
{#each chunks as chunk, index (index)}
  {#if isPainted(index, chunks.length, view, focused)}
    {#each chunk.items as item, offset (item.key)}
      {@render row(item, chunk.start + offset)}
    {/each}
  {:else}
    <li role="none" style:height={`${chunk.rows * ROW_REM}rem`}></li>
  {/if}
{/each}
