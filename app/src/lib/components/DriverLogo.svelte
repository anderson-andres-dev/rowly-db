<script lang="ts">
  import { connectionTone } from "$lib/connections/connectionTone";
  import { getDriver, type ConnectionDriver } from "$lib/connections";
  import { effectiveScheme } from "$lib/theming/theme";

  // Logo de un motor. Se usa como mascara, en el tono que da el tema al color de
  // la conexion (o del motor, sin color propio). `tile` lo pone en blanco sobre
  // una ficha opaca: translucida se mezclaba con la pestaña y el logo se perdia.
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
  const tone = $derived(connectionTone(color ?? definition.tint, $effectiveScheme));
  const box = $derived(tile ? size + 5 : size);
  const mark = $derived(tile ? box - 2 * Math.round((box * (1 - definition.tileFill)) / 2) : size);
</script>

<span
  class="driver-logo"
  class:tile
  data-driver={driver}
  data-color={color}
  style:--tone={tile ? tone.tile : tone.ink}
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
    translate: var(--logo-shift, 0);
    scale: var(--logo-scale, 1);
    background: var(--tone);
    -webkit-mask: var(--logo) center / contain no-repeat;
    mask: var(--logo) center / contain no-repeat;
  }

  .tile {
    border-radius: max(var(--radius-sm), 20%);
    background: var(--tone);
  }

  .tile > span {
    background: #fff;
  }
</style>
