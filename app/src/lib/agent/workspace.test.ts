import { get } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentPrompts } from "./prompts";
import { createAgentWorkspace } from "./workspace";
import { pinnedResults, setResultPinned } from "$lib/stores/pinnedResults";
import { beginQueryExecution, createQueryConsole, openTableConsole, queryConsoles } from "$lib/stores/queryConsoles";
import type { ExternalRun } from "$lib/workspace/executionSession";
import type { ExecuteQueryResponse } from "$lib/types";

const rows = {
  type: "completed",
  result: { type: "resultSet", columns: [], rows: [], rowCount: 0, executionTimeMs: 1, truncated: false },
} as unknown as ExecuteQueryResponse;

let profile = 0;
function workspace() {
  const id = `perfil-${++profile}`;
  const shown: { consoleId: string; run: ExternalRun; key: string }[] = [];
  let pending = 0;
  const agent = createAgentWorkspace({
    homeId: () => id,
    profileId: () => id,
    editor: () => undefined,
    showTerminal: () => {},
    results: () => ({ external: async (consoleId, run) => void shown.push({ consoleId, run, key: run.tab() }) }),
    pendingChanges: () => pending,
    prompts: createAgentPrompts(),
  });
  return { id, agent, shown, edit: (count: number) => (pending = count) };
}

describe("resultado del agente", () => {
  beforeEach(() => vi.useRealTimers());

  it("reemplaza su propia pestaña, y abre otra si el usuario la fijo, la edita o cambio de consola", async () => {
    const { id, agent, shown, edit } = workspace();
    const first = createQueryConsole(id);
    await agent.showResult("codex", "SELECT 1", rows);
    await agent.showResult("codex", "SELECT 2", rows);
    expect(shown.map((item) => item.consoleId)).toEqual([first, first]);
    expect(shown[1].key).toBe(shown[0].key);
    // No es la pestaña normal de la consola: esa es del usuario.
    expect(shown[0].key).not.toBe(first);

    setResultPinned(first, get(pinnedResults)[first][0].id, true);
    await agent.showResult("codex", "SELECT 3", rows);
    expect(shown[2].key).not.toBe(shown[1].key);

    edit(1);
    await agent.showResult("codex", "SELECT 4", rows);
    expect(shown[3].key).not.toBe(shown[2].key);
    edit(0);
    // La esta recorriendo: otra, para que la pagina vieja no la pise.
    beginQueryExecution(shown[3].key);
    await agent.showResult("codex", "SELECT 4b", rows);
    expect(shown[4].key).not.toBe(shown[3].key);

    const second = createQueryConsole(id);
    await agent.showResult("codex", "SELECT 5", rows);
    expect(shown[5].consoleId).toBe(second);
  });

  it("con una tabla a la vista usa una consola, sin cambiar de pestaña", async () => {
    const { id, agent, shown } = workspace();
    const consoleId = createQueryConsole(id);
    const table = openTableConsole(id, "shop", "orders");
    await agent.showResult("claude", "SELECT 1", rows);
    expect(shown[0].consoleId).toBe(consoleId);
    expect(get(queryConsoles).activeByProfile[id]).toBe(table);
  });

  it("un fallo de Rowly llega traducido y sin su codigo interno; el de la base, tal cual", async () => {
    const { id, agent, shown } = workspace();
    createQueryConsole(id);
    const failed = (message: unknown, code: string) =>
      ({ type: "completed", result: { type: "error", message, code, position: null } }) as unknown as ExecuteQueryResponse;
    await agent.showResult("codex", "x", failed({ key: "query.timedOut" }, "timed_out"));
    await agent.showResult("codex", "x", failed("no existe", "42P01"));
    expect(shown[0].run.result).toMatchObject({ type: "error", code: undefined });
    expect(shown[0].run.result).not.toMatchObject({ message: expect.stringContaining("query.") });
    expect(shown[1].run.result).toMatchObject({ message: "no existe", code: "42P01" });
  });
});
