import { invoke } from "$lib/backend";
import { open, save } from "@tauri-apps/plugin-dialog";
import { get, writable } from "svelte/store";
import { translate } from "$lib/i18n";
import type { TextEncoding } from "$lib/textEncoding";
import {
  consoleDisplayTitle,
  currentQueryConsole,
  fileEncoding,
  detachQueryConsoleFile,
  fileNameFromPath,
  markQueryConsoleSaved,
  openSqlFileConsole,
  queryConsoles,
  reloadQueryConsoleFile,
  retargetQueryConsoleFile,
  type QueryConsole,
} from "$lib/stores/queryConsoles";

export interface SqlDirEntry {
  name: string;
  path: string;
  isDir: boolean;
}

// Puente entre las pestañas y los .sql del disco: dialogos nativos de
// abrir/guardar y los comandos del backend (que solo aceptan rutas .sql).
// Cada funcion devuelve false/null si el usuario cancela el dialogo y lanza
// un Error con un mensaje legible si falla el disco.

const SQL_FILTERS = [{ name: "SQL", extensions: ["sql"] }];

// Cambia cuando un guardado pudo crear un archivo: el arbol vuelve a leer.
export const createdFiles = writable(0);

function withSqlExtension(path: string): string {
  return /\.sql$/i.test(path) ? path : `${path}.sql`;
}

async function writeFile(item: QueryConsole, path: string): Promise<boolean> {
  // Se guarda el texto tal como estaba al empezar: si el usuario sigue
  // escribiendo mientras tanto, esos cambios quedan como pendientes.
  // El editor manda su texto con un retraso: se pide el de ahora.
  const contents = currentQueryConsole(item.id)?.sql ?? item.sql;
  const encoding = fileEncoding(item);
  if (path === item.filePath && !(await mayOverwrite(item, contents))) return false;
  await invoke("write_sql_file", { path, contents, encoding });
  markQueryConsoleSaved(item.id, path, contents, encoding);
  if (item.filePath !== path || item.savedSql === "") createdFiles.update((count) => count + 1);
  return true;
}

// Otro espacio, otra ventana u otro programa pudo cambiarlo: se pregunta antes
// de escribir encima.
export type DiskChoice = "overwrite" | "reload" | "cancel";
export const overwritePrompt = writable<{ name: string; resolve: (choice: DiskChoice) => void } | null>(null);

// Una pestaña tomo lo del disco: su editor, si esta montado, lo muestra.
export const reloadedFile = writable<{ id: string; contents: string } | null>(null);

function reload(id: string, { contents, encoding }: { contents: string; encoding: TextEncoding }): void {
  reloadQueryConsoleFile(id, contents, encoding);
  reloadedFile.set({ id, contents });
}

async function readDisk(path: string): Promise<{ contents: string; encoding: TextEncoding } | null> {
  try {
    return await invoke<{ contents: string; encoding: TextEncoding }>("read_sql_file", { path });
  } catch {
    // Ya no esta: no hay nada que pisar.
    return null;
  }
}

async function mayOverwrite(item: QueryConsole, contents: string): Promise<boolean> {
  const path = item.filePath!;
  const disk = await readDisk(path);
  if (!disk || disk.contents === item.savedSql || disk.contents === contents) return true;
  const choice = await new Promise<DiskChoice>((resolve) => {
    overwritePrompt.set({
      name: fileNameFromPath(path),
      resolve: (answer) => {
        overwritePrompt.set(null);
        resolve(answer);
      },
    });
  });
  if (choice === "reload") reload(item.id, disk);
  return choice === "overwrite";
}

// Los que se estan leyendo ahora, por pestaña: la ultima lectura es la que vale.
const reading = new Map<string, Promise<void>>();
const READ_WAIT_MS = 2000;

// Antes de ejecutar algo de una pestaña: si su archivo se esta leyendo, se
// espera. false si cambio en el disco: quien ejecuta aun no lo ha visto. Un
// disco que no contesta no impide ejecutar lo que se ve.
export async function fileSettled(id: string): Promise<boolean> {
  if (!reading.has(id)) return true;
  const onDisk = () => currentQueryConsole(id)?.savedSql;
  const before = onDisk();
  const limit = new Promise<void>((resolve) => setTimeout(resolve, READ_WAIT_MS));
  let waiting = true;
  void limit.then(() => (waiting = false));
  while (waiting && reading.has(id)) await Promise.race([reading.get(id), limit]);
  return onDisk() === before;
}

// Las pestañas sin cambios muestran lo que hay en el disco. Las que los tienen
// se quedan como estan: al guardar se pregunta.
export async function refreshCleanFiles(ids: string[]): Promise<void> {
  const shown = get(queryConsoles).consoles.filter((item) => ids.includes(item.id) && item.filePath && !item.textPending && item.sql === item.savedSql);
  // A la vez: el que se mira no espera a los de al lado.
  await Promise.all(
    shown.map((item) => {
      const read: Promise<void> = refreshFile(item, () => reading.get(item.id) === read).finally(() => {
        if (reading.get(item.id) === read) reading.delete(item.id);
      });
      reading.set(item.id, read);
      return read;
    }),
  );
}

async function refreshFile(item: QueryConsole, isLatest: () => boolean): Promise<void> {
  const disk = await readDisk(item.filePath!);
  // Mientras se leia, el usuario pudo escribir, guardar o renombrarlo, o se
  // volvio a leer: entonces lo leido ya es viejo.
  const now = currentQueryConsole(item.id);
  const untouched = now && now.sql === item.sql && now.savedSql === item.savedSql && now.filePath === item.filePath && now.encoding === item.encoding;
  if (disk && isLatest() && untouched && disk.contents !== now.savedSql) reload(item.id, disk);
}

export async function saveConsoleAs(item: QueryConsole): Promise<boolean> {
  const title = consoleDisplayTitle(item.title);
  const suggested = item.filePath ?? (/\.sql$/i.test(title) ? title : `${title}.sql`);
  const picked = await save({ title: translate("workspace.dialog.saveAs"), defaultPath: suggested, filters: SQL_FILTERS });
  if (!picked) return false;
  return writeFile(item, withSqlExtension(picked));
}

// Ctrl+S: un archivo se sobrescribe en su ruta; una consola todavia no
// tiene ruta, asi que pide una (como un archivo "sin titulo" de un editor).
export async function saveConsole(item: QueryConsole): Promise<boolean> {
  if (!item.filePath) return saveConsoleAs(item);
  return writeFile(item, item.filePath);
}

// Abre (o activa, si ya esta abierto) el archivo en una pestaña. Si ya
// hay una pestaña con ese archivo no se relee el disco: pisaria lo que se
// este editando.
export async function openSqlFileAtPath(profileId: string, path: string): Promise<void> {
  const alreadyOpen = get(queryConsoles).consoles.some(
    (item) => item.profileId === profileId && item.filePath === path,
  );
  if (alreadyOpen) {
    openSqlFileConsole(profileId, path, "");
    return;
  }
  // El encoding detectado (text_encoding.rs): se guarda en el mismo.
  const file = await invoke<{ contents: string; encoding: TextEncoding }>("read_sql_file", { path });
  openSqlFileConsole(profileId, path, file.contents, file.encoding);
}

export async function openSqlFileWithDialog(profileId: string): Promise<boolean> {
  const picked = await open({ title: translate("workspace.dialog.openFile"), multiple: false, directory: false, filters: SQL_FILTERS });
  if (typeof picked !== "string") return false;
  await openSqlFileAtPath(profileId, picked);
  return true;
}

export async function pickSqlFolder(): Promise<string | null> {
  const picked = await open({ title: translate("workspace.dialog.openFolder"), multiple: false, directory: true });
  return typeof picked === "string" ? picked : null;
}

export function listSqlDir(path: string): Promise<SqlDirEntry[]> {
  return invoke<SqlDirEntry[]>("list_sql_dir", { path });
}

export function createSqlFile(dir: string, name: string): Promise<string> {
  return invoke<string>("create_sql_file", { dir, name });
}

export async function renameSqlFile(path: string, newName: string): Promise<string> {
  const newPath = await invoke<string>("rename_sql_file", { path, newName });
  if (newPath !== path) retargetQueryConsoleFile(path, newPath);
  return newPath;
}

export async function trashSqlFile(path: string): Promise<void> {
  await invoke("trash_sql_file", { path });
  detachQueryConsoleFile(path);
}

// Renombra el archivo en disco y actualiza la pestaña con la ruta nueva.
export async function renameConsoleFile(id: string, newName: string): Promise<void> {
  const item = get(queryConsoles).consoles.find((candidate) => candidate.id === id);
  if (!item?.filePath) return;
  if (newName.trim() === fileNameFromPath(item.filePath)) return;
  await renameSqlFile(item.filePath, newName);
}
