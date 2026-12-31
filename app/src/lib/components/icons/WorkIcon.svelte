<script lang="ts">
  import { ICON_STROKE } from "$lib/iconStroke";

  // Los iconos de lo que se abre en el area de trabajo. Cada uno tiene su
  // silueta: una consola es la base con su "ejecutar"; un archivo, la hoja;
  // una terminal, la ventana con el cursor. El detalle (.mark) lleva acento.
  let { kind, size = 16, class: className = "" }: {
    kind: "console" | "file" | "terminal" | "output" | "table";
    size?: number;
    class?: string;
  } = $props();
</script>

<svg
  class={`work-icon ${className}`}
  width={size}
  height={size}
  viewBox="0 0 16 16"
  fill="none"
  stroke="currentColor"
  stroke-width={(ICON_STROKE * 16) / size}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {#if kind === "console"}
    <ellipse cx="6.75" cy="3.6" rx="4.75" ry="2" />
    <path d="M2 3.6v8.3c0 1 1.8 1.85 4.1 1.98M11.5 3.6v2.9M2 7.75c0 1 1.75 1.8 4 1.97" />
    <path class="mark solid" d="M9.1 8.75v5.1a.45.45 0 0 0 .69.38l4.02-2.55a.45.45 0 0 0 0-.76L9.79 8.37a.45.45 0 0 0-.69.38Z" />
  {:else if kind === "file"}
    <path d="M9.25 1.75H4.5A1.5 1.5 0 0 0 3 3.25v9.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5V5.5L9.25 1.75Z" />
    <path d="M9.25 1.75V4a1.5 1.5 0 0 0 1.5 1.5H13" />
    <path class="mark" d="M5.6 8.5h4.8M5.6 11.2h2.9" />
  {:else if kind === "terminal"}
    <rect class="body" x="1.5" y="2.5" width="13" height="11" rx="2.25" />
    <path class="mark" d="m4.6 6 2.1 2-2.1 2M8.6 10.25h2.9" />
  {:else if kind === "output"}
    <path d="M6.25 3.75h7.5M6.25 8h7.5M6.25 12.25h4.75" />
    <path class="mark" d="m2.1 3.75.75.75 1.4-1.5M2.1 8l.75.75 1.4-1.5M2.1 12.25l.75.75 1.4-1.5" />
  {:else}
    <path class="mark solid" d="M1.75 6.25v-2a1.5 1.5 0 0 1 1.5-1.5h9.5a1.5 1.5 0 0 1 1.5 1.5v2Z" />
    <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
    <path d="M1.75 6.25h12.5M1.75 9.75h12.5M6.25 6.25v7" />
  {/if}
</svg>

<style>
  .work-icon {
    flex-shrink: 0;
  }

  .mark {
    stroke: var(--accent);
  }

  .solid {
    fill: color-mix(in srgb, var(--accent) 45%, transparent);
  }

  .body {
    fill: color-mix(in srgb, currentColor 14%, transparent);
  }
</style>
