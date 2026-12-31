// Los reportes de la app: los lee del backend y los muestra como pestañas.
import { get } from "svelte/store";
import { backendText, invoke } from "$lib/backend";
import { cancelQuery } from "$lib/queryExecution";
import { engineOf, homeExplorer, homeProfile, openConnection } from "$lib/stores/connection";
import { windowSpace } from "$lib/stores/spaces";
import { closeQueryConsole, openSurfaceConsole, queryConsoles, renameQueryConsole } from "$lib/stores/queryConsoles";
import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import type { QueryColumn } from "$lib/types";
import { createSurfaces, type DatasetFailure, type ReadDataset, type Reader } from "./surfaces";

type DatasetRun =
  | { type: "rows"; columns: QueryColumn[]; rows: (string | null)[][]; truncated: boolean }
  | ({ type: "failed"; message: unknown } & Omit<DatasetFailure, "message">);

// Un pedido que se puede cancelar mientras corre.
async function cancellable<T>(signal: AbortSignal, ask: (executionId: string) => Promise<T>): Promise<T> {
  const executionId = crypto.randomUUID();
  const stop = () => void cancelQuery(executionId);
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await ask(executionId);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

// `limit`: mas filas que las de un reporte (resaltar compara con la grilla).
export const readFrom = (generation: number | null, limit?: number): ReadDataset => async (sql, params, signal) => {
  if (generation === null) {
    return {
      message: backendText({ key: "noActiveConnection" }),
      offline: true,
      agent: { code: "no_connection", message: "This window has no database connection." },
    };
  }
  return cancellable(signal, async (executionId) => {
    const run = await invoke<DatasetRun>("read_report_dataset", { request: { sql, params, generation, executionId, ...(limit ? { limit } : {}) } });
    if (run.type === "failed") return { message: backendText(run.message), offline: run.offline, agent: run.agent };
    return { columns: run.columns.map((column) => column.name), rows: run.rows, truncated: run.truncated, total: null };
  });
};

const countFrom = (generation: number | null): Reader["count"] => (sql, params, signal) =>
  cancellable(signal, (executionId) => invoke<number | null>("count_report_dataset", { request: { sql, params, generation, executionId } }));

// Una pestaña nueva pasa al frente salvo que el usuario este escribiendo en
// un editor: ahi se crea detras y su loader avisa.
export const typing = () => !!document.activeElement?.closest(".cm-editor");

let returnTo: string | undefined;

// La conexion que lee un reporte: la nombrada o la principal de la ventana.
function explorerOf(connection: string | null) {
  return connection === null ? get(homeExplorer) : (openConnection(connection)?.explorer ?? null);
}

export const surfaces = createSurfaces({
  connect(connection) {
    const source = explorerOf(connection)?.context.generation ?? null;
    return { source, read: readFrom(source), count: countFrom(source) };
  },
  lexical: (connection) => engineOf(explorerOf(connection ?? null))?.lexical ?? STANDARD_LEXICAL,
}, {
  open(definition, connection) {
    const spaceId = get(windowSpace)!;
    returnTo = get(queryConsoles).activeByProfile[spaceId];
    return openSurfaceConsole(spaceId, definition.title, definition.kind, !typing(), connection ?? get(homeProfile)!.id);
  },
  close(id) {
    const item = get(queryConsoles).consoles.find((other) => other.id === id);
    if (item) closeQueryConsole(item.profileId, id, returnTo);
  },
  rename: renameQueryConsole,
});

// Cerrada la pestaña, por donde sea, no queda nada suyo.
queryConsoles.subscribe(({ consoles }) => {
  const open = new Set(consoles.map((item) => item.id));
  for (const id of Object.keys(get(surfaces))) if (!open.has(id)) surfaces.forget(id);
});
