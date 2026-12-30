import { beforeEach, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import type { ConnectionProfile } from "./connectionProfiles";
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
  disconnect,
  engineOf,
  explorerFor,
  explorerLoading,
  homeExplorer,
  openConnection,
  refreshCatalog,
  reloadExplorer,
  reset,
  spaceConnections,
  targetProfileId,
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

const open = (profileId: string, explorerOf: DatabaseExplorer | null, tables: CatalogTable[] = []) => ({
  profileId, explorer: explorerOf, tables, connecting: false, error: null, loading: false, sessions: {},
});
const second = { ...explorer("billing"), context: { ...CONTEXT, connection: 2, generation: 2, engineId: "postgres" as const } };

beforeEach(() => {
  invoke.mockReset();
  reset();
  invoke.mockReset();
  connection.set({ connected: true, connecting: false, tableCount: 1, profileId: "old", error: null });
  spaceConnections.set([open("old", oldExplorer, oldTables)]);
});

it("conserva ambas vistas del catalogo si falla list_tables", async () => {
  invoke.mockResolvedValueOnce(newExplorer).mockRejectedValueOnce(new Error("fallo"));
  await expect(refreshCatalog()).rejects.toThrow("fallo");
  expect(get(databaseExplorer)).toBe(oldExplorer);
  expect(get(catalogTables)).toBe(oldTables);
  expect(get(explorerLoading)).toBe(false);
});

it("descarta los resultados si la conexion se cierra durante el refresh", async () => {
  let finish!: (tables: CatalogTable[]) => void;
  invoke.mockResolvedValueOnce(newExplorer).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  invoke.mockResolvedValue(undefined);
  const pending = refreshCatalog();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  disconnect("old");
  finish(newTables);
  await pending;
  expect(get(databaseExplorer)).toBeNull();
  expect(get(catalogTables)).toEqual([]);
  expect(get(explorerLoading)).toBe(false);
});

it("dos refrescos seguidos van de a uno: el que leyo antes no repone lo viejo", async () => {
  const answers: ((value: unknown) => void)[] = [];
  invoke.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  const first = refreshCatalog();
  const later = refreshCatalog();
  await vi.waitFor(() => expect(answers).toHaveLength(1));
  answers[0](oldExplorer);
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1](oldTables);
  await first;
  await vi.waitFor(() => expect(answers).toHaveLength(3));
  answers[2](newExplorer);
  await vi.waitFor(() => expect(answers).toHaveLength(4));
  answers[3](newTables);
  await later;
  expect(get(catalogTables)).toBe(newTables);
  expect(get(explorerLoading)).toBe(false);
});

it("publica juntos el explorador y las tablas si ambos pedidos terminan", async () => {
  invoke.mockResolvedValueOnce(newExplorer).mockResolvedValueOnce(newTables);
  await refreshCatalog();
  expect(get(databaseExplorer)?.defaultSchema).toBe("new");
  expect(get(catalogTables)).toBe(newTables);
  expect(get(explorerLoading)).toBe(false);
});

it("going back to the connection list releases every backend connection", async () => {
  spaceConnections.update((items) => [...items, open("billing", second)]);
  invoke.mockResolvedValue(undefined);
  reset();
  await Promise.resolve();
  expect(invoke.mock.calls).toEqual([["disconnect", { connection: 1 }], ["disconnect", { connection: 2 }]]);
  expect(get(connection).connected).toBe(false);
  expect(get(spaceConnections)).toEqual([]);
});

it("lo que se pide lleva la conexion de la que salio, y soltar solo suelta esa", async () => {
  spaceConnections.update((items) => [...items, open("billing", second)]);
  invoke.mockResolvedValueOnce(newExplorer).mockResolvedValueOnce(newTables);
  await refreshCatalog("old");
  expect(invoke.mock.calls.map(([command, args]) => [command, args.connection])).toEqual([
    ["set_visible_schemas", 1],
    ["list_tables", 1],
  ]);
  invoke.mockResolvedValue(undefined);
  disconnect("billing");
  expect(invoke).toHaveBeenLastCalledWith("disconnect", { connection: 2 });
  expect(get(databaseExplorer)?.context.connection).toBe(1);
});

it("lo que se ve es la conexion de la consola; el agente sigue en la de la ventana", () => {
  spaceConnections.update((items) => [...items, open("billing", second, newTables)]);
  targetProfileId.set("billing");
  expect(get(databaseExplorer)).toBe(second);
  expect(get(catalogTables)).toBe(newTables);
  expect(get(activeEngine)).toBe(ENGINES.postgres);
  expect(get(homeExplorer)).toBe(oldExplorer);
});

it("the active engine is the one the backend reports, with its session mode", () => {
  expect(get(activeEngine)).toBe(ENGINES.mysql);
  const mode = { noBackslashEscapes: true };
  spaceConnections.set([open("old", { ...oldExplorer, context: { ...CONTEXT, sessionMode: mode } })]);
  expect(get(activeEngine)?.lexical.backslashEscapes).toBe(false);
  spaceConnections.set([open("old", { ...oldExplorer, context: { ...CONTEXT, engineId: "postgres" } })]);
  expect(get(activeEngine)).toBe(ENGINES.postgres);
  reset();
  expect(get(activeEngine)).toBeNull();
});

it("a SET sql_mode moves only its console to the new session mode, never back", () => {
  const view = (consoleId: string) => explorerFor(openConnection("old"), consoleId);
  const changed = { ...CONTEXT, generation: 2, sessionMode: { noBackslashEscapes: true } };
  applySessionContext("a", changed);
  expect(view("a")?.context).toBe(changed);
  expect(view("a")?.defaultSchema).toBe("old");
  expect(view("a")).toBe(view("a"));
  expect(view("b")).toBe(oldExplorer);
  expect(engineOf(view("a"))?.lexical.backslashEscapes).toBe(false);
  expect(engineOf(view("b"))?.lexical.backslashEscapes).toBe(true);
  // Una respuesta atrasada (de antes de reconectar) no pisa la mas nueva.
  applySessionContext("a", { ...CONTEXT, generation: 1 });
  expect(view("a")?.context).toBe(changed);
  // El de otra conexion, aunque sea mas nuevo, tampoco.
  applySessionContext("a", { ...changed, connection: 2, generation: 9 });
  expect(view("a")?.context).toBe(changed);
  reset();
  applySessionContext("a", changed);
  expect(view("a")).toBeNull();
});

it("recargar con la conexion abierta no reconecta: las consolas conservan su sesion y su transaccion", async () => {
  invoke.mockResolvedValueOnce(newExplorer).mockResolvedValueOnce(newTables);
  await expect(reloadExplorer({ id: "old" } as ConnectionProfile)).resolves.toEqual({ ok: true });
  expect(invoke.mock.calls.map(([command]) => command)).toEqual(["set_visible_schemas", "list_tables"]);
  expect(invoke.mock.calls[0][1]).toMatchObject({ connection: 1, refresh: true });
  expect(get(catalogTables)).toBe(newTables);
});

it("tras recargar, una consola con su propio modo analiza con el catalogo nuevo", () => {
  const session = { ...CONTEXT, generation: 5, sessionMode: { noBackslashEscapes: true } };
  const reloaded = { ...newExplorer, context: { ...CONTEXT, schemaEpoch: 3 } };
  const view = explorerFor({ ...open("old", reloaded), sessions: { a: session } }, "a");
  expect(view?.context).toMatchObject({ generation: 5, schemaEpoch: 3, sessionMode: { noBackslashEscapes: true } });
});
