// Lo que la barra, el explorador y las consolas le piden a la pagina: abrir el
// selector de conexiones, añadir una y ofrecer guardar las reunidas como espacio.

import { get, writable } from "svelte/store";
import { spaceConnections } from "$lib/stores/connection";
import { connectionProfiles } from "$lib/stores/connectionProfiles";
import { windowSpace } from "$lib/stores/spaces";

// De donde cuelga un menu. `above`: desde el pie, hacia arriba y pegado a su
// derecha.
export interface MenuPlace {
  x: number;
  y: number;
  above?: boolean;
}

export interface Finder {
  mode: "switch" | "add";
  place: MenuPlace;
  // Con lo que se habia escrito, al volver del formulario.
  query?: string;
  // La consola que pasa a la conexion que se añada.
  console?: string;
}

export const finder = writable<Finder | null>(null);

// El boton de la barra, de donde cuelga el selector.
export const switcher = writable<HTMLElement | null>(null);

// El menu de añadir: una conexion nueva por su motor, o una que ya existe.
export interface AddMenu extends MenuPlace {
  // La consola que pasa a la conexion que se añada.
  console?: string;
}

export const addMenu = writable<AddMenu | null>(null);

// La pregunta de guardar como espacio, a la vista.
export const savePrompt = writable(false);

// En el espacio propio de una conexion, las demas se sumaron sin ponerle nombre.
export function isUnnamed(space: string | null, connections: number): boolean {
  return connections > 1 && get(connectionProfiles).some((profile) => profile.id === space);
}

// Donde ya se contesto «Ahora no»: se sigue pudiendo desde el selector.
const declined = new Set<string>();

export function offerSave(): void {
  const space = get(windowSpace);
  if (space && !declined.has(space) && isUnnamed(space, get(spaceConnections).length)) savePrompt.set(true);
}

export function declineSave(): void {
  const space = get(windowSpace);
  if (space) declined.add(space);
  savePrompt.set(false);
}
