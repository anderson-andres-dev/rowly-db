// El espacio de la ventana: que conexiones reune (services/spaces.rs). El de
// un perfil lleva su mismo id, asi que sus consolas, su carpeta y su mosaico,
// guardados por perfil, ya son los del espacio. Uno creado a mano tiene id
// propio.

import { sqlFolders } from "$lib/stores/sqlFolders";
import { derived, get, writable } from "svelte/store";
import { backendText, invoke } from "$lib/backend";
import { addConnection, connection, spaceConnections } from "$lib/stores/connection";
import { connectionProfiles, type ConnectionProfile } from "$lib/stores/connectionProfiles";
import { notifyError } from "$lib/stores/notifications";
import { adoptFirstConnection, setSpaceHome, setSpaceMembers } from "$lib/stores/queryConsoles";

export interface Space {
  version: 1;
  id: string;
  name: string;
  // Ids de perfil, en el orden del explorador.
  connections: string[];
  lastOpenedAt: number;
}

export const spaces = writable<Space[]>([]);

// El espacio pedido para esta ventana; null, el propio de su conexion.
export const requestedSpace = writable<string | null>(null);

// El espacio abierto: con sus consolas y su carpeta bajo ese id.
export const windowSpace = derived([connection, requestedSpace], ([$connection, $requested]) =>
  $connection.connected ? ($requested ?? $connection.profileId) : null,
);

const report = (error: unknown) => notifyError(backendText(error));

// Un espacio propio se llama como su perfil, aunque se haya renombrado.
export function spaceName(space: Pick<Space, "id" | "name">, profiles: ConnectionProfile[]): string {
  return profiles.find((profile) => profile.id === space.id)?.name ?? space.name;
}

// Los que se pueden abrir, el mas reciente primero. Un espacio creado se abre
// aunque no le quede conexion (tiene su carpeta y sus consolas); el propio de
// un perfil borrado, no.
export function recentSpaces(all: Space[], profiles: ConnectionProfile[]): Space[] {
  const known = new Set(profiles.map((profile) => profile.id));
  return all
    .filter((space) => space.connections.some((id) => known.has(id)) || !space.connections.includes(space.id))
    .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || spaceName(a, profiles).localeCompare(spaceName(b, profiles)));
}

// El de un perfil que ya tenia consolas o carpeta antes de los espacios.
export function missingSpaces(
  profiles: ConnectionProfile[],
  data: { consoles: { profileId: string; target?: string }[]; folders: Record<string, string> },
  existing: Space[],
): Space[] {
  const known = new Set(profiles.map((profile) => profile.id));
  return profiles
    .filter((profile) => !existing.some((space) => space.id === profile.id))
    .flatMap((profile) => {
      const consoles = data.consoles.filter((item) => item.profileId === profile.id);
      if (consoles.length === 0 && !data.folders[profile.id]) return [];
      const targets = consoles.map((item) => item.target).filter((id): id is string => !!id && known.has(id));
      return [{ version: 1 as const, id: profile.id, name: profile.name, connections: [...new Set([profile.id, ...targets])], lastOpenedAt: 0 }];
    });
}

export async function saveSpace(space: Space): Promise<void> {
  await invoke<void>("save_space", { space });
  spaces.update((all) => [...all.filter((item) => item.id !== space.id), space]);
}

export async function removeSpace(id: string): Promise<void> {
  await invoke<void>("remove_space", { id });
  spaces.update((all) => all.filter((item) => item.id !== id));
}

// Lee los guardados y crea los que faltan de antes. Si no se pueden leer, no
// se escribe nada.
export async function loadSpaces(data: Parameters<typeof missingSpaces>[1]): Promise<void> {
  const saved = await invoke<Space[]>("list_spaces");
  spaces.set(saved);
  for (const space of missingSpaces(get(connectionProfiles), data, saved)) await saveSpace(space);
}

// Restaura las conexiones del espacio `id`, abierto con la conexion `home`, y
// guarda como cambian mientras se sigue. Devuelve como dejar de seguirlo.
export function followSpace(id: string, home: string): () => void {
  setSpaceHome(id, home);
  let stopped = false;
  let unsubscribe: (() => void) | null = null;
  // Dos cambios seguidos se escriben en orden.
  let writing = Promise.resolve();
  // El agente nombra la conexion de cada operacion si hay mas de una.
  let shared: boolean | undefined;
  // La carpeta del espacio es el limite de los archivos del agente.
  let folder: string | null | undefined;
  const stopFolder = sqlFolders.subscribe((state) => {
    const next = state.folderByProfile[id] ?? null;
    if (folder === next) return;
    folder = next;
    void invoke<void>("set_window_folder", { folder }).catch(report);
  });

  async function start() {
    const saved = (await invoke<Space[]>("list_spaces")).find((space) => space.id === id);
    if (stopped) return;
    const profiles = get(connectionProfiles);
    // Con las conexiones ya puestas, volver a sumarlas devolveria una que se
    // quito mientras esto leia.
    for (const member of get(connection).entered ? [] : (saved?.connections ?? [])) {
      if (profiles.some((profile) => profile.id === member)) addConnection(member);
    }
    // Abrirlo lo pone primero en Recientes.
    if (saved) writing = writing.then(() => saveSpace({ ...saved, lastOpenedAt: Date.now() })).catch(report);
    let space: Space = {
      version: 1,
      id,
      name: saved?.name ?? profiles.find((profile) => profile.id === id)?.name ?? id,
      connections: saved ? saved.connections : [],
      lastOpenedAt: Date.now(),
    };
    unsubscribe = spaceConnections.subscribe((items) => {
      const connections = items.map((item) => item.profileId);
      // Desconectada, la ventana se esta cerrando: no es un cambio.
      if (!get(connection).connected) return;
      setSpaceMembers(id, connections);
      if (shared !== connections.length > 1) {
        shared = connections.length > 1;
        void invoke<void>("set_window_shared", { shared }).catch(report);
      }
      if (saved && connections.join() === space.connections.join()) return;
      if (!saved && connections.length === 0) return;
      // Una carpeta recibe su primera conexion. Si es de produccion, se elige a mano.
      if (saved && space.connections.length === 0 && connections.length === 1) {
        const first = get(connectionProfiles).find((profile) => profile.id === connections[0]);
        if (first && first.environment !== "production") adoptFirstConnection(id, first.id);
      }
      const next = { ...space, connections };
      space = next;
      writing = writing.then(() => saveSpace(next)).catch(report);
    });
  }

  void start().catch(report);
  return () => {
    stopped = true;
    stopFolder();
    unsubscribe?.();
  };
}
