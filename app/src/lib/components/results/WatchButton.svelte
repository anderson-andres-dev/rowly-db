<script lang="ts">
  import type { Snippet } from "svelte";
  import { t } from "$lib/i18n";
  import { ICON_STROKE } from "$lib/iconStroke";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import { PRODUCTION_MIN_SECONDS, WATCH_SECONDS, type Watching } from "$lib/results/resultWatch";

  // El boton de recargar. Mantenido (o con el menu contextual) elige cada
  // cuanto releer; vigilando, la flecha se dibuja hasta la siguiente lectura,
  // gira mientras lee, y un clic lo apaga.
  const id = $props.id();
  let {
    watching,
    production,
    canWatch,
    onwatch,
    onstop,
    children,
  }: {
    watching: Watching | null;
    production: boolean;
    canWatch: boolean;
    onwatch: (seconds: number) => void;
    onstop: () => void;
    // El boton de la barra: recarga con un clic.
    children: Snippet;
  } = $props();

  // ICON_STROKE es en pixeles; el lienzo es de 24 y se ve a 16.
  const STROKE = ICON_STROKE * 1.5;
  const HOLD_MS = 450;
  const TURN_MS = 560;
  const FADE_MS = 220;
  const ARC = "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8";
  // La estela: un trazo no admite degradado a lo largo de la curva, asi que
  // va en una mascara de tramos, de casi nada en la cola a pleno en la punta.
  const point = (degrees: number) => `${(12 + 9 * Math.cos((degrees * Math.PI) / 180)).toFixed(2)} ${(12 + 9 * Math.sin((degrees * Math.PI) / 180)).toFixed(2)}`;
  const TAIL = Array.from({ length: 55 }, (_, index) => {
    const from = index * 6;
    const level = Math.round(255 * Math.min(1, 0.04 + (from / 230) ** 1.4));
    return { d: `M${point(from)}A9 9 0 0 1 ${point(from + 8)}`, stroke: `rgb(${level},${level},${level})` };
  });
  const mask = `watch-tail-${id}`;

  let root = $state<HTMLSpanElement>();
  let arrow = $state<SVGSVGElement>();
  let draw = $state<SVGPathElement>();
  let menu = $state<{ x: number; y: number } | null>(null);
  let holding: ReturnType<typeof setTimeout> | null = null;
  // El clic que suelta la pulsacion larga no recarga.
  let held = false;

  const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const interval = (seconds: number) => (seconds === 60 ? $t("results.watch.minute") : $t("results.watch.seconds", { seconds }));

  const items = $derived<ContextMenuItem[]>([
    ...WATCH_SECONDS.filter((seconds) => !production || seconds >= PRODUCTION_MIN_SECONDS).map((seconds) => ({
      label: interval(seconds),
      checked: watching?.seconds === seconds,
      action: () => onwatch(seconds),
    })),
    ...(watching ? [{ label: $t("results.watch.stop"), separatorBefore: true, action: onstop }] : []),
  ]);

  function openMenu() {
    const rect = root!.getBoundingClientRect();
    root!.querySelector("button")?.focus({ preventScroll: true });
    menu = { x: rect.right, y: rect.bottom + 4 };
  }

  function release() {
    if (holding) clearTimeout(holding);
    holding = null;
  }

  function press(event: PointerEvent) {
    held = false;
    if (event.button !== 0 || !canWatch) return;
    holding = setTimeout(() => {
      holding = null;
      held = true;
      openMenu();
    }, HOLD_MS);
  }

  function click(event: MouseEvent) {
    if (!held && !watching) return;
    event.stopPropagation();
    event.preventDefault();
    if (!held) onstop();
    held = false;
  }

  function contextmenu(event: MouseEvent) {
    if (!canWatch) return;
    event.preventDefault();
    event.stopPropagation();
    release();
    openMenu();
  }

  // En el propio contenedor: el clic se detiene antes de llegar al boton.
  function listen(node: HTMLElement) {
    const listeners = { pointerdown: press, pointerup: release, pointercancel: release, pointerleave: release, click, contextmenu };
    for (const [name, listener] of Object.entries(listeners)) node.addEventListener(name, listener as EventListener, true);
    return () => {
      release();
      for (const [name, listener] of Object.entries(listeners)) node.removeEventListener(name, listener as EventListener, true);
    };
  }

  // El dibujo, atado a las esperas del reloj (results/resultWatch.ts).
  const beat = $derived(watching?.beat ?? null);
  const seconds = $derived(watching?.seconds ?? null);
  const reading = $derived(watching?.reading ?? false);
  const paused = $derived(watching?.paused ?? null);

  $effect(() => {
    if (beat === null || seconds === null || !draw) return;
    if (paused || still()) {
      draw.style.strokeDashoffset = "0";
      return;
    }
    draw.style.strokeDashoffset = "";
    // La estela anterior se apaga antes de volver a empezar: sin salto.
    const fade = beat > 0 ? draw.animate([{ opacity: 1, strokeDashoffset: 0 }, { opacity: 0, strokeDashoffset: 0 }], { duration: FADE_MS, easing: "ease-out" }) : null;
    const delay = fade ? FADE_MS : 0;
    const drawing = draw.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: seconds * 1000 - delay, delay, easing: "linear", fill: "both" });
    return () => {
      fade?.cancel();
      drawing.cancel();
    };
  });

  $effect(() => {
    if (reading && arrow && !still()) arrow.animate([{ rotate: "0deg" }, { rotate: "360deg" }], { duration: TURN_MS, easing: "cubic-bezier(0.6, 0, 0.2, 1)" });
  });

  const description = $derived(
    !watching
      ? null
      : watching.paused
        ? $t(watching.paused === "editing" ? "results.watch.pausedEditing" : "results.watch.pausedHidden")
        : $t("results.watch.every", { interval: interval(watching.seconds) }),
  );
</script>

<span class="watch" class:watching={watching !== null} class:paused={paused !== null} bind:this={root} {@attach listen}>
  {@render children()}
  {#if watching}
    <svg class="arrow" viewBox="0 0 24 24" aria-hidden="true" bind:this={arrow}>
      <mask id={mask} maskUnits="userSpaceOnUse" x="-4" y="-4" width="32" height="32">
        <g fill="none" stroke-width="6">{#each TAIL as part, index (index)}<path d={part.d} stroke={part.stroke} />{/each}</g>
      </mask>
      <g mask="url(#{mask})" stroke-width={STROKE}>
        <path class="base" d={ARC} />
        <path class="draw" pathLength="1" d={ARC} bind:this={draw} />
      </g>
      <path d="M21 3v5h-5" stroke-width={STROKE} />
    </svg>
    <span class="sr" role="status">{description}</span>
  {/if}
</span>

{#if menu}
  <ContextMenu x={menu.x} y={menu.y} align="end" label={$t("results.watch.title")} {items} onclose={() => (menu = null)} />
{/if}

<style>
  .watch {
    position: relative;
    display: inline-flex;
    touch-action: none;
    user-select: none;
  }

  .watching > :global(button svg) {
    visibility: hidden;
  }

  .arrow {
    position: absolute;
    top: calc(50% - 8px);
    left: calc(50% - 8px);
    width: 16px;
    height: 16px;
    overflow: visible;
    fill: none;
    stroke: var(--accent);
    stroke-linecap: round;
    stroke-linejoin: round;
    pointer-events: none;
  }

  .base {
    opacity: 0.3;
  }

  .draw {
    stroke-dasharray: 1;
  }

  .paused .arrow {
    stroke: var(--text-secondary);
  }

  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
