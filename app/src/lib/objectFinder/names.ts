import { invoke } from "@tauri-apps/api/core";
import { get, writable } from "svelte/store";
import { openConnection, spaceConnections } from "$lib/stores/connection";
import type { DatabaseExplorer, NamedObject } from "$lib/types";

// Los nombres de todos los schemas de cada conexion abierta. Solo se leen al
// buscar: el explorador no los necesita.
export interface KnownNames {
  names: NamedObject[];
  state: "reading" | "ready" | "failed";
}

export const knownNames = writable<Record<number, KnownNames>>({});

const FRESH_MS = 60_000;
const readAt = new Map<number, { explorer: DatabaseExplorer; at: number }>();

// Lo leido sigue a la vista mientras se vuelve a leer. Recargar el explorador
// tambien lo da por viejo.
export async function readNames(profileId: string, again = false): Promise<void> {
  const explorer = openConnection(profileId)?.explorer;
  if (!explorer) return;
  const { connection } = explorer.context;
  const before = readAt.get(connection);
  const now = Date.now();
  if (!again && before?.explorer === explorer && now - before.at < FRESH_MS) return;
  const mine = { explorer, at: now };
  readAt.set(connection, mine);
  const put = (change: Partial<KnownNames>) => {
    const open = new Set(get(spaceConnections).flatMap((item) => item.explorer?.context.connection ?? []));
    for (const id of readAt.keys()) if (!open.has(id)) readAt.delete(id);
    knownNames.update((all) => {
      const kept = Object.fromEntries(Object.entries(all).filter(([id]) => open.has(Number(id))));
      return open.has(connection) ? { ...kept, [connection]: { ...(kept[connection] ?? { names: [], state: "reading" }), ...change } } : kept;
    });
  };
  put({ state: "reading" });
  try {
    const names = await invoke<NamedObject[]>("object_names", { connection });
    if (readAt.get(connection) === mine) put({ names, state: "ready" });
  } catch {
    if (readAt.get(connection) !== mine) return;
    // La proxima vez se intenta de nuevo.
    readAt.delete(connection);
    put({ state: "failed" });
  }
}
