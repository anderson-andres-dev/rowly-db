import type { Zone } from "$lib/focusZones";
import type { MessageKey } from "$lib/i18n";

// Que hay en la barra de menus (components/AppMenu.svelte). Cada entrada
// ejecuta un comando del registro (commands.ts): el menu no hace nada propio
// y su tecla es la vigente del comando.
//
// Los comandos sin definicion en el registro (nueva conexion, salir...) no
// tienen tecla; los registra su dueño igual que los demas.

export interface MenuEntry {
  label: MessageKey;
  command: string;
  // Donde se ejecuta. Sin zona, en toda la app: "Guardar" guarda la consola
  // aunque el foco estuviera en el resultado, donde la tecla aplica cambios.
  zone?: Zone;
  // Si el foco estaba en una de estas zonas, ahi, y con ese comando.
  focused?: Partial<Record<Zone, string>>;
  separatorBefore?: boolean;
}

export interface AppMenu {
  label: MessageKey;
  entries: MenuEntry[];
}

export const appMenus: AppMenu[] = [
  {
    label: "shell.menu.file",
    entries: [
      { label: "shell.menu.newConsole", command: "new-query-console" },
      { label: "shell.menu.newConnection", command: "new-connection" },
      { label: "shell.menu.newSpace", command: "new-space" },
      { label: "shell.menu.newWindow", command: "new-window" },
      { label: "shell.menu.openFile", command: "open-sql-file", separatorBefore: true },
      { label: "shell.menu.openFolder", command: "open-sql-folder" },
      { label: "shell.menu.openRecent", command: "open-recent" },
      { label: "shell.menu.save", command: "save-query-console", separatorBefore: true },
      { label: "shell.menu.saveAs", command: "save-query-console-as" },
      { label: "shell.menu.switchConnection", command: "switch-connection", separatorBefore: true },
      { label: "shell.menu.closeConnection", command: "close-connection" },
      { label: "shell.menu.settings", command: "open-settings", separatorBefore: true },
      { label: "shell.menu.quit", command: "quit" },
    ],
  },
  {
    label: "shell.menu.edit",
    entries: [
      { label: "shell.menu.undo", command: "undo", zone: "editor", focused: { results: "revert-result-changes" } },
      { label: "shell.menu.redo", command: "redo", zone: "editor", focused: { results: "redo-result-changes" } },
      {
        label: "shell.menu.find",
        command: "find",
        zone: "editor",
        focused: { results: "find", explorer: "find", files: "find" },
        separatorBefore: true,
      },
      { label: "shell.menu.findObject", command: "find-object" },
      { label: "shell.menu.replace", command: "replace", zone: "editor" },
      { label: "shell.menu.format", command: "format-sql", zone: "editor", separatorBefore: true },
    ],
  },
  {
    label: "shell.menu.view",
    entries: [
      { label: "shell.menu.explorer", command: "toggle-sidebar" },
      { label: "shell.menu.terminal", command: "toggle-terminal" },
      { label: "shell.menu.agent", command: "open-agent" },
      { label: "shell.menu.history", command: "query-history" },
      { label: "shell.menu.split", command: "tile-console", separatorBefore: true },
    ],
  },
  {
    label: "shell.menu.run",
    entries: [
      { label: "shell.menu.statement", command: "execute-query", zone: "editor" },
      { label: "shell.menu.wholeFile", command: "execute-script", zone: "editor" },
      { label: "shell.menu.cancel", command: "cancel-query", separatorBefore: true },
    ],
  },
  {
    label: "shell.menu.help",
    entries: [
      { label: "shell.menu.shortcuts", command: "shortcut-sheet" },
      { label: "shell.menu.updates", command: "open-updates" },
      { label: "shell.menu.report", command: "report-problem", separatorBefore: true },
    ],
  },
];

// El comando y la zona de una entrada segun donde estaba el foco.
export function entryTarget(entry: MenuEntry, from: Zone | null): { command: string; zone: Zone | null } {
  const focused = from && entry.focused?.[from];
  return focused ? { command: focused, zone: from } : { command: entry.command, zone: entry.zone ?? null };
}
