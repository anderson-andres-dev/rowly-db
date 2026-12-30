// El espacio de la ventana: que conexiones reune (services/spaces.rs). El de
// un perfil lleva su mismo id, asi que sus consolas, su carpeta y su mosaico,
// guardados por perfil, ya son los del espacio. Uno creado a mano tiene id
// propio.

import { moveEditorGroups } from "$lib/stores/consoleMosaic";
import { moveSqlFolder, sqlFolders } from "$lib/stores/sqlFolders";
import { derived, get, writable } from "svelte/store";
import { backendText, invoke } from "$lib/backend";
import { addConnection, connection, spaceConnections } from "$lib/stores/connection";
import { connectionProfiles, type ConnectionProfile } from "$lib/stores/connectionProfiles";
import { notifyError } from "$lib/stores/notifications";
import { adoptFirstConnection, moveSpaceConsoles, setSpaceHome, setSpaceMembers } from "$lib/stores/queryConsoles";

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

// Lo que se abre desde el inicio y desde el selector: los espacios creados y
// las conexiones, juntos, lo ultimo que se uso primero.
export interface StartItem {
  id: string;
  name: string;
  // null: una conexion que no se abrio nunca.
  space: Space | null;
  // null: un espacio creado.
  profile: ConnectionProfile | null;
  members: ConnectionProfile[];
}

export function startItems(all: Space[], profiles: ConnectionProfile[]): StartItem[] {
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const membersOf = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const created = recentSpaces(all, profiles).filter((space) => !byId.has(space.id));
  const items: StartItem[] = [
    ...created.map((space) => ({ id: space.id, name: space.name, space, profile: null, members: membersOf(space.connections) })),
    ...profiles.map((profile) => {
      const space = all.find((item) => item.id === profile.id) ?? null;
      return { id: profile.id, name: profile.name, space, profile, members: membersOf([...new Set([profile.id, ...(space?.connections ?? [])])]) };
    }),
  ];
  return items.sort((a, b) => (b.space?.lastOpenedAt ?? 0) - (a.space?.lastOpenedAt ?? 0));
}

// Tambien por las conexiones que tiene dentro.
export function matchesItem(item: StartItem, query: string): boolean {
  const text = query.trim().toLocaleLowerCase();
  return !text || [item.name, ...item.members.flatMap((member) => [member.name, member.host])].some((part) => part.toLocaleLowerCase().includes(text));
}

// El nombre que se propone para unas conexiones: «a, b y c», o «a, b y 3 más».
const NAMED = 3;
export function proposedName(names: string[], language: string, more: (count: number) => string): string {
  const shown = names.length > NAMED ? [...names.slice(0, 2), more(names.length - 2)] : names;
  return new Intl.ListFormat(language, { type: "conjunction" }).format(shown);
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

// Los grupos con los que se ordenaban las conexiones: el de dos o mas pasa a ser
// un espacio con su nombre. El id sale de su primera conexion, asi que
// repetirlo, o hacerlo en dos ventanas a la vez, da el mismo.
export function spacesFromGroups(profiles: ConnectionProfile[], existing: Space[]): Space[] {
  const groups = new Map<string, ConnectionProfile[]>();
  for (const profile of profiles) {
    if (profile.group) groups.set(profile.group, [...(groups.get(profile.group) ?? []), profile]);
  }
  const opened = (id: string) => existing.find((space) => space.id === id)?.lastOpenedAt ?? 0;
  return [...groups]
    .filter(([, members]) => members.length > 1)
    .map(([name, members]) => ({
      version: 1 as const,
      id: `group-${members[0].id}`,
      name,
      connections: members.map((member) => member.id),
      lastOpenedAt: Math.max(...members.map((member) => opened(member.id))),
    }))
    .filter((space) => !existing.some((item) => item.id === space.id));
}

// Con que conexion se abre un espacio: la de su propio perfil; en uno creado, la
// de su consola activa si sigue en el, y si no la primera que exista.
export function homeOf(space: Space, profiles: ConnectionProfile[], activeTarget?: string): ConnectionProfile | undefined {
  const find = (id: string) => profiles.find((profile) => profile.id === id);
  const members = space.connections.filter((id) => find(id));
  return find(space.id) ?? find(activeTarget && members.includes(activeTarget) ? activeTarget : (members[0] ?? ""));
}

export async function saveSpace(space: Space): Promise<void> {
  await invoke<void>("save_space", { space });
  spaces.update((all) => [...all.filter((item) => item.id !== space.id), space]);
}

export async function removeSpace(id: string): Promise<void> {
  await invoke<void>("remove_space", { id });
  spaces.update((all) => all.filter((item) => item.id !== id));
}

// Los espacios creados que tienen una conexion.
export function spacesWith(id: string, all: Space[]): Space[] {
  return all.filter((space) => space.id !== id && space.connections.includes(id));
}

// Una conexion borrada sale de todos, y el suyo propio se va con ella.
export async function forgetConnection(id: string): Promise<void> {
  const all = get(spaces);
  for (const space of spacesWith(id, all)) await saveSpace({ ...space, connections: space.connections.filter((item) => item !== id) });
  if (all.some((space) => space.id === id)) await removeSpace(id);
}

// Lee los guardados y crea los que faltan de antes. Si no se pueden leer, no
// se escribe nada. El grupo se borra de los perfiles cuando su espacio ya esta
// guardado: si algo falla, se reintenta la proxima vez.
export async function loadSpaces(data: Parameters<typeof missingSpaces>[1]): Promise<void> {
  const saved = await invoke<Space[]>("list_spaces");
  spaces.set(saved);
  for (const space of missingSpaces(get(connectionProfiles), data, saved)) await saveSpace(space);
  const profiles = get(connectionProfiles);
  if (!profiles.some((profile) => profile.group)) return;
  for (const space of spacesFromGroups(profiles, get(spaces))) await saveSpace(space);
  connectionProfiles.update((all) => all.map(({ group: _group, ...profile }) => profile));
}

// Las conexiones reunidas desde una quedan en un espacio con nombre, con sus
// consolas, su carpeta y su mosaico. La primera vuelve a abrirse sola.
export async function saveWindowAsSpace(name: string): Promise<void> {
  const from = get(windowSpace);
  const home = get(connection).profileId;
  if (!from || !home) return;
  const connections = get(spaceConnections).map((item) => item.profileId);
  const space: Space = { version: 1, id: crypto.randomUUID(), name, connections, lastOpenedAt: Date.now() };
  await saveSpace(space);
  // Mientras se guardaba se paso a otra cosa: lo de antes queda como estaba.
  if (get(windowSpace) !== from || get(connection).profileId !== home) {
    await removeSpace(space.id);
    return;
  }
  setSpaceHome(space.id, home);
  moveSpaceConsoles(from, space.id);
  moveEditorGroups(from, space.id);
  moveSqlFolder(from, space.id);
  requestedSpace.set(space.id);
  const own = get(spaces).find((item) => item.id === from);
  if (own) await saveSpace({ ...own, connections: [from] });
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
      // En una carpeta con una sola conexion, sus consolas son de ella.
      if (saved && connections.length === 1 && !get(connectionProfiles).some((profile) => profile.id === id)) {
        adoptFirstConnection(id, connections[0]);
      }
      if (saved && connections.join() === space.connections.join()) return;
      if (!saved && connections.length === 0) return;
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
