// Animaciones sutiles al cambiar lo que se ve en un mismo lugar (otra
// pestaña elegida, con el mouse o con Ctrl+Tab: el mismo camino). Con
// "reducir movimiento" no se anima.

export const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// Todo lo que se mueve frena igual: sale rapido y se asienta despacio (en CSS,
// --ease-out y --duration-move).
export const MOVE_MS = 240;
export const easeOut = (t: number) => 1 - (1 - t) ** 4;
const still = () => prefersReducedMotion() || typeof Element.prototype.animate !== "function";

// Una pieza de una fila se abre o se cierra de ancho, con sus margenes y la
// separacion: las vecinas se corren con ella en vez de saltar. `from` es el
// ancho del que parte (el boton que se vuelve campo) y `to` hasta donde puede
// crecer, si su ancho depende del espacio libre.
export function squeeze(node: Element, { from = 0, to, duration = MOVE_MS }: { from?: number; to?: number; duration?: number } = {}) {
  const style = getComputedStyle(node);
  const width = to ?? node.getBoundingClientRect().width;
  const gap = from > 0 || !node.parentElement ? 0 : parseFloat(getComputedStyle(node.parentElement).columnGap) || 0;
  const left = parseFloat(style.marginLeft) || 0;
  const right = parseFloat(style.marginRight) || 0;
  return {
    duration: still() ? 0 : duration,
    easing: easeOut,
    css: (t: number) =>
      `min-width: 0; max-width: ${from + (width - from) * t}px; margin-left: ${left * t}px; margin-right: ${right * t - gap * (1 - t)}px; overflow: hidden; opacity: ${from > 0 ? 1 : t}`,
  };
}

// Lo que se despliega hacia abajo empuja lo que sigue. Una lista larga aparece
// de una vez: medirla y recolocarla en cada cuadro costaria mas que lo que aporta.
const UNFOLD_LIMIT = 80;

export function unfold(node: Element) {
  const height = node.getBoundingClientRect().height;
  return {
    duration: still() || node.childElementCount > UNFOLD_LIMIT ? 0 : 200,
    easing: easeOut,
    css: (t: number) => `height: ${height * t}px; overflow: hidden; opacity: ${t}`,
  };
}

// La marca de la elegida viaja de una opcion a otra. Se dibuja en el ::before
// de cada opcion (styles/controls.css, tabs.css); aqui solo se anima desde
// donde estaba, aunque el viaje anterior no haya terminado.
export function glide(row: HTMLElement, selector: string) {
  const find = () => row.querySelector<HTMLElement>(selector);
  let current = find();
  let travel: Animation | undefined;

  const observer = new MutationObserver((records) => {
    const next = find();
    if (next === current) return;
    const previous = current;
    current = next;
    const isNew = records.some((record) => [...record.addedNodes].some((node) => node === next || node.contains(next)));
    if (!previous?.isConnected || !next || isNew || still()) return;
    const before = previous.getBoundingClientRect();
    const mark = getComputedStyle(previous, "::before");
    const rest = getComputedStyle(next, "::before");
    const after = next.getBoundingClientRect();
    const offset = (side: "left" | "right" | "top" | "bottom", sign: number) =>
      `${sign * (before[side] - after[side]) + (parseFloat(mark[side]) || 0)}px`;
    const start = { left: offset("left", 1), right: offset("right", -1), top: offset("top", 1), bottom: offset("bottom", -1) };
    const end = { left: rest.left, right: rest.right, top: rest.top, bottom: rest.bottom };
    travel?.cancel();
    travel = next.animate([start, end], { duration: MOVE_MS, easing: "cubic-bezier(0.23, 1, 0.32, 1)", pseudoElement: "::before" });
  });
  observer.observe(row, { subtree: true, childList: true, attributeFilter: ["class", "aria-checked", "aria-pressed", "aria-current"] });
  return {
    destroy() {
      observer.disconnect();
      travel?.cancel();
    },
  };
}

// La pestaña nueva se abre paso y la que se cierra devuelve su espacio: las
// vecinas acompañan.
export function tabEnter(node: Element) {
  return squeeze(node, { duration: 200 });
}

export function tabExit(node: Element) {
  const width = node.getBoundingClientRect().width;
  const style = getComputedStyle(node);
  const parent = node.parentElement;
  const gap = parent ? parseFloat(getComputedStyle(parent).columnGap) || 0 : 0;
  const left = parseFloat(style.paddingLeft) || 0;
  const right = parseFloat(style.paddingRight) || 0;
  const border = (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
  // La fila deja de buscar esta pestaña como activa durante su salida.
  node.setAttribute("data-tab-closing", "");
  return {
    duration: still() ? 0 : 200,
    easing: easeOut,
    // El hueco y sus margenes se cierran junto con la pestaña: antes solo
    // desaparecia el dibujo y las vecinas saltaban al retirar el nodo.
    css: (t: number) => `opacity: ${t}; min-width: 0; width: ${Math.max(border, width * t)}px; max-width: ${Math.max(border, width * t)}px; flex: 0 0 auto; padding-left: ${left * t}px; padding-right: ${right * t}px; margin-right: ${-(gap + border) * (1 - t)}px; overflow: hidden; pointer-events: none`,
  };
}

// Lo nuevo entra con un fundido corto desde casi visible: se nota el cambio
// sin que parpadee.
export function softSwap(elements: Iterable<Element>): void {
  if (prefersReducedMotion()) return;
  for (const element of elements) {
    element.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 150, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" });
  }
}
