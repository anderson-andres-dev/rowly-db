import { beforeEach, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import type { CatalogTable, ConnectionEngineContext, DatabaseExplorer } from "$lib/types";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("$lib/backend", () => ({ invoke, backendText: (value: unknown) => String(value) }));

import { ENGINES } from "$lib/engines";
import {
  activeEngine,
  applySessionContext,
  catalogTables,
  connection,
  databaseExplorer,
  explorerLoading,
  refreshCatalog,
  reset,
} from "./connection";

const CONTEXT: ConnectionEngineContext = {
  connection: 1,
  generation: 1,
  engineId: "mysql",
  server: { engine: "mysql", version: [8, 4, 0], label: "MySQL 8.4.0" },
  sessionMode: { noBackslashEscapes: false },
  line: { id: "8.4", revision: 1, origin: "included" },
  reservedWords: [],
  schemaEpoch: 0,
  support: null,
  verification: "unverified",
};

function explorer(schema: string): DatabaseExplorer {
  return {
    context: CONTEXT, tls: { encrypted: false, detail: null, fellBack: false },
    defaultSchema: schema, availableSchemas: [schema], database: null, availableDatabases: [],
    schemas: [{ schema, tables: [], routines: [], sequences: [], events: [], warnings: [] }],
  };
}

const oldExplorer = explorer("old");
const newExplorer = explorer("new");
const oldTables = [{ schema: "old", name: "t" }] as CatalogTable[];
const newTables = [{ schema: "new", name: "t" }] as CatalogTable[];

beforeEach(() => {
  invoke.mockReset();
  reset();
  connection.set({ connected: true, connecting: false, tableCount: 1, profileId: "old", error: null });
  databaseExplorer.set(oldExplorer);
  catalogTables.set(oldTables);
});

it("conserva ambas vistas del catalogo si falla list_tables", async () => {
  invoke.mockResolvedValueOnce(newExplorer).mockRejectedValueOnce(new Error("fallo"));
  await expect(refreshCatalog()).rejects.toThrow("fallo");
  expect(get(databaseExplorer)).toBe(oldExplorer);
  expect(get(catalogTables)).toBe(oldTables);
  expect(get(explorerLoading)).toBe(false);
});

it("descarta los resultados si cambia la conexion durante el refresh", async () => {
  let finish!: (tables: CatalogTable[]) => void;
  invoke.mockResolvedValueOnce(newExplorer).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const pending = refreshCatalog();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  connection.set({ connected: true, connecting: false, tableCount: 1, profileId: "other", error: null });
  databaseExplorer.set(oldExplorer);
  catalogTables.set(oldTables);
  finish(newTables);
  await pending;
  expect(get(databaseExplorer)).toBe(oldExplorer);
  expect(get(catalogTables)).toBe(oldTables);
  expect(get(explorerLoading)).toBe(false);
});

it("publica juntos el explorador y las tablas si ambos pedidos terminan", async () => {
  invoke.mockResolvedValueOnce(newExplorer).mockResolvedValueOnce(newTables);
  await refreshCatalog();
  expect(get(databaseExplorer)?.defaultSchema).toBe("new");
  expect(get(catalogTables)).toBe(newTables);
  expect(get(explorerLoading)).toBe(false);
});

it("going back to the connection list releases the backend's connection", async () => {
  invoke.mockReset();
  reset();
  await Promise.resolve();
  expect(invoke).toHaveBeenCalledWith("disconnect", { connection: 1 });
  expect(get(connection).connected).toBe(false);
});

it("lo que se pide lleva la conexion de la que salio, y soltar solo suelta esa", async () => {
  invoke.mockReset();
  invoke.mockResolvedValueOnce(newExplorer).mockResolvedValueOnce(newTables);
  await refreshCatalog();
  expect(invoke.mock.calls.map(([command, args]) => [command, args.connection])).toEqual([
    ["set_visible_schemas", 1],
    ["list_tables", 1],
  ]);
  reset();
  expect(invoke).toHaveBeenLastCalledWith("disconnect", { connection: 1 });
});

it("the active engine is the one the backend reports, with its session mode", () => {
  expect(get(activeEngine)).toBe(ENGINES.mysql);
  databaseExplorer.set({ ...oldExplorer, context: { ...CONTEXT, sessionMode: { noBackslashEscapes: true } } });
  expect(get(activeEngine)?.lexical.backslashEscapes).toBe(false);
  databaseExplorer.set({ ...oldExplorer, context: { ...CONTEXT, engineId: "postgres" } });
  expect(get(activeEngine)).toBe(ENGINES.postgres);
  reset();
  expect(get(activeEngine)).toBeNull();
});

it("a SET sql_mode in the console moves the editor to the new session mode, never back", () => {
  const changed = { ...CONTEXT, generation: 2, sessionMode: { noBackslashEscapes: true } };
  applySessionContext(changed);
  expect(get(databaseExplorer)?.context).toBe(changed);
  expect(get(databaseExplorer)?.defaultSchema).toBe("old");
  expect(get(activeEngine)?.lexical.backslashEscapes).toBe(false);
  // Una respuesta atrasada (de antes de reconectar) no pisa la mas nueva.
  applySessionContext({ ...CONTEXT, generation: 1 });
  expect(get(databaseExplorer)?.context).toBe(changed);
  // El de otra conexion, aunque sea mas nuevo, tampoco.
  applySessionContext({ ...changed, connection: 2, generation: 9 });
  expect(get(databaseExplorer)?.context).toBe(changed);
  reset();
  applySessionContext(changed);
  expect(get(databaseExplorer)).toBeNull();
});
