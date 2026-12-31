import { browser } from "$app/environment";
import { writable } from "svelte/store";

// Cuanto del area de trabajo ocupa el editor frente al panel de abajo.
const STORAGE_KEY = "khipu:editor-split:v1";
export const DEFAULT_EDITOR_FRACTION = 0.6;
export const MIN_EDITOR_FRACTION = 0.15;
export const MAX_EDITOR_FRACTION = 0.85;

export function clampEditorFraction(value: number): number {
  return Math.min(MAX_EDITOR_FRACTION, Math.max(MIN_EDITOR_FRACTION, value));
}

export function parseEditorFraction(raw: string | null): number {
  const stored = Number(raw);
  return Number.isFinite(stored) && stored > 0 ? clampEditorFraction(stored) : DEFAULT_EDITOR_FRACTION;
}

function load(): number {
  if (!browser) return DEFAULT_EDITOR_FRACTION;
  try {
    return parseEditorFraction(localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_EDITOR_FRACTION;
  }
}

export const editorFraction = writable<number>(load());

if (browser) {
  editorFraction.subscribe((fraction) => {
    try {
      localStorage.setItem(STORAGE_KEY, String(fraction));
    } catch {
      // Sin almacenamiento, la altura vive solo durante la sesion.
    }
  });
}
