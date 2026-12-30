// Teclado de los menus hechos a mano (.ui-menu con su propia lista), igual que
// en ContextMenu: al abrir, el foco va al elegido o al primero; flechas, Inicio
// y Fin recorren, y Esc o Tab cierran y devuelven el foco a quien lo abrio.
const ITEMS = "button:not(:disabled), input:not(:disabled)";

export interface MenuKeys {
  // Quien lo abrio: a el vuelve el foco.
  opener: HTMLElement | null | undefined;
  onclose: () => void;
}

export function menuKeys(menu: HTMLElement, options: MenuKeys) {
  let current = options;
  const items = () => [...menu.querySelectorAll<HTMLElement>(ITEMS)];
  (menu.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled)') ?? items()[0])?.focus({ preventScroll: true });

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
    destroy: () => menu.removeEventListener("keydown", onKeydown),
  };
}
