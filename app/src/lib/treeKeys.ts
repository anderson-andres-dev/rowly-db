// Teclado de los arboles del sidebar (explorador y archivos), como en un
// explorador de archivos: ↑/↓ recorren las filas visibles, → abre la
// carpeta o baja a su primer hijo, ← la cierra o sube al padre, e Inicio/Fin
// van a la primera y a la ultima. Escribir lleva a la fila que empieza asi.
// Enter es el de cada fila (un boton). El arbol es una sola parada de Tab.
//
// Las filas son `.row` dentro de `li[role="treeitem"]`; una carpeta lleva
// aria-expanded en su li y se abre o cierra con un clic en su fila.
//
// Como en un arbol clasico, la fila con el foco lleva la barra de seleccion
// y, al salir del arbol, la ultima queda marcada en tono suave
// (data-selected; el estilo es de cada arbol).

const ROW = '[role="treeitem"] > .row, [role="treeitem"] > :is(.row-wrap, .connection-row) > .row';

// Las carpetas cerradas no pintan a sus hijos: lo que hay en el arbol es lo
// que se ve.
function rows(tree: HTMLElement): HTMLElement[] {
  return [...tree.querySelectorAll<HTMLElement>(ROW)];
}

function itemOf(row: HTMLElement): HTMLElement | null {
  return row.closest<HTMLElement>('[role="treeitem"]');
}

export function focusRow(row: HTMLElement | undefined, scroll = true) {
  if (!row) return;
  // Las hojas (columnas, indices...) no son botones: se enfocan sin entrar
  // al orden del Tab.
  if (!row.hasAttribute("tabindex") && row.tagName !== "BUTTON") row.tabIndex = -1;
  row.focus({ preventScroll: true });
  if (scroll) row.scrollIntoView({ block: "nearest" });
}

// Lo escrito de corrido es un solo nombre.
const TYPING_MS = 700;
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

// Desde la fila actual y dando la vuelta. Repetir una letra pasa a la siguiente.
export function typedRow(names: string[], from: number, typed: string): number {
  const text = plain(typed);
  const same = [...text].every((letter) => letter === text[0]);
  const start = same ? from + 1 : from;
  for (const wanted of same && text.length > 1 ? [text, text[0]] : [text]) {
    for (let step = 0; step < names.length; step++) {
      const at = (start + step) % names.length;
      if (plain(names[at]).startsWith(wanted)) return at;
    }
  }
  return -1;
}

export function treeKeys(tree: HTMLElement) {
  let typed = "";
  let typedAt = 0;

  function onKeydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.defaultPrevented) return;
    const row = (event.target as Element).closest<HTMLElement>(".row");
    if (!row || event.target !== row || !tree.contains(row)) return;
    const all = rows(tree);
    // Tab sale del arbol en vez de pasar por cada fila.
    if (event.key === "Tab" || event.code === "Tab") {
      const buttons = all.filter((other) => other !== row && other.tagName === "BUTTON" && !other.hasAttribute("tabindex"));
      buttons.forEach((other) => (other.tabIndex = -1));
      setTimeout(() => buttons.forEach((other) => other.removeAttribute("tabindex")));
      return;
    }
    if (event.key.length === 1 && (event.key !== " " || (typed && event.timeStamp - typedAt < TYPING_MS))) {
      typed = event.timeStamp - typedAt < TYPING_MS ? typed + event.key : event.key;
      typedAt = event.timeStamp;
      event.preventDefault();
      const at = typedRow(all.map((other) => other.textContent ?? ""), all.indexOf(row), typed);
      if (at >= 0) focusRow(all[at]);
      return;
    }
    if (event.shiftKey) return;
    const index = all.indexOf(row);
    if (index < 0) return;
    const item = itemOf(row);
    const expanded = item?.getAttribute("aria-expanded");

    let next: HTMLElement | undefined;
    if (event.key === "ArrowDown") next = all[index + 1];
    else if (event.key === "ArrowUp") next = all[index - 1];
    else if (event.key === "Home") next = all[0];
    else if (event.key === "End") next = all[all.length - 1];
    else if (event.key === "ArrowRight") {
      if (expanded === "false") {
        row.click();
        event.preventDefault();
        return;
      }
      // Abierta puede no mostrar hijos (el filtro): la siguiente es de otra.
      if (expanded === "true" && item?.contains(all[index + 1] ?? null)) next = all[index + 1];
    } else if (event.key === "ArrowLeft") {
      if (expanded === "true") {
        row.click();
        event.preventDefault();
        return;
      }
      const parent = item?.parentElement?.closest<HTMLElement>('[role="treeitem"]');
      next = parent ? all.find((candidate) => itemOf(candidate) === parent) : undefined;
    } else return;

    event.preventDefault();
    focusRow(next);
  }

  // WebKit no enfoca un boton al hacer clic: sin esto, tras un clic en una
  // fila el foco seguia donde estaba (otra zona) y las flechas iban alla.
  function onClick(event: MouseEvent) {
    const row = (event.target as Element).closest<HTMLElement>(".row");
    if (row && tree.contains(row) && row.matches(ROW)) focusRow(row, false);
  }

  let selected: HTMLElement | null = null;
  function onFocusIn(event: FocusEvent) {
    const row = (event.target as Element).closest<HTMLElement>(".row");
    if (!row || !row.matches(ROW) || row === selected) return;
    selected?.removeAttribute("data-selected");
    selected = row;
    row.setAttribute("data-selected", "");
  }

  tree.addEventListener("keydown", onKeydown);
  tree.addEventListener("click", onClick);
  tree.addEventListener("focusin", onFocusIn);
  return {
    destroy() {
      tree.removeEventListener("keydown", onKeydown);
      tree.removeEventListener("click", onClick);
      tree.removeEventListener("focusin", onFocusIn);
    },
  };
}
