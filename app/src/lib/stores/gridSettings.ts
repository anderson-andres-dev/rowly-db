import { browser } from "$app/environment";
import { writable } from "svelte/store";

const STORAGE_KEY = "khipu:grid-settings:v1";

// Filas del resultado: con franjas alternas o todas del mismo fondo.
export type GridRowStyle = "striped" | "plain";
export const GRID_ROW_STYLES: readonly GridRowStyle[] = ["striped", "plain"];

// Acciones de la barra del resultado; las fijadas se ven sin abrir "···".
export const TOOLBAR_ACTIONS = ["reload", "add", "delete", "undo", "redo", "preview", "apply", "pin", "filter", "search", "copy", "export"] as const;
export type ToolbarAction = (typeof TOOLBAR_ACTIONS)[number];
const DEFAULT_TOOLBAR: ToolbarAction[] = ["add", "delete", "search", "copy"];

export interface GridSettings {
  rowStyle: GridRowStyle;
  toolbar: ToolbarAction[];
}

function normalizeRowStyle(value: unknown): GridRowStyle {
  return GRID_ROW_STYLES.includes(value as GridRowStyle) ? (value as GridRowStyle) : "striped";
}

function normalizeToolbar(value: unknown): ToolbarAction[] {
  return Array.isArray(value) ? TOOLBAR_ACTIONS.filter((action) => value.includes(action)) : [...DEFAULT_TOOLBAR];
}

function loadGridSettings(): GridSettings {
  if (!browser) return { rowStyle: "striped", toolbar: [...DEFAULT_TOOLBAR] };
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const parsed = stored ? (JSON.parse(stored) as { rowStyle?: unknown; actions?: unknown }) : {};
    return { rowStyle: normalizeRowStyle(parsed.rowStyle), toolbar: normalizeToolbar(parsed.actions) };
  } catch {
    return { rowStyle: "striped", toolbar: [...DEFAULT_TOOLBAR] };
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
