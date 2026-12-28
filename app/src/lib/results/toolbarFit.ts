// Que cabe en la barra del resultado: todas las acciones con su nombre y, al
// faltar ancho, primero se van los nombres y despues las menos usadas, que
// pasan a "···". Solo cuentas: los anchos los mide ResultActions.
export type ToolbarAction =
  | "reload" | "add" | "delete" | "undo" | "redo" | "preview" | "apply" | "pin" | "filter" | "search" | "copy" | "export";

// Cada bloque junta lo que se usa junto. El espacio libre queda entre lo que
// cambia las filas y lo que las busca, las saca o las vuelve a pedir.
export const EDIT_GROUPS: ToolbarAction[][] = [["add", "delete"], ["undo", "redo"], ["preview", "apply"]];
export const READ_GROUPS: ToolbarAction[][] = [["search", "filter"], ["copy", "export"], ["pin", "reload"]];
const GROUPS = [...EDIT_GROUPS, ...READ_GROUPS];

// De la que antes pierde el nombre a la ultima.
const LABEL_ORDER: ToolbarAction[] = ["pin", "reload", "redo", "undo", "preview", "apply", "delete", "search", "export", "filter", "add", "copy"];
// De la que antes pasa al menu a la ultima.
const HIDE_ORDER: ToolbarAction[] = ["pin", "redo", "preview", "apply", "undo", "export", "reload", "delete", "copy", "add", "filter", "search"];

export const GROUP_GAP = 6;
export const ICON_WIDTH = 28;

export interface FitItem {
  id: ToolbarAction;
  // Lo que suma el nombre al boton; 0 si no lleva.
  label: number;
  // Algo encendido que hay que ver: no pasa al menu.
  keep?: boolean;
  // Ocupa este ancho en vez de un boton: el campo de buscar abierto.
  width?: number;
}

export function fitToolbar(available: number, items: FitItem[]): { labels: Set<ToolbarAction>; hidden: Set<ToolbarAction> } {
  const labels = new Set(items.filter((item) => item.label > 0 && item.width === undefined).map((item) => item.id));
  const hidden = new Set<ToolbarAction>();
  const total = () => {
    const shown = items.filter((item) => !hidden.has(item.id));
    const widths = shown.reduce((sum, item) => sum + (item.width ?? ICON_WIDTH + (labels.has(item.id) ? item.label : 0)), 0);
    // El campo de buscar va suelto, fuera de su bloque.
    const blocks = GROUPS.filter((group) => shown.some((item) => item.width === undefined && group.includes(item.id))).length;
    const parts = blocks + shown.filter((item) => item.width !== undefined).length + (hidden.size > 0 ? 1 : 0);
    // Un separador mas: el espacio libre es otra parte de la fila.
    return widths + (hidden.size > 0 ? ICON_WIDTH : 0) + parts * GROUP_GAP;
  };
  for (const id of LABEL_ORDER) {
    if (total() <= available) break;
    labels.delete(id);
  }
  for (const id of HIDE_ORDER) {
    if (total() <= available) break;
    const item = items.find((other) => other.id === id);
    if (item && !item.keep && item.width === undefined) hidden.add(id);
  }
  return { labels, hidden };
}
