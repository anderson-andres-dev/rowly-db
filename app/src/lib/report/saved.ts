// Los reportes guardados. El dueño de lo que hay en disco es el backend
// (services/artifacts.rs); esto lo lista, guarda lo abierto y lo vuelve a abrir.
import { get, writable } from "svelte/store";
import { save } from "@tauri-apps/plugin-dialog";
import { invoke } from "$lib/backend";
import { translate } from "$lib/i18n";
import { activateQueryConsole, queryConsoles } from "$lib/stores/queryConsoles";
import type { SqlLexical } from "$lib/sqlStatements";
import type { Page } from "./export";
import { checkValue } from "./patch";
import { surfaces } from "./reports";
import type { SurfaceDefinition } from "./schema";
import { Interrupted, isSaved, isSavedDefinition, type Stored, type Surface } from "./surfaces";
import { Invalid, validateDefinition } from "./validate";

export interface SavedReport {
  id: string;
  kind: SurfaceDefinition["kind"];
  title: string;
  profile: string;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export const savedReports = writable<{ profileId: string | null; items: SavedReport[] }>({ profileId: null, items: [] });

// Una lista pedida antes de guardar no cuenta lo guardado: solo vale la ultima.
let turn = 0;

// Los de todas las conexiones pedidas, en una sola lista.
export async function refreshSaved(profiles: string | string[]): Promise<void> {
  // Con una sola que ya esta listada, se recarga la lista entera.
  const listed = get(savedReports).profileId?.split(" ") ?? [];
  const ids = typeof profiles === "string" && listed.includes(profiles) ? listed : [profiles].flat();
  const profileId = ids.join(" ");
  const mine = ++turn;
  if (get(savedReports).profileId !== profileId) savedReports.set({ profileId, items: [] });
  const items = (await Promise.all(ids.map((profile) => invoke<SavedReport[]>("list_saved_reports", { profile })))).flat();
  if (mine !== turn) return;
  savedReports.set({ profileId, items });
  // Lo que otra ventana mando a la papelera ya no esta guardado.
  for (const { id, saved } of Object.values(get(surfaces))) {
    if (saved && ids.includes(saved.profile) && !items.some((item) => item.id === saved.id)) surfaces.setSaved(id, null);
  }
}

const storedOf = ({ definition, values, compare, sources }: Surface): Stored => ({ definition, values, compare, sources });

// Un guardado a la vez por reporte: dos seguidos partirian de la misma version.
const saving = new Map<string, Promise<void>>();

export function saveSurface(id: string, profileId: string): Promise<void> {
  const running = saving.get(id) ?? write(id, profileId).finally(() => saving.delete(id));
  saving.set(id, running);
  return running;
}

async function write(id: string, profileId: string): Promise<void> {
  const surface = surfaces.find(id);
  if (!surface || surface.busy?.what === "create" || isSaved(surface)) return;
  const stored = storedOf(surface);
  try {
    const saved = await invoke<SavedReport>("save_report", {
      request: {
        id: surface.saved?.id ?? crypto.randomUUID(),
        kind: stored.definition.kind,
        title: stored.definition.title,
        profile: profileId,
        baseVersion: surface.saved?.version ?? 0,
        content: stored,
      },
    });
    turn++;
    surfaces.setSaved(id, saved, stored);
  } catch (error) {
    // Otra ventana lo guardo o lo quito: lo de aqui no se pierde, y volver a
    // guardar crea una copia.
    if (error === translate("backend.report.savedElsewhere")) surfaces.setSaved(id, null);
    throw error;
  }
  await refreshSaved(profileId);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// Lo que habia en el archivo, comprobado como si viniera del agente: alguien
// pudo tocarlo. Un valor que ya no vale vuelve al de la definicion.
export function readStored(content: unknown, lexical: SqlLexical): Stored {
  if (!isRecord(content) || !isRecord(content.definition)) throw new Invalid(["definition"]);
  const definition = validateDefinition(content.definition as unknown as SurfaceDefinition, lexical);
  const chosen = isRecord(content.values) ? content.values : {};
  const values = Object.fromEntries(
    (definition.kind === "report" ? definition.parameters : []).map((parameter) => {
      const value = chosen[parameter.id];
      const valid = (value === null || typeof value === "string") && checkValue(parameter, value) === null;
      return [parameter.id, valid ? value : (parameter.value ?? null)];
    }),
  );
  const sources = Object.entries(isRecord(content.sources) ? content.sources : {}).flatMap(([node, source]) =>
    isRecord(source) && ["tabId", "sql", "title"].every((name) => typeof source[name] === "string") ? [[node, source as Stored["sources"][string]] as const] : [],
  );
  return { definition, values, compare: content.compare === true, sources: Object.fromEntries(sources) };
}

const opening = new Map<string, Promise<void>>();

export function openSaved(item: SavedReport): Promise<void> {
  const running = opening.get(item.id) ?? readAndOpen(item).finally(() => opening.delete(item.id));
  opening.set(item.id, running);
  return running;
}

async function readAndOpen(item: SavedReport): Promise<void> {
  const open = Object.values(get(surfaces)).find((surface) => surface.saved?.id === item.id);
  if (open) {
    const tab = get(queryConsoles).consoles.find((console) => console.id === open.id);
    if (tab) activateQueryConsole(tab.profileId, tab.id);
    return;
  }
  const { manifest, content } = await invoke<{ manifest: SavedReport; content: unknown }>("read_saved_report", { id: item.id });
  let stored: Stored;
  try {
    stored = readStored(content, surfaces.lexical(item.profile));
  } catch {
    throw new Error(translate("report.unreadable", { title: item.title }));
  }
  const { definition, values, compare, sources } = stored;
  const charts = definition.nodes.some((node) => node.type === "lineChart" || node.type === "chart");
  try {
    await surfaces.create(definition, {
      sources,
      connection: item.profile,
      stored: { id: manifest.id, version: manifest.version, profile: item.profile, values, compare },
      prepare: charts ? () => import("./chart") : undefined,
    });
  } catch (error) {
    if (error instanceof Interrupted) return;
    // Lo que no encaja lo explica en ingles para el agente: aqui basta saber
    // que la base cambio.
    if (error instanceof Invalid) throw new Error(translate("report.changedColumns", { title: item.title }));
    throw error;
  }
}

export async function trashSaved(item: SavedReport): Promise<void> {
  await invoke("trash_saved_report", { id: item.id });
  await refreshSaved(item.profile);
}

// Los de una conexion que se elimina: sin ella no hay desde donde abrirlos.
export async function trashAllSaved(profileId: string): Promise<void> {
  const items = await invoke<SavedReport[]>("list_saved_reports", { profile: profileId });
  for (const { id } of items) await invoke("trash_saved_report", { id });
}

// --- Usos ------------------------------------------------------------------
// Cada lectura y cada exportacion de una version guardada queda anotada junto
// a ella, sin filas. Lo que aun no se guardo no se anota.
function log(surface: Surface, event: "run" | "html" | "print", error: string | null = null) {
  if (!surface.saved || !isSavedDefinition(surface)) return;
  const datasets = Object.entries(surface.data).map(([id, data]) => ({ id, rows: data.rows.length, truncated: data.truncated }));
  const used = { version: surface.saved.version, event, values: surface.values, datasets, error };
  // Un registro que falla no frena lo que se hacia.
  invoke("log_report_use", { id: surface.saved.id, used }).catch(() => {});
}

// Deshacer vuelve a una hora anterior: solo cuenta una lectura mas nueva.
const seen = new Map<string, { at: number; notice: unknown }>();
surfaces.subscribe((all) => {
  for (const id of seen.keys()) if (!all[id]) seen.delete(id);
  for (const surface of Object.values(all)) {
    const last = seen.get(surface.id);
    const at = Math.max(surface.at ?? 0, last?.at ?? 0);
    seen.set(surface.id, { at, notice: surface.notice });
    if (at > (last?.at ?? 0)) log(surface, "run");
    else if (surface.notice && surface.notice !== last?.notice) log(surface, "run", surface.notice.kind);
  }
});

// --- Exportar ----------------------------------------------------------------
export async function saveHtml(surface: Surface, page: () => Promise<{ page: Page; html: string }>): Promise<boolean> {
  const name = surface.definition.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "reporte";
  const path = await save({ title: translate("report.saveHtml"), defaultPath: `${name}.html`, filters: [{ name: "HTML", extensions: ["html"] }] });
  if (!path) return false;
  const { html } = await page();
  // El dialogo ya pregunto si se reemplaza, salvo que la extension la ponga yo.
  const named = /\.html$/i.test(path);
  await invoke("write_report_html", { path: named ? path : `${path}.html`, contents: html, replace: named });
  log(surface, "html");
  return true;
}

export const logPrint = (surface: Surface) => log(surface, "print");
