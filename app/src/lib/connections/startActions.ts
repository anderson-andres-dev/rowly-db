import { Pencil, PlugZap, Trash2 } from "@lucide/svelte";
import type { ContextMenuItem } from "$lib/contextMenu";
import type { Translate } from "$lib/i18n";
import type { StartItem } from "$lib/stores/spaces";

// Lo que se hace con algo guardado, igual en el inicio y en «Todas».
export interface StartActions {
  onopen: (item: StartItem) => void;
  onedit: (item: StartItem) => void;
  ondelete: (item: StartItem) => void;
}

export function startMenu(item: StartItem, { onopen, onedit, ondelete }: StartActions, t: Translate): ContextMenuItem[] {
  return [
    { label: t("connections.row.open"), icon: PlugZap, action: () => onopen(item) },
    { label: t("connections.row.edit"), icon: Pencil, shortcut: "F2", action: () => onedit(item) },
    { label: t("connections.row.delete"), icon: Trash2, shortcut: t("results.key.delete"), separatorBefore: true, action: () => ondelete(item) },
  ];
}

// F2 y Supr sobre la tarjeta o la fila con el foco.
export function startItemKey(event: KeyboardEvent, item: StartItem, { onedit, ondelete }: StartActions): void {
  if (event.repeat || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
  const run = event.key === "F2" ? onedit : event.key === "Delete" ? ondelete : null;
  if (!run) return;
  event.preventDefault();
  event.stopPropagation();
  run(item);
}
