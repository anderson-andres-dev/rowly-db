// Que cabe en la barra del resultado: todas las acciones con su icono y, al
// faltar ancho, las menos usadas pasan a "···".
export type ToolbarAction =
  | "reload" | "add" | "delete" | "undo" | "redo" | "preview" | "filter" | "record" | "search" | "copy" | "export";

// Cada bloque junta lo que se usa junto. El espacio libre queda entre lo que
// cambia las filas y lo que las mira (buscar, recargar) y las saca.
export const EDIT_GROUPS: ToolbarAction[][] = [["add", "delete"], ["undo", "redo"], ["preview"]];
export const READ_GROUPS: ToolbarAction[][] = [["search", "filter", "record"], ["reload"], ["export", "copy"]];
const GROUPS = [...EDIT_GROUPS, ...READ_GROUPS];

// De la que antes pasa al menu a la ultima.
const HIDE_ORDER: ToolbarAction[] = ["redo", "undo", "record", "export", "reload", "delete", "copy", "add", "filter", "search", "preview"];

export const GROUP_GAP = 6;
export const ICON_WIDTH = 28;
// La flecha de un boton que abre un menu.
export const POPUP_WIDTH = 14;

export interface FitItem {
  id: ToolbarAction;
  popup?: boolean;
  // Algo encendido que hay que ver: no pasa al menu.
  keep?: boolean;
  // Ocupa este ancho en vez de un boton: el campo de buscar abierto.
  width?: number;
}

export function fitToolbar(available: number, items: FitItem[]): { hidden: Set<ToolbarAction> } {
  const hidden = new Set<ToolbarAction>();
  const total = () => {
    const shown = items.filter((item) => !hidden.has(item.id));
    const widths = shown.reduce((sum, item) => sum + (item.width ?? ICON_WIDTH + (item.popup ? POPUP_WIDTH : 0)), 0);
    // El campo de buscar va suelto, fuera de su bloque.
    const blocks = GROUPS.filter((group) => shown.some((item) => item.width === undefined && group.includes(item.id))).length;
    const parts = blocks + shown.filter((item) => item.width !== undefined).length + (hidden.size > 0 ? 1 : 0);
    // Un separador mas: el espacio libre es otra parte de la fila.
    return widths + (hidden.size > 0 ? ICON_WIDTH : 0) + parts * GROUP_GAP;
  };
  for (const id of HIDE_ORDER) {
    if (total() <= available) break;
    const item = items.find((other) => other.id === id);
    if (item && !item.keep && item.width === undefined) hidden.add(id);
  }
  return { hidden };
}
