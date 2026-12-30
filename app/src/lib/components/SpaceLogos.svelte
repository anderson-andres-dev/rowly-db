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
</script>

<span class="logos" class:large={size > 30} aria-hidden="true">
  {#each shown as profile (profile.id)}
    <span class="logo"><DriverLogo driver={profile.driver} color={profile.color} size={size - 5} tile /></span>
  {/each}
  {#if profiles.length > 2}
    <span class="more"><Ellipsis size={size > 30 ? 12 : 9} /></span>
  {/if}
</span>

<style>
  /* --logos-ring: el fondo sobre el que van, para separarlos. */
  .logos {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
  }

  .logo {
    display: inline-flex;
    border-radius: 20%;
  }

  .logo + .logo {
    margin-left: -6px;
    box-shadow: 0 0 0 2px var(--logos-ring, var(--surface-content));
  }

  .large .logo + .logo {
    margin-left: -12px;
    box-shadow: 0 0 0 3px var(--logos-ring, var(--surface-content));
  }

  .more {
    position: absolute;
    right: -5px;
    bottom: -4px;
    display: grid;
    width: 12px;
    height: 12px;
    place-items: center;
    border-radius: 50%;
    background: var(--text-secondary);
    box-shadow: 0 0 0 2px var(--logos-ring, var(--surface-content));
    color: var(--surface-content);
  }

  .large .more {
    width: 18px;
    height: 18px;
  }
</style>
