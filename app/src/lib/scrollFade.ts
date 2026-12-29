// Lo que sigue mas alla del borde se desvanece en vez de cortarse: se ve que
// hay algo detras. Solo del lado donde queda contenido.
//
// scrollFade enmascara la propia lista. edgeFade pone velos del color del
// fondo sobre los bordes: no toca lo que se desplaza, para superficies grandes
// (cuadricula, editor, reporte), y es mas corto. Estilos en scrollbars.css.

type Side = "top" | "bottom" | "left" | "right";

// Alto del velo (--edge-fade). Quien lleva algo a la vista con el teclado lo
// deja a esta distancia del borde.
export const EDGE_FADE = 18;

function watch(node: HTMLElement, show: (side: Side, more: boolean) => void) {
  const update = () => {
    const { scrollTop, scrollLeft, clientHeight, clientWidth, scrollHeight, scrollWidth } = node;
    show("top", scrollTop > 1);
    show("bottom", scrollTop + clientHeight < scrollHeight - 1);
    show("left", scrollLeft > 1);
    show("right", scrollLeft + clientWidth < scrollWidth - 1);
  };
  // El contenido cambia de tamaño (ramas del arbol) o de elementos.
  const sizes = new ResizeObserver(update);
  const observeChildren = () => {
    sizes.disconnect();
    sizes.observe(node);
    for (const child of node.children) sizes.observe(child);
  };
  const children = new MutationObserver(observeChildren);
  children.observe(node, { childList: true });
  observeChildren();
  // La primera medida la da el ResizeObserver, antes de pintar: hacerla aqui
  // obligaria a calcular el layout de toda la ventana a mitad de un montaje.
  node.addEventListener("scroll", update, { passive: true });
  return () => {
    sizes.disconnect();
    children.disconnect();
    node.removeEventListener("scroll", update);
  };
}

export function scrollFade(node: HTMLElement) {
  node.classList.add("scroll-fade");
  const destroy = watch(node, (side, more) => node.classList.toggle(`fade-${side}`, more));
  return { destroy };
}

export function edgeFade(node: HTMLElement, sides: Side[] = ["top", "bottom"]) {
  const veils = new Map(
    sides.map((side) => {
      const veil = document.createElement("div");
      veil.className = `edge-fade ${side}`;
      veil.setAttribute("aria-hidden", "true");
      node.parentElement?.append(veil);
      return [side, veil] as const;
    }),
  );
  const stop = watch(node, (side, more) => veils.get(side)?.classList.toggle("shown", more));
  return {
    destroy() {
      stop();
      for (const veil of veils.values()) veil.remove();
    },
  };
}
