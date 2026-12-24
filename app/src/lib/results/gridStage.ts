// Filas y columnas que viajan de su sitio anterior al nuevo. No se mueve la
// tabla: encima del cuerpo ya cambiado se pone una copia de lo que se ve, en
// tiras, y se mueven las tiras. Son unas decenas de elementos, solo con
// transform y opacidad, y al terminar (o si el usuario toca la grilla) se quita.

export interface Strip {
  // Una <table> por trozo, con su posicion dentro de la tira.
  tables: { html: string; left: number; width: number }[];
  top: number;
  left: number;
  width: number;
  height: number;
  // De donde viene, respecto de donde queda. Sin el, aparece en su sitio.
  from?: { x: number; y: number };
  // A donde se va: es de las que dejan de verse.
  to?: { x: number; y: number };
  // Cuanto espera antes de moverse.
  delay?: number;
  // Se atenua en el camino: deja leer a las que se cruzan con ella.
  dim?: boolean;
  // Pasa por encima de las demas.
  lifted?: boolean;
  // El hueco que se abre para una columna nueva.
  fresh?: boolean;
}

export const TRAVEL_MS = 380;
const APPEAR_MS = 180;
// Lo que ya esta en pantalla y se mueve: arranca y frena.
const TRAVEL = "cubic-bezier(0.5, 0, 0.2, 1)";

const shift = ({ x, y }: { x: number; y: number }) => `translate(${x}px, ${y}px)`;

export const travel = (element: HTMLElement, x: number, y = 0, delay = 0): Animation =>
  element.animate([{ transform: shift({ x, y }) }, { transform: "none" }], { duration: TRAVEL_MS, delay, easing: TRAVEL, fill: "backwards" });

function build({ tables, top, left, width, height, lifted, fresh }: Strip): HTMLElement {
  const element = document.createElement("div");
  element.className = `grid-strip${lifted ? " lifted" : ""}${fresh ? " fresh" : ""}`;
  Object.assign(element.style, { top: `${top}px`, left: `${left}px`, width: `${width}px`, height: `${height}px` });
  element.innerHTML = tables.map(({ html }) => html).join("");
  [...element.children].forEach((table, index) =>
    Object.assign((table as HTMLElement).style, { position: "absolute", top: "0", left: `${tables[index].left}px`, width: `${tables[index].width}px` }),
  );
  return element;
}

function move(element: HTMLElement, { from, to, delay, dim }: Strip): Animation | null {
  if (to) return element.animate([{ transform: "none", opacity: 1 }, { transform: shift(to), opacity: 0 }], { duration: TRAVEL_MS, easing: TRAVEL, fill: "forwards" });
  if (!from) return element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: APPEAR_MS, delay: TRAVEL_MS * 0.6, easing: "ease-out", fill: "backwards" });
  if (dim) element.animate([{ opacity: 1 }, { opacity: 0.3, offset: 0.25 }, { opacity: 0.3, offset: 0.7 }, { opacity: 1 }], { duration: TRAVEL_MS, delay });
  return from.x || from.y ? travel(element, from.x, from.y, delay) : null;
}

// Sin movimiento no hay nada que montar: la copia taparia la grilla para nada.
export const moves = (strips: readonly Strip[]) => strips.some(({ from, to }) => to || (from && (from.x || from.y)));

export function playStage(host: HTMLElement, frame: { top: number; width: number; height: number }, strips: readonly Strip[], along: readonly Animation[] = []) {
  const stage = document.createElement("div");
  stage.className = "grid-stage";
  stage.inert = true;
  stage.setAttribute("aria-hidden", "true");
  Object.assign(stage.style, { top: `${frame.top}px`, width: `${frame.width}px`, height: `${frame.height}px` });
  const elements = strips.map(build);
  stage.append(...elements);
  host.append(stage);
  const running = [...along, ...elements.flatMap((element, index) => move(element, strips[index]) ?? [])];
  return {
    // Resuelve tambien si se corta.
    done: Promise.allSettled(running.map((animation) => animation.finished)),
    remove() {
      stage.remove();
      for (const animation of running) animation.cancel();
    },
  };
}
