<script lang="ts">
  import { getDriver, type ConnectionDriver } from "$lib/connections";

  // Logo de un motor. Se usa como mascara y se pinta en un tono pastel del
  // color de la conexion (o del motor, sin color propio): mezclado con el del
  // texto contrasta en claro y en oscuro. `tile` le pone su ficha teñida.
  let {
    driver,
    size = 32,
    color,
    tile = false,
  }: {
    driver: ConnectionDriver;
    size?: number;
    color?: string;
    tile?: boolean;
  } = $props();

  const definition = $derived(getDriver(driver));
</script>

<span class="driver-logo" class:tile data-driver={driver} data-color={color} style:--identity={color ?? definition.tint} style:--logo={`url("${definition.icon}")`} style:--size={`${size}px`} aria-hidden="true"><span></span></span>

<style>
  .driver-logo {
    display: inline-grid;
    flex-shrink: 0;
    place-items: center;
    width: var(--size);
    height: var(--size);
  }

  .driver-logo > span {
    width: var(--size);
    height: var(--size);
    background: color-mix(in srgb, var(--identity) 62%, var(--text-primary));
    -webkit-mask: var(--logo) center / contain no-repeat;
    mask: var(--logo) center / contain no-repeat;
  }

  .tile {
    width: calc(var(--size) + 5px);
    height: calc(var(--size) + 5px);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--identity) 22%, transparent);
  }
</style>
