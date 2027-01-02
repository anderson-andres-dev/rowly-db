import { registerCommand } from "$lib/workspace/commands";

// Cada zona recuerda su ultimo elemento enfocado.
export type Zone = "explorer" | "files" | "editor" | "results";
export type Direction = "left" | "right" | "up" | "down";

interface ZoneEntry {
  element: HTMLElement;
  // Enfoca la zona cuando no hay un foco anterior que recuperar.
  focusDefault?: (zone: HTMLElement) => boolean | void;
}

const zones = new Map<Zone, ZoneEntry>();
const lastFocused = new Map<Zone, HTMLElement>();

// Ultima zona usada de cada lado: ir a la izquierda desde el editor vuelve
// al explorador o a los archivos, segun donde se estuvo.
let lastLeft: Zone = "explorer";
let lastRight: Zone = "editor";

// Abre el sidebar si esta plegado (lo registra el layout).
let revealSidebar: (() => Promise<void> | void) | null = null;

export function setSidebarRevealer(reveal: (() => Promise<void> | void) | null): void {
  revealSidebar = reveal;
}

// Zona vecina en una direccion. `leftZone`/`rightZone`: la ultima usada de
// cada lado, a la que se vuelve al cruzar. En los bordes da la vuelta: asi
// se recorren todas las zonas.
export function neighborZone(from: Zone, direction: Direction, leftZone: Zone, rightZone: Zone): Zone {
  const left = from === "explorer" || from === "files";
  if (direction === "left" || direction === "right") return left ? rightZone : leftZone;
  if (left) return from === "explorer" ? "files" : "explorer";
  return from === "editor" ? "results" : "editor";
}

export function zoneOf(node: EventTarget | null): Zone | null {
  if (!(node instanceof Element)) return null;
  const element = node.closest<HTMLElement>("[data-focus-zone]");
  return (element?.dataset.focusZone as Zone | undefined) ?? null;
}

// La deciden el foco real y el clic, nunca el mouse encima. El clic cuenta
// porque WebKit no enfoca un boton al pulsarlo.
let recentZone: Zone | null = null;

export const currentZone = (): Zone | null => recentZone;

function rememberFocus(zone: Zone, target: HTMLElement | null) {
  recentZone = zone;
  if (zone === "explorer" || zone === "files") lastLeft = zone;
  else lastRight = zone;
  // Lo marcado con data-no-zone-focus (la pestaña Terminal, que tiene su
  // atajo) no es a donde se vuelve al llegar a la zona.
  if (target && !target.closest("[data-no-zone-focus]")) lastFocused.set(zone, target);
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex="0"], .cm-content, [role="grid"]';

function isUsable(element: HTMLElement | undefined, zone: HTMLElement): element is HTMLElement {
  return !!element && element.isConnected && zone.contains(element) &&
    !element.matches(":disabled") && element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
}

// Indica la llegada por teclado a otra zona.
let marked: HTMLElement | null = null;
let fadeTimer: ReturnType<typeof setTimeout> | null = null;

const MARK_LINGER_MS = 1000;

function scheduleFade() {
  if (fadeTimer) clearTimeout(fadeTimer);
  fadeTimer = setTimeout(() => {
    fadeTimer = null;
    marked?.classList.add("zone-fading");
  }, MARK_LINGER_MS);
}

// El que quita el destello de cada zona: uno por zona, para que el de un
// destello anterior no borre uno nuevo apenas empieza (volver a una zona
// antes de los 600 ms dejaba la llegada sin animacion).
const flashTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

// "zone-flash" al llegar; "zone-nudge", mas suave y corto, cuando no hay
// zona en esa direccion: la tecla llego y se sigue en el mismo lugar.
function flash(element: HTMLElement, kind: "zone-flash" | "zone-nudge" = "zone-flash") {
  if (marked !== element) marked?.classList.remove("zone-current", "zone-fading");
  marked = element;
  element.classList.remove("zone-fading");
  element.classList.add("zone-current");
  scheduleFade();
  element.classList.remove("zone-flash", "zone-nudge");
  // Reinicia la animacion aunque se vuelva a la misma zona enseguida.
  void element.offsetWidth;
  element.classList.add(kind);
  clearTimeout(flashTimers.get(element));
  flashTimers.set(
    element,
    setTimeout(() => element.classList.remove(kind), 600),
  );
}

function clearMark() {
  if (fadeTimer) clearTimeout(fadeTimer);
  fadeTimer = null;
  marked?.classList.remove("zone-current", "zone-fading");
  marked = null;
}

export async function focusZone(zone: Zone): Promise<boolean> {
  if ((zone === "explorer" || zone === "files") && !zones.get(zone)?.element.getClientRects().length) {
    await revealSidebar?.();
  }
  const entry = zones.get(zone);
  if (!entry || entry.element.getClientRects().length === 0) return false;

  // La zona misma no es un lugar al que volver: se enfoca entera solo cuando
  // no tiene otra cosa (la seccion de abajo sin resultado); al volver, va a
  // lo que tenga ahora (el grid, la terminal).
  const previous = lastFocused.get(zone);
  if (previous !== entry.element && isUsable(previous, entry.element)) {
    previous.focus({ preventScroll: true });
  }
  const restored = previous !== entry.element && document.activeElement === previous;
  if (!restored && !entry.focusDefault?.(entry.element)) {
    const fallback = [...entry.element.querySelectorAll<HTMLElement>(FOCUSABLE)].find((element) => isUsable(element, entry.element));
    fallback?.focus({ preventScroll: true });
  }
  // Una zona sin nada que enfocar (el panel de archivos plegado) no cuenta:
  // marcarla dejaba el foco en una y la zona activa en otra, y las flechas
  // siguientes salian de la equivocada.
  if (!entry.element.contains(document.activeElement)) return false;
  flash(entry.element);
  return true;
}

// La otra zona de la misma columna: si la ultima usada de un lado no esta,
// se cruza a la que haya.
const SAME_COLUMN: Record<Zone, Zone> = { explorer: "files", files: "explorer", editor: "results", results: "editor" };

// Una zona con varias piezas lado a lado (los mosaicos del editor o del
// resultado) se recorre por dentro antes de saltar a la vecina: su
// navegador enfoca la pieza de esa direccion y la devuelve, o null en el
// borde. Moverse entre piezas no marca nada: la barra del mosaico enfocado
// ya lo dice, y la marca de la zona se quita.
type ZoneNavigator = (direction: Direction) => HTMLElement | null;
const navigators = new Map<Zone, ZoneNavigator>();

export function setZoneNavigator(zone: Zone, navigator: ZoneNavigator): () => void {
  navigators.set(zone, navigator);
  return () => {
    if (navigators.get(zone) === navigator) navigators.delete(zone);
  };
}

export function moveFocus(direction: Direction): void {
  const from = zoneOf(document.activeElement) ?? recentZone ?? "editor";
  if (navigators.get(from)?.(direction)) {
    clearMark();
    return;
  }
  const target = neighborZone(from, direction, lastLeft, lastRight);
  const crossing = direction === "left" || direction === "right";
  const stay = () => {
    const element = zones.get(from)?.element;
    if (element) flash(element, "zone-nudge");
  };
  void focusZone(target).then((moved) => {
    if (moved) return;
    if (!crossing) return stay();
    void focusZone(SAME_COLUMN[target]).then((crossed) => crossed || stay());
  });
}

// Accion para marcar un contenedor como zona.
export function focusZoneAction(node: HTMLElement, params: { zone: Zone; focusDefault?: (zone: HTMLElement) => boolean | void }) {
  // La capa del destello se ubica respecto de la zona: el position:relative
  // lo pone controls.css por este atributo, no un estilo en linea (el panel
  // del editor reescribe su style al mover el divisor y lo borraba).
  node.dataset.focusZone = params.zone;
  zones.set(params.zone, { element: node, focusDefault: params.focusDefault });
  return {
    update(next: { zone: Zone; focusDefault?: (zone: HTMLElement) => boolean | void }) {
      node.dataset.focusZone = next.zone;
      zones.set(next.zone, { element: node, focusDefault: next.focusDefault });
    },
    destroy() {
      if (zones.get(params.zone)?.element === node) zones.delete(params.zone);
    },
  };
}

// --- Teclado ---------------------------------------------------------------

// Cada direccion es un comando (lib/workspace/commands.ts); la tecla la pone
// el despachador (keybindings.ts).
const DIRECTION_COMMANDS: Record<string, Direction> = {
  "focus-zone-left": "left",
  "focus-zone-right": "right",
  "focus-zone-up": "up",
  "focus-zone-down": "down",
};

let installed = false;

export function installFocusZones(isBlocked: () => boolean): () => void {
  if (installed) return () => {};
  installed = true;

  const unregisterDirections = Object.entries(DIRECTION_COMMANDS).map(([id, direction]) =>
    registerCommand(id, "global", () => moveFocus(direction)),
  );

  const unregisterJumps = (["explorer", "editor", "results"] as const).map((zone) =>
    registerCommand(`focus-${zone}`, "global", () => { void focusZone(zone); }),
  );

  // Esc desde el explorador, los archivos o el resultado vuelve al editor,
  // al punto exacto donde estaba el cursor. Va en burbuja: si la zona usa
  // Esc para algo propio (cerrar una busqueda, cancelar una edicion), gana.
  function onEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented || isBlocked()) return;
    const zone = zoneOf(event.target);
    if (!zone || zone === "editor") return;
    if ((event.target as Element).closest("input, textarea, [contenteditable='true'], [role='menu'], [role='listbox'], [data-terminal]")) return;
    event.preventDefault();
    void focusZone("editor");
  }

  function onFocusIn(event: FocusEvent) {
    const zone = zoneOf(event.target);
    if (zone) rememberFocus(zone, event.target as HTMLElement);
  }

  function onPointerDown(event: PointerEvent) {
    clearMark();
    const zone = zoneOf(event.target);
    if (zone) rememberFocus(zone, (event.target as Element).closest<HTMLElement>(FOCUSABLE));
  }

  window.addEventListener("keydown", onEscape);
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("pointerdown", onPointerDown, true);
  return () => {
    installed = false;
    unregisterDirections.forEach((unregister) => unregister());
    unregisterJumps.forEach((unregister) => unregister());
    clearMark();
    window.removeEventListener("keydown", onEscape);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("pointerdown", onPointerDown, true);
  };
}
