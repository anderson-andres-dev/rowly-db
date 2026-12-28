<script lang="ts">
  import RowlyMark from "$lib/components/RowlyMark.svelte";
  import { ART_SIZES, BIRD, releaseArt, type ArtShape } from "$lib/releaseArt";
  import { chartPalette } from "$lib/theming/theme";

  // El arte de una version: su imagen o, si no trae, el paisaje de Rowly en los
  // colores del tema (releaseArt.ts). Llena el espacio que le den.
  let {
    version,
    image = null,
    alt = "",
    shape = "wide",
  }: { version: string; image?: string | null; alt?: string; shape?: ArtShape } = $props();

  const art = $derived(image ? null : releaseArt(version, shape));
</script>

{#if art}
  <svg
    class="art"
    viewBox="0 0 {ART_SIZES[shape].width} {ART_SIZES[shape].height}"
    preserveAspectRatio="xMidYMax slice"
    aria-hidden="true"
    style:--companion={$chartPalette[art.companion]}
  >
    <circle class="halo" cx={art.moon.x} cy={art.moon.y} r={art.moon.radius * 1.5} />
    <circle class="moon" cx={art.moon.x} cy={art.moon.y} r={art.moon.radius} />
    {#each Object.entries(art.paths) as [tone, path] (tone)}
      <path class={tone} d={path} />
    {/each}
    <g transform="translate({art.bird.x} {art.bird.y})"><RowlyMark size={String(BIRD)} /></g>
  </svg>
{:else}
  <img class="art" src={image} {alt} />
{/if}

<style>
  .art {
    --ground: var(--surface-content);
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .halo {
    fill: color-mix(in srgb, var(--companion) 9%, transparent);
  }

  .moon {
    fill: color-mix(in srgb, var(--companion) 62%, var(--ground));
  }

  .star {
    fill: color-mix(in srgb, var(--text-primary) 10%, var(--ground));
  }

  .far {
    fill: color-mix(in srgb, color-mix(in srgb, var(--companion) 45%, var(--accent)) 20%, var(--ground));
  }

  .mid {
    fill: color-mix(in srgb, var(--accent) 34%, var(--ground));
  }

  .near {
    fill: color-mix(in srgb, var(--accent-solid) 72%, var(--ground));
  }

  .lit {
    fill: color-mix(in srgb, var(--accent) 78%, var(--ground));
  }

  .spark {
    fill: color-mix(in srgb, var(--companion) 85%, var(--ground));
  }
</style>
