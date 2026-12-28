<script lang="ts">
  import type { Snippet } from "svelte";
  import { fade } from "svelte/transition";
  import { onePerFrame } from "$lib/onePerFrame";
  import { swallowNextClick } from "$lib/reorder";
  import { liftGhost, type Ghost, type Point } from "$lib/dragGhost";
  import {
    dividers,
    dropSide,
    leaves,
    place,
    rects,
    remove,
    replace,
    setRatio,
    type Divider,
    type Mosaic,
    type Rect,
    type Side,
    WHOLE,
  } from "$lib/workspace/mosaic";

  // Un area en mosaico tipo i3 (workspace/mosaic.ts): los grupos de
  // pestañas del editor y del resultado (workspace/tabGroups.ts). Cada hoja
  // va con posicion absoluta en una lista plana con clave por id, asi
  // reacomodar el arbol no vuelve a montar lo que hay dentro (el editor
  // conserva cursor y deshacer; el grid, su scroll). Con una sola hoja se ve
  // como siempre.
  //
  // Lo que va en cada hoja lo pone quien la usa (snippet `tile`); aca esta la
  // mecanica comun: divisores, y arrastrar y soltar con la vista previa del
  // lugar real. Sin barras por hoja (sumaban lineas horizontales): cada
  // grupo se nombra con su fila de carpetas.
  let {
    tree,
    focused,
    minSize,
    label,
    onresize,
    onarrange,
    onfocus,
    onmerge,
    stripHeight = 0,
    tile,
    children,
  }: {
    tree: Mosaic | null;
    // La hoja enfocada: su barra lleva el acento.
    focused: string | null;
    // Minimo en pixeles de cada hoja, a lo ancho (row) y a lo alto (column).
    minSize: { row: number; column: number };
    // Nombre de una hoja (para lectores de pantalla).
    label: (id: string) => string;
    // Un divisor movido: el arbol con su nueva fraccion.
    onresize: (tree: Mosaic) => void;
    // Soltar lo arrastrado: el arbol nuevo y la hoja que queda enfocada.
    onarrange: (tree: Mosaic, focus: string) => void;
    onfocus: (id: string) => void;
    // Soltar en el centro de una hoja algo que entra en ella (una pestaña en
    // un grupo del resultado; beginDrag con `merge`).
    onmerge?: (target: string, id: string) => void;
    // Alto de la fila de pestañas de cada hoja (los grupos del resultado):
    // soltar ahi la acopla a esa hoja, como una pestaña del navegador que se
    // suelta en la fila de otra ventana.
    stripHeight?: number;
    tile: Snippet<[string]>;
    // Lo que flota encima del area (un selector).
    children?: Snippet;
  } = $props();

  let area = $state<HTMLElement>();
  // Las hojas se deslizan solo cuando cambia la forma del arbol (partir,
  // juntar, mover un grupo), nunca al cambiar una fraccion (un divisor, la
  // ventana): con el teclado real del usuario en WebKitGTK, una transicion
  // de left/width al redimensionar dejaba una franja sin repintar hasta la
  // siguiente tecla.
  const ANIMATE_MS = 200;
  let animating = $state(false);
  let lastShape: string | null = null;
  let animateTimer: ReturnType<typeof setTimeout> | null = null;

  function shapeOf(node: Mosaic | null): string {
    if (!node) return "";
    return node.kind === "leaf" ? node.id : `${node.axis}(${shapeOf(node.first)},${shapeOf(node.second)})`;
  }

  // Antes de pintar el arbol nuevo, para que la clase y los lugares nuevos
  // lleguen juntos (la transicion es la del estilo nuevo).
  $effect.pre(() => {
    const shape = shapeOf(tree);
    if (lastShape !== null && shape !== lastShape) {
      animating = true;
      if (animateTimer) clearTimeout(animateTimer);
      animateTimer = setTimeout(() => (animating = false), ANIMATE_MS + 40);
    }
    lastShape = shape;
  });

  function stopShapeAnimation() {
    if (animateTimer) clearTimeout(animateTimer);
    animateTimer = null;
    animating = false;
  }

  const ids = $derived(leaves(tree));
  const tiled = $derived(ids.length > 1);
  const boxes = $derived(rects(tree));
  const splits = $derived(tiled ? dividers(tree) : []);

  // Pegado al borde exterior del area, se parte el area entera.
  const OUTER_EDGE_PX = 24;

  // Si cada hoja de `next` respeta el minimo en pixeles: partir no puede
  // dejar un grupo donde ya no caben su fila ni su barra.
  export function fits(next: Mosaic): boolean {
    const box = area?.getBoundingClientRect();
    if (!box || box.width === 0) return true;
    for (const rect of rects(next).values()) {
      if (rect.width * box.width < minSize.row - 1 || rect.height * box.height < minSize.column - 1) return false;
    }
    return true;
  }

  export function tileElement(id: string): HTMLElement | null {
    return area?.querySelector<HTMLElement>(`[data-tile-id="${CSS.escape(id)}"]`) ?? null;
  }

  // --- Divisores ---------------------------------------------------------
  function clampRatio(divider: Divider, ratio: number): number {
    const box = area?.getBoundingClientRect();
    if (!box) return ratio;
    const size = divider.axis === "row" ? divider.area.width * box.width : divider.area.height * box.height;
    const min = Math.min(0.5, minSize[divider.axis] / Math.max(1, size));
    return Math.min(1 - min, Math.max(min, ratio));
  }

  function startResize(event: PointerEvent, divider: Divider) {
    event.preventDefault();
    event.stopPropagation();
    // Si el usuario toma un divisor justo despues de partir o mover grupos,
    // cortar el deslizamiento de las hojas: desde aqui el borde sigue al mouse.
    stopShapeAnimation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    const box = area?.getBoundingClientRect();
    const live = onePerFrame((ratio: number) => {
      if (tree) onresize(setRatio(tree, divider.path, ratio));
    });

    function onMove(moveEvent: PointerEvent) {
      if (!box) return;
      const { area: part, axis } = divider;
      const ratio =
        axis === "row"
          ? ((moveEvent.clientX - box.left) / box.width - part.x) / part.width
          : ((moveEvent.clientY - box.top) / box.height - part.y) / part.height;
      live.set(clampRatio(divider, ratio));
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      live.flush();
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function onDividerKeydown(event: KeyboardEvent, divider: Divider) {
    const back = divider.axis === "row" ? "ArrowLeft" : "ArrowUp";
    const forward = divider.axis === "row" ? "ArrowRight" : "ArrowDown";
    if (event.key !== back && event.key !== forward || !tree) return;
    event.preventDefault();
    stopShapeAnimation();
    onresize(setRatio(tree, divider.path, clampRatio(divider, divider.ratio + (event.key === forward ? 0.02 : -0.02))));
  }

  // --- Arrastrar y soltar ---------------------------------------------------
  // Desde una pestaña (al sacarla de su fila, reorder.ts: quien la usa llama
  // a beginDrag). Lo tomado se despega y
  // sigue al puntero (dragGhost.ts, como en el navegador). Cada tercio junto
  // a un borde es ese lado y el medio toma su lugar (si ya estaba en otra, se
  // intercambian), como en los demas editores.
  // `source`/`grab`: el elemento tomado y donde se lo tomo. `vacate`: la hoja
  // que se queda sin nada si lo arrastrado sale de ella (un grupo con una
  // sola pestaña), y que no cuenta para el resultado. `merge`: el centro de
  // una hoja no la reemplaza, recibe lo arrastrado. `origin`: la hoja de
  // donde sale; entrar de nuevo en ella no hace nada.
  interface DragOptions {
    source?: HTMLElement;
    // Donde queda lo soltado (la pestaña en su fila nueva): la copia vuela
    // hasta ahi.
    landing?: () => HTMLElement | null;
    grab?: Point;
    vacate?: string;
    origin?: string;
    merge?: boolean;
  }

  let drag = $state<{
    id: string;
    x: number;
    y: number;
    target: string | null;
    side: Side | "center" | null;
    vacate: string | null;
    origin: string | null;
    merge: boolean;
  } | null>(null);
  let ghost: Ghost | null = null;

  function dropTarget(x: number, y: number, merge = false): { target: string | null; side: Side | "center" | null } {
    const box = area?.getBoundingClientRect();
    if (!box || x < box.left || x > box.right || y < box.top || y > box.bottom) return { target: null, side: null };
    // Sobre la fila de pestañas de una hoja: entra en ella, antes que el
    // borde exterior (la fila de arriba toca el borde del area).
    if (merge && stripHeight > 0) {
      for (const [id, rect] of boxes) {
        const left = box.left + rect.x * box.width;
        const top = box.top + rect.y * box.height;
        if (x >= left && x <= left + rect.width * box.width && y >= top && y - top < stripHeight) return { target: id, side: "center" };
      }
    }
    if (tiled) {
      const edges: [Side, number][] = [
        ["left", x - box.left],
        ["right", box.right - x],
        ["top", y - box.top],
        ["bottom", box.bottom - y],
      ];
      const [side, distance] = edges.reduce((a, b) => (b[1] < a[1] ? b : a));
      if (distance < OUTER_EDGE_PX) return { target: WHOLE, side };
    }
    const fx = (x - box.left) / box.width;
    const fy = (y - box.top) / box.height;
    for (const [id, rect] of boxes) {
      if (fx < rect.x || fx > rect.x + rect.width || fy < rect.y || fy > rect.y + rect.height) continue;
      const wide = rect.width * box.width >= rect.height * box.height;
      return { target: id, side: dropSide((fx - rect.x) / rect.width, (fy - rect.y) / rect.height, wide) };
    }
    return { target: null, side: null };
  }

  // Como queda el arbol si se suelta ahi; null si no cambia nada. Con
  // `merge`, el centro no cambia el arbol (lo resuelve onmerge): el arbol de
  // siempre, sin la hoja que se vacia.
  function dropResult(current: NonNullable<typeof drag>): Mosaic | null {
    if (!current.target || !current.side || current.target === current.id) return null;
    if (current.vacate === current.target) return null;
    if (current.merge && current.side === "center" && current.target === current.origin) return null;
    const base = current.vacate ? remove(tree, current.vacate) : tree;
    if (current.side === "center") return current.merge ? base : replace(base, current.target, current.id);
    // Sin lugar para otra hoja: no se puede soltar ahi (sin vista previa).
    const next = place(base, current.target, current.id, current.side);
    return fits(next) ? next : null;
  }

  // Lo que se resalta al arrastrar es donde quedaria de verdad: el
  // rectangulo de lo arrastrado en el arbol resultante. Mover una que ya se
  // ve libera su lugar (con dos apiladas, la de abajo a la derecha de la de
  // arriba ocupa toda la altura), y marcar solo la mitad del destino mentia.
  const preview = $derived.by((): Rect | null => {
    const next = drag ? dropResult(drag) : null;
    if (!next || !drag) return null;
    // Entrar en una hoja: la hoja entera.
    if (drag.merge && drag.side === "center" && drag.target) return rects(next).get(drag.target) ?? null;
    return rects(next).get(drag.id) ?? null;
  });

  export function beginDrag(id: string, start: PointerEvent, options: DragOptions = {}): boolean {
    const merge = options.merge ?? false;
    drag = {
      id,
      x: start.clientX,
      y: start.clientY,
      vacate: options.vacate ?? null,
      origin: options.origin ?? null,
      merge,
      ...dropTarget(start.clientX, start.clientY, merge),
    };
    const at = { x: start.clientX, y: start.clientY };
    ghost = options.source ? liftGhost(options.source, options.grab ?? { x: 12, y: 12 }, at) : null;

    function onMove(moveEvent: PointerEvent) {
      if (!drag) return;
      ghost?.move({ x: moveEvent.clientX, y: moveEvent.clientY });
      drag = { ...drag, x: moveEvent.clientX, y: moveEvent.clientY, ...dropTarget(moveEvent.clientX, moveEvent.clientY, merge) };
    }

    function finish(apply: boolean) {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      const current = drag;
      drag = null;
      swallowNextClick();
      const next = current && apply ? dropResult(current) : null;
      const lifted = ghost;
      ghost = null;
      // Sin destino, vuelve a su lugar.
      if (!current || !next) {
        lifted?.cancel();
        return;
      }
      if (current.merge && current.side === "center" && current.target) onmerge?.(current.target, current.id);
      else onarrange(next, current.id);
      // Se asienta donde quedo, ya reacomodado el destino.
      lifted?.settle(options.landing);
    }

    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    // Esc suelta sin cambiar nada.
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      finish(false);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    return true;
  }

  const percent = (value: number) => `${value * 100}%`;
  const boxStyle = (rect: Rect) =>
    `left: ${percent(rect.x)}; top: ${percent(rect.y)}; width: ${percent(rect.width)}; height: ${percent(rect.height)}`;

  // Al pulsar una pestaña, su propio click cambia la seleccion y el foco del
  // grupo en un solo paso. No dejes que el foco del boton active antes la
  // pestaña que ya estaba seleccionada: ese orden producia un parpadeo al
  // volver a un mosaico que estaba sin foco.
  const isTabControl = (event: Event) =>
    event.target instanceof Element && !!event.target.closest(".tab-select");
</script>

<div class="mosaic" class:tiled class:animating bind:this={area}>
  {#each ids as id (id)}
    {@const box = boxes.get(id)}
    {#if box}
      <!-- Enfocar cualquier parte de la hoja la vuelve la enfocada; la hoja
           misma se enfoca si no tiene otra cosa (la Salida). -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        class="tile"
        class:focused={tiled && id === focused}
        class:edge-left={box.x > 0}
        class:edge-top={box.y > 0}
        data-tile-id={id}
        role={tiled ? "group" : undefined}
        tabindex={tiled ? -1 : undefined}
        aria-label={tiled ? label(id) : undefined}
        style={boxStyle(box)}
        in:fade={{ duration: tiled ? 160 : 0 }}
        onfocusin={(event) => !isTabControl(event) && onfocus(id)}
        onpointerdown={(event) => !isTabControl(event) && onfocus(id)}
      >
        {@render tile(id)}
      </div>
    {/if}
  {/each}

  {#each splits as divider (divider.path)}
    {@const vertical = divider.axis === "row"}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="tile-divider"
      class:vertical
      role="separator"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(divider.ratio * 100)}
      aria-valuemin={10}
      aria-valuemax={90}
      tabindex="0"
      style={vertical
        ? `left: ${percent(divider.area.x + divider.area.width * divider.ratio)}; top: ${percent(divider.area.y)}; height: ${percent(divider.area.height)}`
        : `top: ${percent(divider.area.y + divider.area.height * divider.ratio)}; left: ${percent(divider.area.x)}; width: ${percent(divider.area.width)}`}
      onpointerdown={(event) => startResize(event, divider)}
      onkeydown={(event) => onDividerKeydown(event, divider)}
    ></div>
  {/each}

  {#if preview}
    <div class="tile-drop" style={boxStyle(preview)} aria-hidden="true"></div>
  {/if}

  {@render children?.()}
</div>



<style>
  .mosaic {
    position: relative;
    min-width: 0;
    min-height: 0;
    flex: 1;
  }

  /* Al cambiar la forma del arbol, cada hoja se desliza a su lugar nuevo. */
  .mosaic.animating .tile,
  .mosaic.animating .tile-divider {
    transition:
      left 180ms cubic-bezier(0.2, 0.9, 0.3, 1),
      top 180ms cubic-bezier(0.2, 0.9, 0.3, 1),
      width 180ms cubic-bezier(0.2, 0.9, 0.3, 1),
      height 180ms cubic-bezier(0.2, 0.9, 0.3, 1);
  }

  @media (prefers-reduced-motion: reduce) {
    .mosaic .tile,
    .mosaic .tile-divider {
      transition: none !important;
    }
  }

  /* clip, no hidden: un hidden se puede desplazar por codigo (un
     scrollIntoView de adentro lo corria y dejaba una franja vacia). */
  .tile {
    position: absolute;
    display: flex;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
    box-sizing: border-box;
    overflow: hidden;
    overflow: clip;
  }

  /* Dividido, cada hoja es una tarjeta: la separa el marco, no una linea. */
  .mosaic:has(.tile ~ .tile) .tile {
    background: var(--surface);
  }

  .mosaic:has(.tile ~ .tile) .tile > :global(*) {
    overflow: hidden;
    border-radius: var(--card-radius);
    background: var(--surface-content);
  }

  .tile.edge-left {
    border-left: var(--frame-gap) solid var(--surface);
  }

  .tile.edge-top {
    border-top: var(--frame-gap) solid var(--surface);
  }

  /* Divisor entre hojas: la franja del marco, para agarrar, sin pintar. Al
     pasar el mouse o arrastrar, se marca en gris, no en acento; el acento de
     foco solo con el teclado. */
  .tile-divider {
    position: absolute;
    z-index: 3;
    height: var(--frame-gap);
    cursor: row-resize;
    touch-action: none;
  }

  .tile-divider.vertical {
    width: var(--frame-gap);
    height: auto;
    cursor: col-resize;
  }

  .tile-divider {
    --divider-line: color-mix(in srgb, var(--text-secondary) 55%, transparent);
    outline: none;
  }

  .tile-divider:focus-visible {
    --divider-line: var(--focus-ring);
  }

  .tile-divider:hover,
  .tile-divider:active,
  .tile-divider:focus-visible {
    background: linear-gradient(var(--divider-line), var(--divider-line)) center / 100% 1px no-repeat;
  }

  .tile-divider.vertical:hover,
  .tile-divider.vertical:active,
  .tile-divider.vertical:focus-visible {
    background: linear-gradient(var(--divider-line), var(--divider-line)) center / 1px 100% no-repeat;
  }

  /* Donde caeria lo arrastrado al soltarlo. */
  .tile-drop {
    position: absolute;
    z-index: 4;
    box-sizing: border-box;
    border: 1px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    pointer-events: none;
    transition:
      left 90ms ease,
      top 90ms ease,
      width 90ms ease,
      height 90ms ease;
  }

  @media (prefers-reduced-motion: reduce) {
    .tile-drop {
      transition: none;
    }
  }

</style>
