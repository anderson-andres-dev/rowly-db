import type { Zone } from "$lib/focusZones";

// Registro central de comandos. Cada accion de la app tiene un id, la zona
// donde actua y uno o mas handlers, que registra el componente dueño de su
// estado (el toggle del sidebar en +layout.svelte, las consolas en
// Workspace.svelte...). Las teclas son otra capa encima (stores/shortcuts.ts
// + keybindings.ts): una tecla elige un comando y el comando resuelve segun
// la zona activa. La hoja de atajos y los menus usan el mismo registro.
//
// El nombre y la descripcion de cada comando se traducen por su id en
// i18n/messages/shortcuts.ts.

// "global": actua este donde este el foco.
export type CommandZone = Zone | "global";
// Donde se muestra en Ajustes > Atajos y en la hoja de atajos.
export type CommandGroup = "general" | "editor" | "results";

export interface CommandDefinition {
  id: string;
  zone: CommandZone;
  group: CommandGroup;
  defaultKeys: string;
  // Teclas de fabrica que tambien valen mientras el usuario no reasigne el
  // comando (Ctrl+PageDown junto a Ctrl+Tab, F1 junto a Ctrl+?).
  aliasKeys?: string[];
}

// Ir a la pestaña 1..9 de la fila del foco (Ctrl+1..9).
export const TAB_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

// El orden es el de Ajustes > Atajos dentro de cada grupo.
export const commandDefinitions: CommandDefinition[] = [
  // Llevan el foco a una zona (focusZones.ts).
  { id: "focus-explorer", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+E", aliasKeys: ["Alt+1"] },
  { id: "focus-files", zone: "global", group: "general", defaultKeys: "Alt+4" },
  { id: "focus-editor", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+J" },
  { id: "focus-results", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+G" },
  // Recorren todo lo que esta a la vista, tambien desde la terminal.
  { id: "next-part", zone: "global", group: "general", defaultKeys: "F6" },
  { id: "previous-part", zone: "global", group: "general", defaultKeys: "Shift+F6" },
  // Las pestañas de la fila del foco: consolas, panel inferior o sesiones de
  // la terminal (workspace/tabCommands.ts).
  { id: "next-tab", zone: "global", group: "general", defaultKeys: "Ctrl+Tab", aliasKeys: ["Ctrl+PageDown"] },
  { id: "previous-tab", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+Tab", aliasKeys: ["Ctrl+PageUp"] },
  // En su fila y, desde el borde, al grupo vecino del mosaico.
  { id: "move-tab-left", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+PageUp" },
  { id: "move-tab-right", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+PageDown" },
  ...TAB_NUMBERS.map(
    (n): CommandDefinition => ({ id: `go-to-tab-${n}`, zone: "global", group: "general", defaultKeys: `Ctrl+${n}` }),
  ),
  { id: "toggle-sidebar", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+B" },
  // Ctrl+Ñ: la tecla que VS Code usa con teclado español, donde ` es muerta.
  { id: "toggle-terminal", zone: "global", group: "general", defaultKeys: "Alt+F12", aliasKeys: ["Ctrl+`", "Ctrl+Ñ"] },
  // Busca en la zona activa: cada zona registra su propio handler.
  { id: "find-object", zone: "global", group: "general", defaultKeys: "Ctrl+P" },
  { id: "find", zone: "global", group: "general", defaultKeys: "Ctrl+F" },
  // El resultado o el explorador, segun el foco.
  { id: "refresh", zone: "global", group: "general", defaultKeys: "F5" },
  { id: "open-recent", zone: "global", group: "general", defaultKeys: "Ctrl+E" },
  { id: "find-next", zone: "global", group: "editor", defaultKeys: "F3" },
  { id: "find-previous", zone: "global", group: "editor", defaultKeys: "Shift+F3" },
  // Buscar y reemplazar son acciones separadas.
  { id: "replace", zone: "editor", group: "editor", defaultKeys: "Ctrl+R", aliasKeys: ["Ctrl+H"] },
  // Ctrl+? sale con Shift en cualquier distribucion (Shift+/ en ingles,
  // Shift+' en español).
  { id: "shortcut-sheet", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+?", aliasKeys: ["F1"] },
  { id: "open-settings", zone: "global", group: "general", defaultKeys: "Ctrl+," },
  { id: "switch-connection", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+O" },
  // En el arbol de archivos, crea un archivo (FileTree.svelte).
  { id: "new-query-console", zone: "global", group: "general", defaultKeys: "Ctrl+N" },
  // Segun el foco: la consola, la sesion de la terminal o el archivo.
  { id: "rename-query-console", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+R" },
  // En el resultado, con cambios pendientes, los aplica (ResultPane.svelte).
  { id: "save-query-console", zone: "global", group: "general", defaultKeys: "Ctrl+S" },
  { id: "save-query-console-as", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+S" },
  { id: "open-sql-file", zone: "global", group: "general", defaultKeys: "Ctrl+O" },
  { id: "close-query-console", zone: "global", group: "general", defaultKeys: "Ctrl+W", aliasKeys: ["Ctrl+F4"] },
  // Mosaico (Workspace.svelte): elegir que va junto a lo enfocado, y sacar
  // lo enfocado del mosaico sin cerrarlo. Segun el foco, consolas o
  // pestañas del resultado (handlers en "global" y en "results").
  { id: "tile-console", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+M" },
  { id: "untile-console", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+F10" },
  // Solo con el foco en la terminal; fuera, la tecla sigue su camino.
  { id: "new-terminal-session", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+T" },
  { id: "close-terminal-session", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+W" },
  // Abre la terminal si hace falta, con una sesion de psql/mysql conectada (#107).
  { id: "new-database-terminal", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+D" },
  // El panel del agente (AgentPanel.svelte).
  { id: "open-agent", zone: "global", group: "general", defaultKeys: "Ctrl+Shift+A" },
  // En la terminal, F10 queda para la shell.
  { id: "open-menu", zone: "global", group: "general", defaultKeys: "F10" },
  { id: "undo", zone: "editor", group: "editor", defaultKeys: "Ctrl+Z" },
  { id: "redo", zone: "editor", group: "editor", defaultKeys: "Ctrl+Shift+Z", aliasKeys: ["Ctrl+Y"] },
  { id: "execute-query", zone: "editor", group: "editor", defaultKeys: "Ctrl+Enter" },
  { id: "execute-script", zone: "editor", group: "editor", defaultKeys: "Ctrl+Shift+Enter" },
  // Esc solo mientras corre una consulta; si no, sigue su camino (cerrar una
  // busqueda, volver al editor...).
  { id: "cancel-query", zone: "global", group: "editor", defaultKeys: "Ctrl+F2", aliasKeys: ["Escape"] },
  { id: "query-history", zone: "global", group: "editor", defaultKeys: "Ctrl+Shift+H" },
  { id: "format-sql", zone: "editor", group: "editor", defaultKeys: "Ctrl+Shift+I", aliasKeys: ["Alt+Shift+F", "Ctrl+L"] },
  // Solo errores.
  { id: "next-diagnostic", zone: "editor", group: "editor", defaultKeys: "F2", aliasKeys: ["F8"] },
  { id: "previous-diagnostic", zone: "editor", group: "editor", defaultKeys: "Shift+F2", aliasKeys: ["Shift+F8"] },
  { id: "diagnostic-details", zone: "editor", group: "editor", defaultKeys: "Ctrl+F1" },
  // Como en JetBrains.
  { id: "apply-quick-fix", zone: "editor", group: "editor", defaultKeys: "Alt+Enter", aliasKeys: ["Ctrl+."] },
  { id: "open-table-definition", zone: "editor", group: "editor", defaultKeys: "Ctrl+B", aliasKeys: ["F12"] },
  { id: "comment-line", zone: "editor", group: "editor", defaultKeys: "Ctrl+/", aliasKeys: ["Ctrl+Shift+/"] },
  { id: "duplicate-line", zone: "editor", group: "editor", defaultKeys: "Ctrl+D" },
  { id: "duplicate-line-up", zone: "editor", group: "editor", defaultKeys: "Alt+Shift+D" },
  // Ctrl+Y borra la linea en DataGrip: a quien espera rehacer le costaria lo
  // que iba a recuperar.
  { id: "delete-line", zone: "editor", group: "editor", defaultKeys: "Ctrl+Shift+K" },
  { id: "move-line-up", zone: "editor", group: "editor", defaultKeys: "Alt+Shift+ArrowUp", aliasKeys: ["Alt+ArrowUp"] },
  { id: "move-line-down", zone: "editor", group: "editor", defaultKeys: "Alt+Shift+ArrowDown", aliasKeys: ["Alt+ArrowDown"] },
  { id: "next-occurrence", zone: "editor", group: "editor", defaultKeys: "Alt+J" },
  { id: "all-occurrences", zone: "editor", group: "editor", defaultKeys: "Ctrl+Shift+L", aliasKeys: ["Ctrl+Alt+Shift+J"] },
  { id: "cursor-above", zone: "editor", group: "editor", defaultKeys: "Alt+Shift+PageUp" },
  { id: "cursor-below", zone: "editor", group: "editor", defaultKeys: "Alt+Shift+PageDown" },
  { id: "go-to-line", zone: "editor", group: "editor", defaultKeys: "Ctrl+G" },
  { id: "select-all", zone: "editor", group: "editor", defaultKeys: "Ctrl+A" },
  { id: "add-result-row", zone: "results", group: "results", defaultKeys: "Alt+Insert", aliasKeys: ["Ctrl+I"] },
  { id: "delete-result-rows", zone: "results", group: "results", defaultKeys: "Ctrl+Delete" },
  { id: "revert-result-changes", zone: "results", group: "results", defaultKeys: "Ctrl+Z" },
  { id: "redo-result-changes", zone: "results", group: "results", defaultKeys: "Ctrl+Shift+Z", aliasKeys: ["Ctrl+Y"] },
  { id: "submit-result-changes", zone: "results", group: "results", defaultKeys: "Ctrl+Enter" },
  { id: "toggle-record-view", zone: "results", group: "results", defaultKeys: "Shift+Enter", aliasKeys: ["Ctrl+Shift+Enter"] },
  // Actuan sobre el resultado, pero sirven tambien desde el editor, recien
  // ejecutada la consulta.
  { id: "next-result-page", zone: "global", group: "results", defaultKeys: "Alt+PageDown" },
  { id: "previous-result-page", zone: "global", group: "results", defaultKeys: "Alt+PageUp" },
];

// Dos comandos con la misma tecla chocan si actuan en la misma zona o si uno
// es global (el de la zona lo taparia ahi). Ejecutar (editor) y Aplicar
// cambios (resultado) comparten Ctrl+Enter a proposito.
export function commandsCollide(a: CommandZone, b: CommandZone): boolean {
  return a === b || a === "global" || b === "global";
}

// Devuelve false cuando no aplica en ese momento (p. ej. no hay consola
// activa): la tecla sigue su camino normal o prueba el siguiente comando.
export type CommandHandler = () => boolean | void;

// Por comando y zona, una pila: se prueba del ultimo registrado al primero
// hasta que uno aplique.
const handlers = new Map<string, CommandHandler[]>();

function handlerKey(id: string, zone: CommandZone): string {
  return `${zone}:${id}`;
}

export function registerCommand(id: string, zone: CommandZone, handler: CommandHandler): () => void {
  const key = handlerKey(id, zone);
  const stack = handlers.get(key) ?? [];
  stack.push(handler);
  handlers.set(key, stack);
  return () => {
    const current = handlers.get(key);
    if (!current) return;
    const index = current.lastIndexOf(handler);
    if (index >= 0) current.splice(index, 1);
    if (current.length === 0) handlers.delete(key);
  };
}

// Varios de una vez para la misma zona; devuelve una sola limpieza (para
// usar directo como retorno de un $effect o de onMount).
export function registerCommands(zone: CommandZone, map: Record<string, CommandHandler>): () => void {
  const cleanups = Object.entries(map).map(([id, handler]) => registerCommand(id, zone, handler));
  return () => cleanups.forEach((cleanup) => cleanup());
}

// Un comando que muestra u oculta algo: su dueño dice si esta a la vista y lo
// oculta. Se lee dentro de un $derived, y ahi es reactivo.
export interface CommandToggle {
  shown: () => boolean;
  hide: () => void;
}

const toggles = new Map<string, CommandToggle>();

export function registerToggle(id: string, toggle: CommandToggle): () => void {
  toggles.set(id, toggle);
  return () => {
    if (toggles.get(id) === toggle) toggles.delete(id);
  };
}

export const commandToggle = (id: string): CommandToggle | undefined => toggles.get(id);

function runHandler(id: string, zone: CommandZone): boolean {
  const stack = handlers.get(handlerKey(id, zone)) ?? [];
  for (let index = stack.length - 1; index >= 0; index--) {
    if (stack[index]() !== false) return true;
  }
  return false;

}

// Para una tecla con varios comandos: el primero que aplique, en el orden
// dado. Primero los de la zona activa, asi Ctrl+Enter ejecuta en el editor y
// aplica cambios en el resultado.
export function runFirstCommand(ids: string[], zone: Zone | null): string | null {
  if (zone !== null) {
    for (const id of ids) if (runHandler(id, zone)) return id;
  }
  for (const id of ids) if (runHandler(id, "global")) return id;
  return null;
}

// Un solo comando (desde un menu o la hoja de atajos).
export function runCommand(id: string, zone: Zone | null): boolean {
  return runFirstCommand([id], zone) !== null;
}

// Si alguien lo atiende ahora en esa zona o en toda la app. No dice si
// aplicara: eso lo sabe el handler al ejecutarlo.
export function commandAvailable(id: string, zone: Zone | null): boolean {
  return (zone !== null && handlers.has(handlerKey(id, zone))) || handlers.has(handlerKey(id, "global"));
}
