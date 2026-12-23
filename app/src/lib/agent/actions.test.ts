import { describe, expect, it, vi } from "vitest";
import { createAgentActions, type AgentWorkspace } from "./actions";
import type { DatabaseExplorer } from "$lib/types";

const table = (name: string) => ({ name, kind: "table" });
const explorer = {
  availableSchemas: ["shop", "archive", "oculto"],
  schemas: [
    { schema: "shop", tables: [table("cobros"), table("orders"), table("Clientes")] },
    { schema: "archive", tables: [table("cobros"), table("Pagos"), table("pagos")] },
  ],
} as unknown as DatabaseExplorer;

function workspace(overrides: Partial<AgentWorkspace> = {}) {
  const openTable = vi.fn(() => "tab-1");
  const run = createAgentActions({ explorer: () => explorer, openTable, ...overrides });
  return { openTable, run: (name: string, args: unknown) => run(name, args, new AbortController().signal) };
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
