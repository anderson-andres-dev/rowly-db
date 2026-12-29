<script lang="ts">
  import { readableTextColor } from "$lib/connections/connectionIdentity";
  import { getDriver, type ConnectionDriver } from "$lib/connections";

  // Logo de un motor. Se usa como mascara. Suelto se pinta en un tono pastel del
  // color de la conexion (o del motor, sin color propio): mezclado con el del
  // texto contrasta en claro y en oscuro. `tile` lo pone sobre una ficha opaca
  // de ese color: translucida se mezclaba con la pestaña y el logo se perdia.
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
  const identity = $derived(color ?? definition.tint);
  const onIdentity = $derived(readableTextColor(identity));
  const box = $derived(tile ? size + 5 : size);
  const mark = $derived(tile ? box - 2 * definition.tileInset : size);
</script>

<span
  class="driver-logo"
  class:tile
  class:light={onIdentity === "#ffffff"}
  data-driver={driver}
  data-color={color}
  style:--identity={identity}
  style:--on-identity={onIdentity}
  style:--logo={`url("${definition.icon}")`}
  style:--box={`${box}px`}
  style:--mark={`${mark}px`}
  aria-hidden="true"><span></span></span>

<style>
  .driver-logo {
    display: inline-grid;
    flex-shrink: 0;
    place-items: center;
    width: var(--box);
    height: var(--box);
  }

  .driver-logo > span {
    width: var(--mark);
    height: var(--mark);
    background: color-mix(in srgb, var(--identity) 62%, var(--text-primary));
    -webkit-mask: var(--logo) center / contain no-repeat;
    mask: var(--logo) center / contain no-repeat;
  }

  .tile {
    border-radius: max(var(--radius-sm), 20%);
    background: var(--identity);
  }

  /* Bajo un logo blanco el color se oscurece: asi contrasta con cualquiera. */
  .tile.light {
    background: color-mix(in srgb, var(--identity) 75%, black);
  }

  .tile > span {
    background: var(--on-identity);
  }
</style>
