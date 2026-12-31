// Teclado de los menus hechos a mano (.ui-menu con su propia lista), igual que
// en ContextMenu: al abrir, el foco va al elegido o al primero; flechas, Inicio
// y Fin recorren, y Esc o Tab cierran y devuelven el foco a quien lo abrio.
const ITEMS = "button:not(:disabled), input:not(:disabled)";

// Con que se esta manejando la app. Abierto con el teclado, un menu entra con
// su primera opcion marcada; con el raton, sin ninguna: la marca sigue al puntero.
let keyboard = true;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", () => (keyboard = true), true);
  window.addEventListener("pointerdown", () => (keyboard = false), true);
}

// Foco de un menu recien abierto, y una sola marca mientras esta abierto: la
// opcion bajo el puntero toma el foco, y las flechas siguen desde ahi.
export function menuFocus(menu: HTMLElement, first: HTMLElement | null | undefined): () => void {
  menu.tabIndex = -1;
  (keyboard && first ? first : menu).focus({ preventScroll: true });

  // Quien esta escribiendo en un campo del menu no lo pierde por mover el raton.
  const typing = () => document.activeElement instanceof HTMLInputElement && menu.contains(document.activeElement);
  function onMove(event: PointerEvent) {
    const item = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    if (item && !item.disabled && item !== document.activeElement && !typing()) item.focus({ preventScroll: true });
  }
  const onLeave = () => {
    if (menu.contains(document.activeElement) && !typing()) menu.focus({ preventScroll: true });
  };

  menu.addEventListener("pointermove", onMove);
  menu.addEventListener("pointerleave", onLeave);
  return () => {
    menu.removeEventListener("pointermove", onMove);
    menu.removeEventListener("pointerleave", onLeave);
  };
}

export interface MenuKeys {
  // Quien lo abrio: a el vuelve el foco.
  opener: HTMLElement | null | undefined;
  onclose: () => void;
}

export function menuKeys(menu: HTMLElement, options: MenuKeys) {
  let current = options;
  const items = () => [...menu.querySelectorAll<HTMLElement>(ITEMS)];
  const release = menuFocus(menu, menu.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled)') ?? items()[0]);

  function onKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === "Escape" || event.key === "Tab") {
      // Tab sigue su recorrido desde quien lo abrio. Esc cierra el menu y no el
      // dialogo que lo contiene.
      if (event.key === "Escape") event.preventDefault();
      event.stopPropagation();
      current.opener?.focus({ preventScroll: true });
      current.onclose();
      return;
    }
    const typing = event.target instanceof HTMLInputElement;
    const all = items();
    const at = all.indexOf(event.target as HTMLElement);
    let next: number;
    if (event.key === "ArrowDown") next = at + 1;
    else if (event.key === "ArrowUp") next = at < 0 ? all.length - 1 : at - 1;
    else if (event.key === "Home" && !typing) next = 0;
    else if (event.key === "End" && !typing) next = all.length - 1;
    else return;
    event.preventDefault();
    event.stopPropagation();
    all[(next + all.length) % all.length]?.focus();
  }

  menu.addEventListener("keydown", onKeydown);
  return {
    update: (next: MenuKeys) => void (current = next),
    destroy: () => {
      release();
      menu.removeEventListener("keydown", onKeydown);
    },
  };
}
