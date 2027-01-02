import { registerCommands } from "$lib/workspace/commands";

// Cada zona recuerda su ultimo elemento enfocado.
export type Zone = "explorer" | "files" | "editor" | "results";

interface ZoneEntry {
  element: HTMLElement;
  // Enfoca la zona cuando no hay un foco anterior que recuperar.
  focusDefault?: (zone: HTMLElement) => boolean | void;
}

const zones = new Map<Zone, ZoneEntry>();
const lastFocused = new Map<Zone, HTMLElement>();

// Abre el sidebar si esta plegado (lo registra el layout).
let revealSidebar: (() => Promise<void> | void) | null = null;

export function setSidebarRevealer(reveal: (() => Promise<void> | void) | null): void {
  revealSidebar = reveal;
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
  // A una zona se vuelve a su contenido, no al ultimo boton de sus barras.
  if (target && !target.closest("[data-no-zone-focus], [role='toolbar'], [role='tablist'], .tab-strip")) lastFocused.set(zone, target);
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex="0"], .cm-content, [role="grid"]';

function isUsable(element: HTMLElement | undefined, zone: HTMLElement): element is HTMLElement {
  return !!element && element.isConnected && zone.contains(element) &&
    !element.matches(":disabled") && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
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

// El destello de haber llegado.
function flash(element: HTMLElement) {
  if (marked !== element) marked?.classList.remove("zone-current", "zone-fading");
  marked = element;
  element.classList.remove("zone-fading");
  element.classList.add("zone-current");
  scheduleFade();
  element.classList.remove("zone-flash");
  // Reinicia la animacion aunque se vuelva a la misma zona enseguida.
  void element.offsetWidth;
  element.classList.add("zone-flash");
  clearTimeout(flashTimers.get(element));
  flashTimers.set(
    element,
    setTimeout(() => element.classList.remove("zone-flash"), 600),
  );
}

function clearMark() {
  if (fadeTimer) clearTimeout(fadeTimer);
  fadeTimer = null;
  marked?.classList.remove("zone-current", "zone-fading");
  marked = null;
}

// `marks`: con el destello de haber llegado.
export async function focusZone(zone: Zone, marks = true): Promise<boolean> {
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
  if (marks) flash(entry.element);
  return true;
}

// --- Recorrer las piezas -----------------------------------------------------

// F6 pasa por todo lo que esta a la vista: cada zona, cada grupo de un mosaico y el panel del agente.
const PART = "[data-focus-zone], [data-focus-part]";
const TILE = "[data-tile-id]";
// Lo que se usa de una pieza, antes que los botones de su fila.
const CONTENT = '.cm-content, [role="grid"], [data-terminal] textarea, [data-surface]';
const inSight = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";

// Lo ultimo usado en lo que no es una zona.
const lastInPart = new WeakMap<Element, HTMLElement>();

function parts(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(PART)].filter(inSight).flatMap((part) => {
    const tiles = [...part.querySelectorAll<HTMLElement>(TILE)].filter((tile) => inSight(tile) && !tile.querySelector(TILE));
    return tiles.length > 1 ? tiles : [part];
  });
}

async function focusPart(part: HTMLElement): Promise<boolean> {
  const zone = part.dataset.focusZone as Zone | undefined;
  if (zone) return focusZone(zone);
  const content = [...part.querySelectorAll<HTMLElement>(CONTENT)].find(inSight);
  const before = lastInPart.get(part);
  const target = content ?? (isUsable(before, part) ? before : undefined) ?? [...part.querySelectorAll<HTMLElement>(FOCUSABLE)].find((element) => isUsable(element, part));
  target?.focus({ preventScroll: true });
  if (!part.contains(document.activeElement)) return false;
  flash(part);
  return true;
}

export async function stepPart(step: 1 | -1): Promise<void> {
  const all = parts();
  if (all.length === 0) return;
  const active = document.activeElement;
  let at = all.findIndex((part) => part.contains(active));
  if (at < 0) at = all.findIndex((part) => (part.closest<HTMLElement>("[data-focus-zone]")?.dataset.focusZone ?? "") === recentZone);
  // Una pieza sin nada que enfocar se salta.
  for (let tries = 0; tries < all.length; tries++) {
    at = (at + step + all.length) % all.length;
    if (await focusPart(all[at])) return;
  }
}

// --- El foco no se pierde ----------------------------------------------------

// Al cerrarse o borrarse lo que tenia el foco, el navegador lo deja en el body y
// las teclas no llegan a nadie: vuelve a la zona en la que se estaba.
const lost = () => zones.size > 0 && (!document.activeElement || document.activeElement === document.body);

export function recoverFocus(): void {
  if (!lost() || document.querySelector("dialog[open]")) return;
  const zone = recentZone && zones.get(recentZone)?.element.getClientRects().length ? recentZone : "editor";
  void focusZone(zone, false);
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

const MODIFIERS = new Set(["Control", "Shift", "Alt", "AltGraph", "Meta", "CapsLock"]);

let installed = false;

export function installFocusZones(isBlocked: () => boolean): () => void {
  if (installed) return () => {};
  installed = true;

  const unregister = registerCommands("global", {
    "focus-editor": () => void focusZone("editor"),
    "focus-results": () => void focusZone("results"),
    "next-part": () => void stepPart(1),
    "previous-part": () => void stepPart(-1),
  });

  // La tecla que llega sin foco no se pierde: se da a quien lo recupera.
  function onLostKey(event: KeyboardEvent) {
    if (!event.isTrusted || event.ctrlKey || event.altKey || event.metaKey || MODIFIERS.has(event.key) || !lost() || isBlocked()) return;
    recoverFocus();
    const active = document.activeElement;
    // Una letra la escribe el navegador en lo que ya tiene el foco.
    if (!active || active === document.body || (event.key.length === 1 && active.matches("input, textarea, [contenteditable='true']"))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key !== "Tab") active.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, code: event.code, shiftKey: event.shiftKey, bubbles: true, cancelable: true }));
  }

  // Cerrar un dialogo devuelve el foco a quien lo abrio, que puede ya no estar.
  const onDialogClose = () => void requestAnimationFrame(recoverFocus);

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
    const part = zone ? null : (event.target as Element).closest("[data-focus-part]");
    if (part) lastInPart.set(part, event.target as HTMLElement);
  }

  function onPointerDown(event: PointerEvent) {
    clearMark();
    const zone = zoneOf(event.target);
    if (zone) rememberFocus(zone, (event.target as Element).closest<HTMLElement>(FOCUSABLE));
  }

  window.addEventListener("keydown", onLostKey, true);
  document.addEventListener("close", onDialogClose, true);
  window.addEventListener("keydown", onEscape);
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("pointerdown", onPointerDown, true);
  return () => {
    installed = false;
    unregister();
    clearMark();
    window.removeEventListener("keydown", onLostKey, true);
    document.removeEventListener("close", onDialogClose, true);
    window.removeEventListener("keydown", onEscape);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("pointerdown", onPointerDown, true);
  };
}
