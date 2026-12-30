<script lang="ts">
  import { Ellipsis } from "@lucide/svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";

  // Los motores de una conexion o de un espacio: dos como mucho, distintos si
  // los hay. Con mas conexiones, una bolita con puntos en la esquina.
  let { profiles, size = 20 }: {
    profiles: ConnectionProfile[];
    // Lado de cada ficha, en px.
    size?: number;
  } = $props();

  const shown = $derived.by(() => {
    const [first] = profiles;
    const other = profiles.find((profile) => profile.driver !== first?.driver) ?? profiles[1];
    return [first, other].filter((profile) => profile !== undefined);
  });

  // Montadas: la de atras se recorta por donde pasa la de delante, con un hueco
  // que deja ver el fondo real, y su logo se centra en lo que queda a la vista.
  const large = $derived(size > 30);
  const gap = $derived(large ? 2 : 1.5);
  const overlap = $derived(Math.round(size * 0.18));
  const dots = $derived(large ? 18 : 12);

  const masks = $derived.by(() => {
    const edge = size - overlap - gap;
    const curve = Math.max(6, size * 0.2) + gap;
    const front = `M${edge + curve} ${-gap}A${curve} ${curve} 0 0 0 ${edge} ${curve - gap}V${size + gap - curve}A${curve} ${curve} 0 0 0 ${edge + curve} ${size + gap}H${size * 2}V${-gap}Z`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><path fill-rule="evenodd" d="M0 0H${size}V${size}H0Z${front}"/></svg>`;
    const radius = dots / 2 + gap;
    return [
      shown.length > 1 ? `url('data:image/svg+xml,${encodeURIComponent(svg)}')` : undefined,
      profiles.length > 2 ? `radial-gradient(circle at ${size + 5 - dots / 2}px ${size + 4 - dots / 2}px, transparent ${radius - 0.5}px, #000 ${radius + 0.5}px)` : undefined,
    ];
  });
</script>

<span class="logos" class:pair={shown.length > 1} style:--overlap={`${overlap}px`} style:--gap={`${gap}px`} style:--dots={`${dots}px`} aria-hidden="true">
  {#each shown as profile, index (profile.id)}
    <span class="logo" class:behind={index === 0 && shown.length > 1} style:mask-image={masks[index]}><DriverLogo driver={profile.driver} color={profile.color} size={size - 5} tile /></span>
  {/each}
  {#if profiles.length > 2}
    <span class="more"><Ellipsis size={large ? 12 : 9} /></span>
  {/if}
</span>

<style>
  .logos {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
  }

  .logo {
    display: inline-flex;
  }

  .logo + .logo {
    margin-left: calc(-1 * var(--overlap));
  }

  /* Con menos ficha a la vista, el logo cede para conservar su aire. */
  .pair {
    --logo-scale: 0.84;
  }

  .behind {
    --logo-shift: calc((var(--overlap) + var(--gap)) / -2);
  }

  .more {
    position: absolute;
    right: -5px;
    bottom: -4px;
    display: grid;
    width: var(--dots);
    height: var(--dots);
    place-items: center;
    border-radius: 50%;
    background: var(--text-secondary);
    color: var(--surface-content);
  }
</style>
