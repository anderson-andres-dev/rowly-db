import { browser } from "$app/environment";
import { writable } from "svelte/store";

// Lo ultimo que se abrio en cada conexion, para volver a ello al buscar. Solo
// sus claves (objectFinder/search.ts): lo que ya no existe no se ofrece.
const STORAGE_KEY = "khipu:recent-objects:v1";
const MAX_RECENT = 8;

function load(): Record<string, string[]> {
  if (!browser) return {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed).flatMap(([id, keys]) => (Array.isArray(keys) ? [[id, keys.filter((key): key is string => typeof key === "string")]] : [])),
    );
  } catch {
    return {};
  }
}

export const recentObjects = writable<Record<string, string[]>>(load());

if (browser) {
  recentObjects.subscribe((value) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    } catch {
      // Sin almacenamiento, duran lo que dure la sesion.
    }
  });
}

export function rememberObject(profileId: string, key: string): void {
  recentObjects.update((all) => ({ ...all, [profileId]: [key, ...(all[profileId] ?? []).filter((other) => other !== key)].slice(0, MAX_RECENT) }));
}

export function forgetRecentObjects(profileId: string): void {
  recentObjects.update(({ [profileId]: _removed, ...rest }) => rest);
}
