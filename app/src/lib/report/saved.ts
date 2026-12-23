// Los reportes guardados. El dueño de lo que hay en disco es el backend
// (services/artifacts.rs); esto lo lista, guarda lo abierto y lo vuelve a abrir.
import { get, writable } from "svelte/store";
import { save } from "@tauri-apps/plugin-dialog";
import { invoke } from "$lib/backend";
import { translate } from "$lib/i18n";
import { activateQueryConsole } from "$lib/stores/queryConsoles";
import type { SqlLexical } from "$lib/sqlStatements";
import type { Page } from "./export";
import { checkValue } from "./patch";
import { surfaces } from "./reports";
import type { SurfaceDefinition } from "./schema";
import { Interrupted, isSaved, type Stored, type Surface } from "./surfaces";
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

export async function refreshSaved(profileId: string): Promise<void> {
  if (get(savedReports).profileId !== profileId) savedReports.set({ profileId, items: [] });
  const items = await invoke<SavedReport[]>("list_saved_reports", { profile: profileId });
  // Si mientras tanto cambio la conexion, esta lista ya no es la suya.
  savedReports.update((state) => (state.profileId === profileId ? { profileId, items } : state));
}

const storedOf = ({ definition, values, compare, sources }: Surface): Stored => ({ definition, values, compare, sources });

export async function saveSurface(id: string, profileId: string): Promise<void> {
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

export async function openSaved(item: SavedReport): Promise<void> {
  const open = Object.values(get(surfaces)).find((surface) => surface.saved?.id === item.id);
  if (open) {
    activateQueryConsole(item.profile, open.id);
    return;
  }
  const { manifest, content } = await invoke<{ manifest: SavedReport; content: unknown }>("read_saved_report", { id: item.id });
  let stored: Stored;
  try {
    stored = readStored(content, surfaces.lexical());
  } catch {
    throw new Error(translate("report.unreadable", { title: item.title }));
  }
  const { definition, values, compare, sources } = stored;
  const charts = definition.nodes.some((node) => node.type === "lineChart");
  try {
    await surfaces.create(definition, {
      sources,
      stored: { id: manifest.id, version: manifest.version, values, compare },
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
  for (const surface of Object.values(get(surfaces))) if (surface.saved?.id === item.id) surfaces.setSaved(surface.id, null);
  await refreshSaved(item.profile);
}

// --- Usos ------------------------------------------------------------------
// Cada lectura y cada exportacion de una version guardada queda anotada junto
// a ella, sin filas. Lo que aun no se guardo no se anota.
function log(surface: Surface, event: "run" | "html" | "print", error: string | null = null) {
  if (!surface.saved) return;
  const datasets = Object.entries(surface.data).map(([id, data]) => ({ id, rows: data.rows.length, truncated: data.truncated }));
  const used = { version: surface.saved.version, event, values: surface.values, datasets, error };
  // Un registro que falla no frena lo que se hacia.
  invoke("log_report_use", { id: surface.saved.id, used }).catch(() => {});
}

const seen = new Map<string, { at: number | null; notice: unknown }>();
surfaces.subscribe((all) => {
  for (const id of seen.keys()) if (!all[id]) seen.delete(id);
  for (const surface of Object.values(all)) {
    const last = seen.get(surface.id);
    seen.set(surface.id, { at: surface.at, notice: surface.notice });
    if (surface.at !== null && surface.at !== (last?.at ?? null)) log(surface, "run");
    else if (surface.notice && surface.notice !== last?.notice) log(surface, "run", surface.notice.kind);
  }
});

// --- Exportar ----------------------------------------------------------------
export async function saveHtml(surface: Surface, page: () => Promise<{ page: Page; html: string }>): Promise<boolean> {
  const name = surface.definition.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "reporte";
  const path = await save({ title: translate("report.saveHtml"), defaultPath: `${name}.html`, filters: [{ name: "HTML", extensions: ["html"] }] });
  if (!path) return false;
  const { html } = await page();
  await invoke("write_report_html", { path: /\.html$/i.test(path) ? path : `${path}.html`, contents: html });
  log(surface, "html");
  return true;
}

export const logPrint = (surface: Surface) => log(surface, "print");
