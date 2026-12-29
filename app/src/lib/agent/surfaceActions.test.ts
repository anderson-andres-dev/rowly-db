import { describe, expect, it, vi } from "vitest";
import { createAgentActions, type AgentWorkspace } from "./actions";
import { reportContent, rowsOf } from "$lib/report/fixtures";
import { createSurfaces, type ReadDataset } from "$lib/report/surfaces";
import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import type { QueryConsole } from "$lib/stores/queryConsoles";
import type { DatabaseExplorer } from "$lib/types";

const sql = "SELECT c.name, SUM(o.total)\nFROM customers c JOIN orders o ON o.customer_id = c.id\nWHERE o.paid GROUP BY c.name";
const read: ReadDataset = async (text) =>
  text.includes("monthly") ? rowsOf(["month", "total"], ["2026-01", "7"]) : text.includes("customers") ? rowsOf(["city"], ["Quito"]) : rowsOf(["name", "total"], ["Secreta S. A.", "7"]);

function setup(reader: ReadDataset = read) {
  const tabs = [{ id: "c1", title: "consola_1", table: null }] as QueryConsole[];
  const surfaces = createSurfaces({ connect: () => ({ source: 1, read: reader, count: async () => 1240 }), lexical: () => STANDARD_LEXICAL }, {
    open: (definition) => (tabs.push({ id: "s1", title: definition.title, table: null, surface: definition.kind } as QueryConsole), "s1"),
    close: () => void tabs.pop(),
    rename: () => {},
  });
  const loadCharts = vi.fn(async () => {});
  const run = createAgentActions({
    explorer: () => ({ context: { engineId: "postgres", server: {} }, schemas: [] }) as unknown as DatabaseExplorer,
    profile: () => null,
    tabs: () => tabs,
    activeTab: () => "c1",
    title: (tab: QueryConsole) => tab.title,
    sql: () => sql,
    surfaces,
    loadCharts,
  } as unknown as AgentWorkspace);
  const signal = new AbortController().signal;
  return { surfaces, loadCharts, tabs, run: (name: string, args: unknown = {}) => run(name, args, signal, "claude") as Promise<any> };
}

describe("reportes del agente", () => {
  it("crear devuelve cuantas filas hubo, nunca las filas", async () => {
    const { run, loadCharts } = setup();
    const created = await run("create_report", { definition: reportContent() });
    expect(created).toMatchObject({ status: "created", surfaceId: "s1", revision: 1, datasets: expect.arrayContaining([{ id: "clients", rows: 1 }]) });
    expect(loadCharts).toHaveBeenCalledOnce();
    expect(JSON.stringify([created, await run("get_report", { surfaceId: "s1" }), await run("get_workspace_context")])).not.toContain("Secreta");
  });

  it("un valor que el usuario eligio de la base no llega al agente", async () => {
    const { run, surfaces } = setup();
    await run("create_report", { definition: reportContent() });
    await surfaces.setValues("s1", { values: { city: "Quito" } });
    expect((await run("get_report", { surfaceId: "s1" })).values).toEqual({ month: "2026-01", city: "(chosen by the user)" });
  });

  it("una definicion invalida devuelve todos los errores y no abre nada", async () => {
    const { run, tabs } = setup();
    const definition = reportContent();
    definition.nodes[0].dataset = "nada";
    definition.nodes[1].parameter = "nada";
    await expect(run("create_report", { definition })).rejects.toMatchObject({ code: "invalid_definition", retryable: true, details: { errors: [expect.any(String), expect.any(String)] } });
    expect(tabs).toHaveLength(1);
  });

  it("un dataset que falla se cuenta con su codigo", async () => {
    const { run, tabs } = setup(async () => ({ message: "clave (ana@x.test) duplicada", offline: false, agent: { code: "42P01", message: "undefined table" } }));
    const failure = await run("create_report", { definition: reportContent() }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "42P01", message: expect.stringContaining("undefined table") });
    expect(JSON.stringify([failure, (failure as Error).message])).not.toContain("ana@x.test");
    expect(tabs).toHaveLength(1);
  });

  it("actualizar exige la revision vigente", async () => {
    const { run } = setup();
    await run("create_report", { definition: reportContent() });
    const operations = [{ op: "setTitle", title: "Pagos" }];
    expect(await run("update_report", { surfaceId: "s1", baseRevision: 1, operations })).toMatchObject({ status: "updated", revision: 2 });
    await expect(run("update_report", { surfaceId: "s1", baseRevision: 1, operations })).rejects.toMatchObject({ code: "conflict", details: { revision: 2 } });
    await expect(run("update_report", { surfaceId: "c1", baseRevision: 1, operations })).rejects.toMatchObject({ code: "not_found" });
  });

  it("avisar del cambio marca la pieza y exige la revision vigente", async () => {
    const { run, surfaces } = setup();
    await run("create_report", { definition: reportContent() });
    await expect(run("begin_update", { surfaceId: "s1", baseRevision: 7 })).rejects.toMatchObject({ code: "conflict" });
    await expect(run("begin_update", { surfaceId: "c1", baseRevision: 1 })).rejects.toMatchObject({ code: "not_found" });
    expect(await run("begin_update", { surfaceId: "s1", baseRevision: 1, nodes: ["rank"] })).toEqual({ status: "started", surfaceId: "s1", revision: 1 });
    expect(surfaces.find("s1")!.pending).toEqual({ nodes: ["rank"], page: false });
    surfaces.cancel("s1");
    await expect(run("update_report", { surfaceId: "s1", baseRevision: 1, operations: [{ op: "setTitle", title: "Pagos" }] })).rejects.toMatchObject({ code: "cancelled" });
  });

  it("la pieza señalada aparece en el contexto", async () => {
    const { run, surfaces } = setup();
    await run("create_report", { definition: reportContent() });
    surfaces.select("s1", "rank");
    expect((await run("get_workspace_context")).tabs[1]).toMatchObject({ type: "report", surfaceId: "s1", revision: 1, selectedNode: { id: "rank", label: "Clientes" } });
  });
});

describe("explicaciones del agente", () => {
  const steps = (code: string, tabId = "c1") => ({
    definition: { title: "Los cobros", nodes: [{ id: "q", type: "querySteps", label: "Consulta", tabId, steps: [{ label: "Junta", code }, { label: "Filtra", code: "WHERE o.paid" }] }] },
  });
  it("cada trozo tiene que estar en la consulta, tal cual salvo los espacios", async () => {
    const { run, surfaces } = setup();
    await expect(run("create_explanation", steps("LEFT JOIN orders"))).rejects.toMatchObject({ details: { errors: [expect.stringContaining("not in the console")] } });
    await expect(run("create_explanation", steps("JOIN orders o", "t9"))).rejects.toMatchObject({ code: "invalid_definition" });
    await run("create_explanation", steps("SUM(o.total) FROM customers c"));
    expect(surfaces.find("s1")!.sources).toEqual({ q: { tabId: "c1", sql, title: "consola_1" } });
  });

  it("cambiar otra cosa no da por actual lo que ya no lo es", async () => {
    const { run, surfaces, tabs } = setup();
    await run("create_explanation", steps("JOIN orders o"));
    // La consola se cierra; el titulo se puede cambiar igual.
    tabs.splice(0, 1);
    await run("update_report", { surfaceId: "s1", baseRevision: 1, operations: [{ op: "setTitle", title: "Otro" }] });
    expect(surfaces.find("s1")).toMatchObject({ revision: 2, sources: { q: { tabId: "c1", sql } } });
  });
});
