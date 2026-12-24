import { describe, expect, it, vi } from "vitest";
import type { AgentWorkspace } from "./actions";
import { workspaceContext } from "./context";
import { dataActions, similarTables } from "./dataActions";
import type { ExplorerTable } from "$lib/types";

const tables = (...names: string[]) => names.map((name) => ({ name })) as ExplorerTable[];

describe("filas de una grilla para el agente", () => {
  it("nombra las otras tablas a las que se pudo referir el usuario", () => {
    const schemas = [{ schema: "ventas", tables: tables("facturas", "factura_detalle", "clientes") }, { schema: "compras", tables: tables("FacturasProveedor", "facturas") }];
    expect(similarTables(schemas, "ventas", "facturas")).toEqual(["ventas.factura_detalle", "compras.FacturasProveedor", "compras.facturas"]);
    expect(similarTables(schemas, "ventas", "clientes")).toEqual([]);
  });

  it("cuenta lo resaltado y avisa de lo que no se ve", async () => {
    const data = { mark: vi.fn(async () => ({ matches: 7, inSight: 5 })), unmark: vi.fn() };
    const actions = dataActions({ data, explorer: () => ({}) } as unknown as AgentWorkspace);
    const signal = new AbortController().signal;
    expect(await actions.mark_rows({ tabId: "d1", where: " edad > 20 " }, signal)).toMatchObject({ status: "marked", matches: 7, inSight: 5, hint: expect.any(String) });
    expect(data.mark).toHaveBeenCalledWith("d1", "edad > 20", "edad > 20", signal);
    expect(await actions.mark_rows({ tabId: "d1" }, signal)).toEqual({ status: "cleared" });
    expect(data.unmark).toHaveBeenCalledWith("d1");
  });

  it("el contexto dice en que va la grilla, sin una sola fila", () => {
    const tab = { id: "d1", title: "Usuarios", table: null, surface: "data" };
    const steps = [{ label: "usuarios", sql: "SELECT 1" }, { label: "mayores", sql: "SELECT 2" }];
    const context = workspaceContext({
      explorer: () => null, profile: () => null, tabs: () => [tab], activeTab: () => "d1", title: () => "Usuarios", sql: () => "",
      surfaces: { find: () => null },
      data: { of: () => ({ steps, at: 1, mark: { label: "de Quito", total: 4 }, proposal: "claude" }), selectedRows: () => [0, 2], pending: () => 3, shared: () => false, seen: () => {} },
    } as unknown as AgentWorkspace);
    expect(context.tabs[0]).toMatchObject({
      type: "data",
      steps: [{ label: "usuarios" }, { label: "mayores", sql: "SELECT 2", current: true }],
      markedRows: { label: "de Quito", matches: 4 },
      selectedRows: 2,
      unappliedChanges: { rows: 3, by: "you" },
    });
  });
});
