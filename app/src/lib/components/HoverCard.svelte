<script lang="ts">
  import { tick, type Snippet } from "svelte";

  // La carcasa de las fichas que salen al pasar el mouse por una fila del
  // explorador: a su derecha y sin salirse de la ventana.
  let { anchor, children }: { anchor: HTMLElement; children: Snippet } = $props();

  let card = $state<HTMLElement>();
  let place = $state<{ left: number; top: number } | null>(null);

  $effect(() => {
    const row = anchor.getBoundingClientRect();
    void tick().then(() => {
      if (!card) return;
      place = { left: row.right + 6, top: Math.max(8, Math.min(row.top - 4, window.innerHeight - card.offsetHeight - 8)) };
    });
  });
</script>

<div class="ui-menu hover-card" role="tooltip" bind:this={card} style:left={`${place?.left ?? 0}px`} style:top={`${place?.top ?? 0}px`} style:visibility={place ? "visible" : "hidden"}>
  {@render children()}
</div>

<style>
  .hover-card {
    position: fixed;
    z-index: 1000;
    width: max-content;
    min-width: 17rem;
    max-width: min(28rem, calc(100vw - 2rem));
    gap: var(--space-3);
    padding: var(--space-3);
    pointer-events: none;
  }
</style>
