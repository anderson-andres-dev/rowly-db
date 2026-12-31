import { get } from "svelte/store";
import { t } from "$lib/i18n";
import { onPointerAway } from "$lib/pointerAway";
import { shortcutKeyParts } from "$lib/stores/shortcuts";

// Tooltip propio de la app: el unico que se usa. El `title` nativo sale con
// el estilo del sistema (distinto en cada motor) y tarda; este se ve igual
// en todos lados, con el atajo aparte en tono secundario.
//
//   <button use:tooltip={$t("x")}>                     solo texto
//   <button use:tooltip={{ label, shortcut: "Ctrl+F" }}> texto + atajo
//   <button use:tooltip={{ label, focus: false }}>     solo con el mouse
//
// Un texto que termina en "(Ctrl+X)" muestra ese atajo como atajo. Sin
// texto (null / undefined / "") no hay tooltip. Sale abajo del elemento, o
// arriba si abajo no entra (placement: "above" lo prefiere arriba). Un solo
// elemento compartido; va en la capa superior (popover) para quedar encima
// de los modales. Con un menu abierto, lo de afuera no muestra el suyo: lo
// taparia. placement: "beside" sale al costado del menu, sin cubrir sus filas.
//
// Si solo repetiria el texto que el elemento ya muestra entero, no sale: asi
// cada llamada puede pedirlo sin preguntarse si el texto entra.
// heading: la etiqueta es el titulo y `note` lo que hay debajo.

type Placement = "below" | "above" | "beside";

export type TooltipParams =
  | string
  | null
  | undefined
  // focus: false, solo al pasar el mouse: las filas de un arbol, que se
  // recorren con las flechas y ya muestran su nombre.
  // detail: lo que matiza la etiqueta (el tipo de una columna). was: el valor
  // anterior de un cambio, tachado antes del nuevo. note: una linea aparte.
  | {
      label: string | null | undefined;
      shortcut?: string;
      detail?: string;
      was?: string;
      note?: string;
      heading?: boolean;
      placement?: Placement;
      focus?: boolean;
      // Solo si el texto no entra: entero ya se lee en su lugar.
      whenCut?: boolean;
    };

const SHOW_DELAY_MS = 350;
const GAP_PX = 6;
const EDGE_PX = 8;
const MENU = ".ui-menu:not([role=tooltip])";

let element: HTMLDivElement | null = null;
let wasSpan: HTMLElement;
let labelSpan: HTMLSpanElement;
let detailSpan: HTMLSpanElement;
let shortcutSpan: HTMLSpanElement;
let noteSpan: HTMLSpanElement;
let timer: ReturnType<typeof setTimeout> | null = null;
let owner: HTMLElement | null = null;

const supportsPopover = typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype;

// Un solo escucha para toda la app, haya los tooltips que haya.
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  // Al escribir estorba, aunque el puntero siga encima de su dueño; al
  // desplazar o cambiar la ventana queda lejos de el.
  window.addEventListener("keydown", () => hide(), true);
  window.addEventListener("scroll", () => hide(), true);
  window.addEventListener("resize", () => hide());
  onPointerAway(() => hide());
}

function ensureElement(): HTMLDivElement {
  if (element) return element;
  element = document.createElement("div");
  element.className = "app-tooltip";
  element.setAttribute("role", "tooltip");
  if (supportsPopover) element.setAttribute("popover", "manual");
  const part = (name: string, tag = "span") => {
    const span = document.createElement(tag);
    span.className = `app-tooltip-${name}`;
    return span;
  };
  wasSpan = part("was", "del");
  labelSpan = part("label");
  detailSpan = part("detail");
  shortcutSpan = part("shortcut");
  noteSpan = part("note");
  element.append(wasSpan, labelSpan, detailSpan, shortcutSpan, noteSpan);
  document.body.append(element);

  return element;
}

interface Resolved {
  label: string;
  shortcut: string;
  detail: string;
  was: string;
  note: string;
  heading: boolean;
  placement: Placement;
}

// Atajo al final del texto: "(Shift+Enter)", "(Alt+N)", "(Ctrl+Z)".
const TRAILING_SHORTCUT = /^(.*\S)\s+\(((?:[A-Za-z0-9]+\+)+[A-Za-z0-9]+|F\d{1,2})\)$/;

function resolve(params: TooltipParams): Resolved | null {
  if (!params) return null;
  const raw: Exclude<TooltipParams, string | null | undefined> = typeof params === "string" ? { label: params } : params;
  if (!raw.label) return null;
  let label = raw.label;
  let shortcut = typeof params === "string" ? "" : (params.shortcut ?? "");
  if (!shortcut) {
    const match = label.match(TRAILING_SHORTCUT);
    if (match) [, label, shortcut] = match;
  }
  return {
    label,
    shortcut: prettyShortcut(shortcut),
    detail: raw.detail ?? "",
    was: raw.was ?? "",
    note: raw.note ?? "",
    heading: raw.heading === true,
    placement: typeof params === "string" ? "below" : (params.placement ?? "below"),
  };
}

function prettyShortcut(keys: string): string {
  if (!keys) return "";
  return shortcutKeyParts(keys)
    .map((key) => (key === "Insert" ? get(t)("results.key.insert") : key))
    .join("+");
}

function place(anchor: HTMLElement, tip: HTMLDivElement, placement: Placement) {
  const rect = anchor.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  if (placement === "beside") {
    const side = (anchor.closest(MENU) ?? anchor).getBoundingClientRect();
    const right = side.right + GAP_PX;
    const left = right + width <= window.innerWidth - EDGE_PX ? right : side.left - GAP_PX - width;
    if (left >= EDGE_PX) {
      const top = Math.min(Math.max(rect.top + rect.height / 2 - height / 2, EDGE_PX), window.innerHeight - EDGE_PX - height);
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
      return;
    }
  }
  const fitsBelow = rect.bottom + GAP_PX + height <= window.innerHeight - EDGE_PX;
  const fitsAbove = rect.top - GAP_PX - height >= EDGE_PX;
  const above = placement === "above" ? fitsAbove || !fitsBelow : !fitsBelow && fitsAbove;
  const top = above ? rect.top - GAP_PX - height : rect.bottom + GAP_PX;
  const center = rect.left + rect.width / 2;
  const left = Math.min(Math.max(center - width / 2, EDGE_PX), window.innerWidth - EDGE_PX - width);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function show(anchor: HTMLElement, resolved: Resolved) {
  const menu = [...document.querySelectorAll(MENU)].at(-1);
  if (menu && !menu.contains(anchor)) return;
  const tip = ensureElement();
  owner = anchor;
  labelSpan.textContent = resolved.label;
  for (const [span, text] of [
    [wasSpan, resolved.was],
    [detailSpan, resolved.detail],
    [shortcutSpan, resolved.shortcut],
    [noteSpan, resolved.note],
  ] as const) {
    span.textContent = text;
    span.hidden = text === "";
  }
  tip.classList.toggle("change", resolved.was !== "");
  tip.classList.toggle("heading", resolved.heading && resolved.note !== "");
  if (supportsPopover) {
    // Volver a abrirlo lo pone al final de la capa superior: encima de un
    // modal abierto despues.
    if (tip.matches(":popover-open")) tip.hidePopover();
    tip.showPopover();
  }
  tip.classList.add("visible");
  place(anchor, tip, resolved.placement);
}

function hide(anchor?: HTMLElement) {
  if (timer) clearTimeout(timer);
  timer = null;
  if (anchor && owner !== anchor) return;
  owner = null;
  if (!element) return;
  element.classList.remove("visible");
  if (supportsPopover && element.matches(":popover-open")) element.hidePopover();
}

// El mismo tooltip, pedido a mano: para lo que no pasa por Svelte (las
// celdas del grid se arman como HTML, ver DataGrid.svelte). Sale con la
// misma demora; `hideTooltipFor` lo quita si es de ese elemento.
export function scheduleTooltipFor(anchor: HTMLElement, params: TooltipParams) {
  const resolved = resolve(params);
  if (!resolved || repeats(anchor, resolved)) return;
  listen();
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    if (anchor.isConnected) show(anchor, resolved);
  }, SHOW_DELAY_MS);
}

export function hideTooltipFor(anchor: HTMLElement) {
  hide(anchor);
}

const showsOnFocus = (params: TooltipParams) => typeof params !== "object" || params === null || params.focus !== false;

// Lo que es solo para lectores de pantalla mide un pixel: no cuenta.
const isCut = (node: HTMLElement) =>
  [node, ...node.querySelectorAll<HTMLElement>(":not(.sr-only)")].some((part) => part.scrollWidth > part.clientWidth + 1);

// Nada que agregar: lo mismo que ya se lee en el elemento.
const repeats = (node: HTMLElement, { label, shortcut, detail, was, note }: Resolved) =>
  !shortcut && !detail && !was && !note && node.textContent?.trim() === label.trim() && !isCut(node);

export function tooltip(node: HTMLElement, params: TooltipParams) {
  let resolved = resolve(params);
  let onFocusToo = showsOnFocus(params);
  const onlyCut = (value: TooltipParams) => typeof value === "object" && value?.whenCut === true;
  let whenCut = onlyCut(params);
  let ownAriaLabel = false;

  // Un boton de solo icono se quedaba sin nombre accesible al quitar el
  // title: el tooltip se lo da si no tiene uno propio.
  function syncAriaLabel() {
    const needsName = !node.hasAttribute("aria-label") || ownAriaLabel;
    const hasText = (node.textContent ?? "").trim() !== "";
    if (resolved && needsName && !hasText && node.tagName === "BUTTON") {
      node.setAttribute("aria-label", resolved.label);
      ownAriaLabel = true;
    } else if (ownAriaLabel && !resolved) {
      node.removeAttribute("aria-label");
      ownAriaLabel = false;
    }
  }

  function schedule() {
    if (!resolved || (whenCut && !isCut(node)) || repeats(node, resolved)) return;
    const current = resolved;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => show(node, current), SHOW_DELAY_MS);
  }

  function onFocus() {
    if (onFocusToo && node.matches(":focus-visible")) schedule();
  }

  function onLeave() {
    hide(node);
  }

  syncAriaLabel();
  node.addEventListener("pointerenter", schedule);
  node.addEventListener("pointerleave", onLeave);
  node.addEventListener("focus", onFocus);
  node.addEventListener("blur", onLeave);
  node.addEventListener("pointerdown", onLeave);
  node.addEventListener("keydown", onLeave);
  listen();

  return {
    update(next: TooltipParams) {
      resolved = resolve(next);
      onFocusToo = showsOnFocus(next);
      whenCut = onlyCut(next);
      syncAriaLabel();
      if (owner === node) {
        if (resolved) show(node, resolved);
        else hide(node);
      }
    },
    destroy() {
      hide(node);
      node.removeEventListener("pointerenter", schedule);
      node.removeEventListener("pointerleave", onLeave);
      node.removeEventListener("focus", onFocus);
      node.removeEventListener("blur", onLeave);
      node.removeEventListener("pointerdown", onLeave);
      node.removeEventListener("keydown", onLeave);
    },
  };
}
