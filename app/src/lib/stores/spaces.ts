// El espacio de la ventana: que conexiones reune (services/spaces.rs). El de
// un perfil lleva su mismo id, asi que sus consolas, su carpeta y su mosaico,
// guardados por perfil, ya son los del espacio.

import { get } from "svelte/store";
import { backendText, invoke } from "$lib/backend";
import { addConnection, spaceConnections } from "$lib/stores/connection";
import { connectionProfiles } from "$lib/stores/connectionProfiles";
import { notifyError } from "$lib/stores/notifications";

export interface Space {
  version: 1;
  id: string;
  name: string;
  // Ids de perfil, en el orden del explorador.
  connections: string[];
  lastOpenedAt: number;
}

// Restaura las conexiones del espacio `id` y guarda como cambian mientras se
// sigue. Devuelve como dejar de seguirlo.
export function followSpace(id: string): () => void {
  let stopped = false;
  let unsubscribe: (() => void) | null = null;
  // Dos cambios seguidos se escriben en orden.
  let writing = Promise.resolve();

  async function start() {
    const saved = (await invoke<Space[]>("list_spaces")).find((space) => space.id === id);
    if (stopped) return;
    const profiles = get(connectionProfiles);
    for (const connection of saved?.connections ?? []) {
      if (profiles.some((profile) => profile.id === connection)) addConnection(connection);
    }
    let space: Space = {
      version: 1,
      id,
      name: saved?.name ?? profiles.find((profile) => profile.id === id)?.name ?? id,
      connections: [],
      lastOpenedAt: Date.now(),
    };
    unsubscribe = spaceConnections.subscribe((items) => {
      const connections = items.map((item) => item.profileId);
      // Sin la propia de la ventana, se esta cerrando: no es un cambio.
      if (!connections.includes(id) || connections.join() === space.connections.join()) return;
      const next = { ...space, connections };
      space = next;
      writing = writing.then(() => invoke<void>("save_space", { space: next })).catch(report);
    });
  }

  const report = (error: unknown) => notifyError(backendText(error));
  void start().catch(report);
  return () => {
    stopped = true;
    unsubscribe?.();
  };
}
