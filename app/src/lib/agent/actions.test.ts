import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import { describe, expect, it, vi } from "vitest";
import { createAgentActions, type AgentWorkspace } from "./actions";
import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
import type { QueryConsole } from "$lib/stores/queryConsoles";
import type { DatabaseExplorer } from "$lib/types";

const column = { name: "id", comment: "clave de ana@ejemplo.com", dataType: "int", nullable: false, isPrimaryKey: true };
const table = (name: string) => ({ name, kind: "table", columns: [column], foreignKeys: [{ column: "user_id", referencedSchema: "auth", referencedTable: "users", referencedColumn: "id" }], keys: [{ columns: ["id"] }], indexes: [{ columns: ["email"], unique: true }] });
const explorer = {
  context: { engineId: "postgres", generation: 1, server: { label: "PostgreSQL 18" } },
  database: "shop",
  defaultSchema: "shop",
  availableSchemas: ["shop", "archive", "oculto"],
  schemas: [
    { schema: "shop", tables: [table("cobros"), table("orders"), table("Clientes")] },
    { schema: "archive", tables: [table("cobros"), table("Pagos"), table("pagos")] },
  ],
} as unknown as DatabaseExplorer;

const tab = (id: string, extra = {}) => ({ id, title: id, profileId: "p", sql: "", table: null, ...extra }) as unknown as QueryConsole;

function workspace(overrides: Partial<AgentWorkspace> = {}) {
  const spies = {
    openTable: vi.fn(() => "tab-1"),
    createConsole: vi.fn(() => "nueva"),
    focusTab: vi.fn(),
    setSql: vi.fn(async () => {}),
    showTerminal: vi.fn(),
    showResult: vi.fn(async () => {}),
    confirmWrite: vi.fn(),
    shareRows: vi.fn(),
    shareFiles: vi.fn(),
    proposeFile: vi.fn(),
    surfaces: { lexical: () => STANDARD_LEXICAL, find: vi.fn(), create: vi.fn(), update: vi.fn(), beginUpdate: vi.fn(), counted: vi.fn() },
    loadCharts: vi.fn(async () => {}),
  };
  const run = createAgentActions({
    explorer: () => explorer,
    profile: () => ({ name: "Shop", environment: "production", host: "db.interna", username: "admin" }) as ConnectionProfile,
    tabs: () => [
      tab("c1"),
      tab("c2", { filePath: "/home/ana/privado.sql" }),
      tab("t1", { table: { schema: "shop", name: "orders", where: "id = 7", conditions: [] } }),
    ],
    activeTab: () => "c1",
    title: (item) => item.title,
    sql: (id) => `SELECT '${id}'`,
    ...spies,
    ...overrides,
  });
  return { ...spies, run: (name: string, args: unknown = {}) => run(name, args, new AbortController().signal, "codex") };
}

describe("open_table", () => {
  it("abre la unica tabla con ese nombre y devuelve su pestaña, sin filas", async () => {
    const { run, openTable } = workspace();
    expect(await run("open_table", { table: "orders" })).toEqual({
      status: "opened", tabId: "tab-1", schema: "shop", table: "orders", kind: "table",
    });
    expect(openTable).toHaveBeenCalledExactlyOnceWith("shop", "orders");
    expect(await run("open_table", { table: "CLIENTES" })).toMatchObject({ table: "Clientes" });
  });

  it("un nombre en varios esquemas devuelve los candidatos y no abre nada", async () => {
    const { run, openTable } = workspace();
    await expect(run("open_table", { table: "cobros" })).rejects.toMatchObject({
      code: "ambiguous",
      details: { candidates: [{ schema: "shop" }, { schema: "archive" }] },
    });
    expect(openTable).not.toHaveBeenCalled();
    expect(await run("open_table", { schema: "archive", table: "cobros" })).toMatchObject({ schema: "archive" });
  });

  it("un nombre que solo cambia en mayusculas entre esquemas tambien es ambiguo", async () => {
    const other = { ...explorer, schemas: [...explorer.schemas, { schema: "viejo", tables: [table("Orders")] }] } as unknown as DatabaseExplorer;
    const { run, openTable } = workspace({ explorer: () => other });
    await expect(run("open_table", { table: "orders" })).rejects.toMatchObject({ code: "ambiguous" });
    expect(openTable).not.toHaveBeenCalled();
    expect(await run("open_table", { table: "Pagos" })).toMatchObject({ schema: "archive", table: "Pagos" });
  });

  it("sin conexion, sin la tabla o con el esquema oculto no cambia nada", async () => {
    const { run, openTable } = workspace();
    await expect(run("open_table", { table: "nada" })).rejects.toMatchObject({ code: "not_found" });
    await expect(run("open_table", { schema: "oculto", table: "x" })).rejects.toMatchObject({ code: "schema_not_visible" });
    await expect(workspace({ explorer: () => null }).run("open_table", { table: "orders" })).rejects.toMatchObject({
      code: "no_connection",
    });
    await expect(run("toString", {})).rejects.toMatchObject({ code: "unknown_action" });
    expect(openTable).not.toHaveBeenCalled();
  });
});

describe("contexto", () => {
  it("dice que hay abierto y a que base, sin servidor, usuario, rutas, filtros ni SQL de otras consolas", async () => {
    const context = await workspace().run("get_workspace_context");
    expect(context).toMatchObject({
      connection: { name: "Shop", environment: "production", engine: "postgres", database: "shop" },
      schemas: [{ name: "shop", tables: ["cobros", "orders", "Clientes"] }, { name: "archive" }],
      tabs: [{ tabId: "c1", type: "console", active: true }, { tabId: "c2" }, { tabId: "t1", type: "table", table: "orders" }],
      activeSql: { text: "SELECT 'c1'" },
    });
    const text = JSON.stringify(context);
    for (const secret of ["db.interna", "admin", "privado.sql", "SELECT 'c2'", "id = 7"]) expect(text).not.toContain(secret);
  });

  it("un catalogo enorme se corta y lo dice; un SQL enorme tambien", async () => {
    const big = { ...explorer, schemas: [{ schema: "g", tables: Array.from({ length: 5000 }, (_, i) => table(`t${i}`)) }] };
    const context = (await workspace({ explorer: () => big as unknown as DatabaseExplorer, sql: () => "x".repeat(1e6) }).run(
      "get_workspace_context",
    )) as { schemas: { tables: string[]; totalTables: number }[]; activeSql: { truncated: boolean } };
    expect(context.schemas[0]).toMatchObject({ totalTables: 5000 });
    expect(context.activeSql.truncated).toBe(true);
    expect(JSON.stringify(context).length).toBeLessThan(40_000);
  });

  it("el corte no deja medio caracter", async () => {
    const context = (await workspace({ sql: () => "x".repeat(19_999) + "😀" }).run("get_workspace_context")) as { activeSql: { text: string } };
    expect(context.activeSql.text).toBe("x".repeat(19_999));
  });

  it("describe_table da la estructura, con el schema de cada referencia y sin prometer lo que un indice no garantiza", async () => {
    expect(await workspace().run("describe_table", { table: "orders" })).toMatchObject({
      schema: "shop", columns: [{ name: "id", type: "int", primaryKey: true }], uniqueKeys: [["id"]],
      foreignKeys: [{ column: "user_id", references: "auth.users.id" }],
    });
    // Un comentario es texto libre de la base.
    expect(JSON.stringify(await workspace().run("describe_table", { table: "orders" }))).not.toContain("ana@");
  });
});

describe("consolas y pestañas", () => {
  it("escribir SQL no toca una tabla ni una pestaña que no existe", async () => {
    const { run, setSql, focusTab } = workspace();
    expect(await run("set_editor_sql", { tabId: "c2", sql: "SELECT 1" })).toEqual({ status: "written", tabId: "c2" });
    await expect(run("set_editor_sql", { tabId: "t1", sql: "x" })).rejects.toMatchObject({ code: "not_a_console" });
    await expect(run("set_editor_sql", { tabId: "de-otra-ventana", sql: "x" })).rejects.toMatchObject({ code: "not_found" });
    await expect(run("focus_tab", { tabId: "de-otra-ventana" })).rejects.toMatchObject({ code: "not_found" });
    await expect(workspace({ tabs: () => [tab("c3", { textPending: true })] }).run("set_editor_sql", { tabId: "c3", sql: "x" })).rejects.toMatchObject({
      code: "not_ready",
      retryable: true,
    });
    expect(setSql).toHaveBeenCalledExactlyOnceWith("c2", "SELECT 1");
    expect(focusTab).not.toHaveBeenCalled();
  });

  it("crea una consola con su SQL, y sin conexion no", async () => {
    const { run, createConsole } = workspace();
    expect(await run("create_console", { sql: "SELECT 1" })).toEqual({ status: "created", tabId: "nueva" });
    expect(createConsole).toHaveBeenCalledWith("SELECT 1");
    await expect(workspace({ explorer: () => null }).run("create_console")).rejects.toMatchObject({ code: "no_connection" });
  });
});
