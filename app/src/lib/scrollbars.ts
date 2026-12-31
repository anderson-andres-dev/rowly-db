// Las barras de desplazamiento de toda la app. El desplazamiento es el nativo
// (rueda, trackpad, teclado); solo se dibuja aparte su indicador, porque las
// barras nativas no se pueden animar. Tres estados:
//   - oculta: el puntero no esta en ese panel;
//   - fina: el puntero esta dentro, o se desplaza con el teclado;
//   - ancha: el puntero se queda junto al borde, o la arrastra.
// Cada cambio espera un instante: cruzar un panel no enciende nada.
//
// Un solo juego de oyentes para toda la ventana, y elementos solo en el panel
// que se usa (y en el anterior mientras se desvanece).

const SHOW_DELAY = 90;
const HIDE_DELAY = 280;
const WIDEN_DELAY = 110;
const NARROW_DELAY = 260;
const FADE = 220;
const KEYBOARD_LINGER = 900;
const NEAR = 14;
const INSET = 6;
const CORNER = 10;
const MIN_THUMB = 28;
const THICKNESS = 14;
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);

export type Axis = "vertical" | "horizontal";

// Largo y posicion del indicador en un carril de `track` px.
export function thumbGeometry(view: number, content: number, scrolled: number, track: number): { size: number; offset: number } | null {
  const range = content - view;
  if (range <= 1 || track < MIN_THUMB) return null;
  const size = Math.min(track, Math.max(MIN_THUMB, (view / content) * track));
  return { size, offset: Math.min(1, Math.max(0, scrolled / range)) * (track - size) };
}

// El panel que se desplaza bajo un elemento. Las franjas de pestañas tienen
// su propia señal (tabScroll.ts).
function scrollerOf(target: EventTarget | null): HTMLElement | null {
  for (let node = target instanceof Element ? target : null; node && node !== document.body; node = node.parentElement) {
    if (!(node instanceof HTMLElement)) continue;
    const { overflowX, overflowY } = getComputedStyle(node);
    const scrolls = (overflow: string) => overflow === "auto" || overflow === "scroll";
    if ((scrolls(overflowY) && node.scrollHeight > node.clientHeight + 1) || (scrolls(overflowX) && node.scrollWidth > node.clientWidth + 1)) {
      return node.matches(".result-tabs-scroll, [data-no-scrollbar]") ? null : node;
    }
  }
  return null;
}

class Rail {
  readonly layer = document.createElement("div");
  private readonly thumbs = {} as Record<Axis, HTMLElement>;
  private readonly sizes: ResizeObserver;
  private frame = 0;
  private showTimer = 0;
  private hideTimer = 0;
  private widthTimers: Record<Axis, number> = { vertical: 0, horizontal: 0 };
  private tracks: Record<Axis, number> = { vertical: 0, horizontal: 0 };
  dragging = false;

  constructor(
    readonly scroller: HTMLElement,
    private readonly onremove: (rail: Rail) => void,
  ) {
    this.layer.className = "scroll-layer";
    this.layer.setAttribute("aria-hidden", "true");
    for (const axis of ["vertical", "horizontal"] as const) {
      const thumb = document.createElement("div");
      thumb.className = `scroll-thumb ${axis}`;
      thumb.addEventListener("pointerdown", (event) => this.drag(event, axis));
      // El foco se queda donde estaba, y un menu abierto no se cierra.
      thumb.addEventListener("mousedown", (event) => event.preventDefault());
      thumb.addEventListener("click", (event) => event.stopPropagation());
      // Encima del indicador la rueda sigue moviendo el panel.
      thumb.addEventListener("wheel", (event) => scroller.scrollBy(event.deltaX, event.deltaY), { passive: true });
      this.thumbs[axis] = thumb;
      this.layer.append(thumb);
    }
    // Junto al panel, no en el body: dentro de su dialogo y sin que el panel
    // deje de estar bajo el puntero (:hover).
    scroller.parentElement!.append(this.layer);
    this.sizes = new ResizeObserver(() => this.schedule());
    this.sizes.observe(scroller);
    for (const child of [...scroller.children].slice(0, 6)) this.sizes.observe(child);
    this.place();
  }

  schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.place();
    });
  }

  private place() {
    const el = this.scroller;
    if (!el.isConnected) return this.remove();
    const box = el.getBoundingClientRect();
    const origin = this.layer.getBoundingClientRect();
    const left = box.left - origin.left + el.clientLeft;
    const top = box.top - origin.top + el.clientTop;
    // Lo que queda fijo dentro del panel (encabezado, columna de numeros).
    const startY = parseFloat(el.style.getPropertyValue("--scrollbar-top")) || INSET;
    const startX = parseFloat(el.style.getPropertyValue("--scrollbar-left")) || INSET;
    const { overflowX, overflowY } = getComputedStyle(el);
    const both = el.scrollHeight > el.clientHeight + 1 && el.scrollWidth > el.clientWidth + 1;
    const end = INSET + (both ? CORNER : 0);
    this.tracks = { vertical: el.clientHeight - startY - end, horizontal: el.clientWidth - startX - end };
    const vertical = overflowY === "hidden" ? null : thumbGeometry(el.clientHeight, el.scrollHeight, el.scrollTop, this.tracks.vertical);
    const horizontal = overflowX === "hidden" ? null : thumbGeometry(el.clientWidth, el.scrollWidth, el.scrollLeft, this.tracks.horizontal);
    const { vertical: v, horizontal: h } = this.thumbs;
    v.hidden = !vertical;
    h.hidden = !horizontal;
    if (vertical) {
      v.style.height = `${vertical.size}px`;
      v.style.transform = `translate(${left + el.clientWidth - THICKNESS}px, ${top + startY + vertical.offset}px)`;
    }
    if (horizontal) {
      h.style.width = `${horizontal.size}px`;
      h.style.transform = `translate(${left + startX + horizontal.offset}px, ${top + el.clientHeight - THICKNESS}px)`;
    }
  }

  show(delay = SHOW_DELAY) {
    clearTimeout(this.hideTimer);
    this.hideTimer = 0;
    if (this.layer.classList.contains("shown")) return;
    if (delay === 0) {
      clearTimeout(this.showTimer);
      this.layer.classList.add("shown");
    } else if (!this.showTimer) this.showTimer = window.setTimeout(() => this.layer.classList.add("shown"), delay);
  }

  hide(delay = HIDE_DELAY) {
    if (this.dragging) return;
    clearTimeout(this.showTimer);
    this.showTimer = 0;
    clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      this.layer.classList.remove("shown");
      this.hideTimer = window.setTimeout(() => this.remove(), FADE);
    }, delay);
  }

  // Se ensancha si el puntero se queda junto al borde, no al cruzarlo.
  approach(x: number, y: number) {
    if (this.dragging) return;
    const box = this.scroller.getBoundingClientRect();
    const inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    this.widen("vertical", inside && box.right - x <= NEAR);
    this.widen("horizontal", inside && box.bottom - y <= NEAR);
  }

  private widen(axis: Axis, wide: boolean) {
    const thumb = this.thumbs[axis];
    if (thumb.dataset.next === String(wide)) return;
    thumb.dataset.next = String(wide);
    clearTimeout(this.widthTimers[axis]);
    this.widthTimers[axis] = window.setTimeout(() => thumb.classList.toggle("wide", wide), wide ? WIDEN_DELAY : NARROW_DELAY);
  }

  private drag(event: PointerEvent, axis: Axis) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const el = this.scroller;
    const thumb = this.thumbs[axis];
    const vertical = axis === "vertical";
    const start = vertical ? event.clientY : event.clientX;
    const from = vertical ? el.scrollTop : el.scrollLeft;
    const content = vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
    const range = this.tracks[axis] - (vertical ? thumb.offsetHeight : thumb.offsetWidth);
    thumb.setPointerCapture(event.pointerId);
    thumb.classList.add("wide", "held");
    this.dragging = true;

    const onMove = (move: PointerEvent) => {
      if (range <= 0) return;
      const to = from + (((vertical ? move.clientY : move.clientX) - start) / range) * content;
      if (vertical) el.scrollTop = to;
      else el.scrollLeft = to;
    };
    const onEnd = (up: PointerEvent) => {
      thumb.removeEventListener("pointermove", onMove);
      thumb.removeEventListener("pointerup", onEnd);
      thumb.removeEventListener("pointercancel", onEnd);
      thumb.classList.remove("held");
      this.dragging = false;
      thumb.dataset.next = "true";
      this.approach(up.clientX, up.clientY);
      const box = el.getBoundingClientRect();
      if (up.clientX < box.left || up.clientX > box.right || up.clientY < box.top || up.clientY > box.bottom) this.hide();
    };
    thumb.addEventListener("pointermove", onMove);
    thumb.addEventListener("pointerup", onEnd);
    thumb.addEventListener("pointercancel", onEnd);
  }

  remove() {
    cancelAnimationFrame(this.frame);
    for (const timer of [this.showTimer, this.hideTimer, this.widthTimers.vertical, this.widthTimers.horizontal]) clearTimeout(timer);
    this.sizes.disconnect();
    this.layer.remove();
    this.onremove(this);
  }
}

export function installScrollbars(): () => void {
  const rails = new Map<HTMLElement, Rail>();
  let hovered: Rail | null = null;
  let scrollKeyAt = -Infinity;

  function railOf(scroller: HTMLElement): Rail {
    const existing = rails.get(scroller);
    if (existing) return existing;
    const rail = new Rail(scroller, (gone) => {
      rails.delete(gone.scroller);
      if (hovered === gone) hovered = null;
    });
    rails.set(scroller, rail);
    return rail;
  }

  function hover(next: Rail | null) {
    if (hovered === next) return;
    hovered?.approach(-1, -1);
    hovered?.hide();
    hovered = next;
    next?.show();
  }

  function onPointerOver(event: PointerEvent) {
    if (event.pointerType === "touch" || event.buttons !== 0) return;
    const layer = event.target instanceof Element ? event.target.closest(".scroll-layer") : null;
    if (layer) return hover([...rails.values()].find((rail) => rail.layer === layer) ?? null);
    const scroller = scrollerOf(event.target);
    hover(scroller?.parentElement ? railOf(scroller) : null);
  }

  const onPointerMove = (event: PointerEvent) => hovered?.approach(event.clientX, event.clientY);
  const onLeave = () => hover(null);
  const onWheel = () => hovered?.show(0);

  function onKeydown(event: KeyboardEvent) {
    if (SCROLL_KEYS.has(event.key)) scrollKeyAt = performance.now();
  }

  // Lo que se desplaza solo (la salida de un proceso) no enciende nada.
  function onScroll(event: Event) {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    rails.get(target)?.schedule();
    if (rails.get(target) === hovered && hovered) return;
    if (performance.now() - scrollKeyAt > 300 || !target.parentElement || scrollerOf(target) !== target) return;
    const rail = railOf(target);
    rail.show(0);
    rail.hide(KEYBOARD_LINGER);
  }

  const passive = { capture: true, passive: true } as const;
  document.addEventListener("pointerover", onPointerOver, passive);
  document.addEventListener("pointermove", onPointerMove, passive);
  document.documentElement.addEventListener("pointerleave", onLeave);
  document.addEventListener("wheel", onWheel, passive);
  document.addEventListener("keydown", onKeydown, passive);
  document.addEventListener("scroll", onScroll, passive);
  window.addEventListener("blur", onLeave);

  return () => {
    document.removeEventListener("pointerover", onPointerOver, true);
    document.removeEventListener("pointermove", onPointerMove, true);
    document.documentElement.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("wheel", onWheel, true);
    document.removeEventListener("keydown", onKeydown, true);
    document.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("blur", onLeave);
    for (const rail of [...rails.values()]) rail.remove();
  };
}
