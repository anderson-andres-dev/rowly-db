import { browser } from "$app/environment";
import { writable } from "svelte/store";

const STORAGE_KEY = "khipu:grid-settings:v2";

// Filas del resultado: todas del mismo fondo o con franjas alternas.
export type GridRowStyle = "plain" | "striped";
export const GRID_ROW_STYLES: readonly GridRowStyle[] = ["plain", "striped"];

// Acciones de la barra del resultado; las fijadas se ven sin abrir "···",
// cada una en su grupo y en el orden en que se fijaron.
export const TOOLBAR_ACTIONS = ["reload", "add", "delete", "undo", "redo", "preview", "apply", "pin", "filter", "search", "copy", "export"] as const;
export type ToolbarAction = (typeof TOOLBAR_ACTIONS)[number];
const DEFAULT_TOOLBAR: ToolbarAction[] = ["search", "filter", "add", "delete", "copy", "export", "reload"];
// La barra de fabrica anterior: quien no la cambio pasa a la nueva.
const PREVIOUS_DEFAULT = "search,add,delete,reload,copy";

export interface GridSettings {
  rowStyle: GridRowStyle;
  toolbar: ToolbarAction[];
}

function normalizeRowStyle(value: unknown): GridRowStyle {
  return GRID_ROW_STYLES.includes(value as GridRowStyle) ? (value as GridRowStyle) : "plain";
}

function normalizeToolbar(value: unknown): ToolbarAction[] {
  return Array.isArray(value) && value.join() !== PREVIOUS_DEFAULT ? [...new Set(value)].filter((action): action is ToolbarAction => TOOLBAR_ACTIONS.includes(action)) : [...DEFAULT_TOOLBAR];
}

function loadGridSettings(): GridSettings {
  if (!browser) return { rowStyle: "plain", toolbar: [...DEFAULT_TOOLBAR] };
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const parsed = stored ? (JSON.parse(stored) as { rowStyle?: unknown; actions?: unknown }) : {};
    return { rowStyle: normalizeRowStyle(parsed.rowStyle), toolbar: normalizeToolbar(parsed.actions) };
  } catch {
    return { rowStyle: "plain", toolbar: [...DEFAULT_TOOLBAR] };
  }
}

export const gridSettings = writable<GridSettings>(loadGridSettings());

if (browser) {
  gridSettings.subscribe((settings) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ rowStyle: normalizeRowStyle(settings.rowStyle), actions: normalizeToolbar(settings.toolbar) }));
    } catch {
      // Sin almacenamiento, el valor vive en memoria.
    }
  });
}

export function setGridRowStyle(style: GridRowStyle): void {
  gridSettings.update((settings) => ({ ...settings, rowStyle: normalizeRowStyle(style) }));
}

export function toggleToolbarAction(id: ToolbarAction): void {
  gridSettings.update((settings) => ({
    ...settings,
    toolbar: normalizeToolbar(settings.toolbar.includes(id) ? settings.toolbar.filter((other) => other !== id) : [...settings.toolbar, id]),
  }));
}
