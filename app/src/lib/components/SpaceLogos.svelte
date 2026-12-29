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

  // Una al lado de la otra: montadas, la de atras quedaba cortada.
  const large = $derived(size > 30);
  const dots = $derived(large ? 18 : 12);
  // La bolita se separa con un hueco, no con un borde del color de detras.
  const cut = $derived.by(() => {
    const radius = dots / 2 + (large ? 2 : 1);
    return `radial-gradient(circle at ${size + 5 - dots / 2}px ${size + 4 - dots / 2}px, transparent ${radius - 0.5}px, #000 ${radius + 0.5}px)`;
  });
</script>

<span class="logos" style:gap={large ? "4px" : "2px"} style:--dots={`${dots}px`} aria-hidden="true">
  {#each shown as profile, index (profile.id)}
    <span class="logo" style:mask-image={index === 1 && profiles.length > 2 ? cut : undefined}><DriverLogo driver={profile.driver} color={profile.color} size={size - 5} tile /></span>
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
