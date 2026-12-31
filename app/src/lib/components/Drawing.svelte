<script lang="ts">
  import bird from "$lib/components/drawings/bird.svg?raw";
  import eggs from "$lib/components/drawings/eggs.json";
  import hatching from "$lib/components/drawings/hatching.svg?raw";
  import nest from "$lib/components/drawings/nest.svg?raw";

  // Los dibujos del inicio, con los colores del tema. El nido lleva un huevo por
  // conexion, hasta cuatro.
  let { name, count = 0 }: { name: "hatching" | "bird" | "nest"; count?: number } = $props();

  const svg = $derived(
    name === "nest"
      ? nest.replace("<g data-eggs></g>", eggs[Math.min(count, eggs.length - 1)])
      : { hatching, bird }[name],
  );
</script>

<span class="drawing" aria-hidden="true">{@html svg}</span>

<style>
  .drawing {
    --drawing-tint: var(--accent);
    display: block;
    width: 132px;
    height: 88px;
    flex: none;
  }

  :global(:root[data-scheme="light"]) .drawing {
    --drawing-tint: color-mix(in srgb, var(--accent) 84%, var(--surface-elevated));
  }

  .drawing :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
