<script lang="ts">
  import { ICON_STROKE } from "$lib/iconStroke";
  import { OBJECT_SHAPES, type ObjectKind } from "./objectShapes";

  // Un objeto de la base (tabla, rutina, indice...). Un solo color, el del
  // texto: lo pone quien lo usa.
  let { kind, size = 14, class: className = "", label }: { kind: ObjectKind; size?: number; class?: string; label?: string } = $props();

  const shape = $derived(OBJECT_SHAPES[kind]);
</script>

<svg
  class={className}
  width={size}
  height={size}
  viewBox="0 0 16 16"
  fill="none"
  stroke="currentColor"
  stroke-width={(ICON_STROKE * 16) / size}
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : "true"}
>
  {#if shape.solid}<path class="solid" d={shape.solid} />{/if}
  {#if shape.line}<path d={shape.line} />{/if}
</svg>

<style>
  svg {
    flex-shrink: 0;
  }

  .solid {
    fill: color-mix(in srgb, currentColor 22%, transparent);
  }
</style>
