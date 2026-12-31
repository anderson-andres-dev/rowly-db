import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    constructor(readonly onmessage: (value: unknown) => void) {}
  },
}));
import { AgentActionError, startAgentSession, type AgentActionHandler } from "./bridge";

type Port = { onmessage: (value: unknown) => void };

async function open(handle: AgentActionHandler) {
  let ports!: { events: Port; exit: Port };
  invoke.mockImplementation(async (command: string, args: { events: Port; exit: Port }) => {
    if (command !== "start_agent_session") return true;
    ports = args;
    return { session: 7, terminal: { id: 3, shell: "", cwd: "" } };
  });
  const exit = vi.fn();
  await startAgentSession("claude", 80, 24, { handle, generations: () => [2, 4], output: () => {}, exit });
  return { ...ports, exited: exit };
}

const answers = () => invoke.mock.calls.filter(([command]) => command === "complete_agent_request").map(([, args]) => args);
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("puente con el agente", () => {
  beforeEach(() => invoke.mockReset());

  it("contesta cada accion una vez, y solo con sus conexiones abiertas", async () => {
    const { events } = await open(async (action, args) => ({ action, args }));
    events.onmessage({ type: "request", id: 1, action: "open_table", args: { table: "cobros" }, generations: [4] });
    await settle();
    expect(answers()).toEqual([
      { session: 7, request: 1, outcome: { ok: { action: "open_table", args: { table: "cobros" } } } },
    ]);
  });

  it("un fallo conocido viaja con su codigo; uno inesperado, sin su texto", async () => {
    const { events } = await open(async (action) => {
      if (action === "open_table") throw new AgentActionError("ambiguous", "Several", true, { candidates: [] });
      throw new Error("valor secreto de la base");
    });
    events.onmessage({ type: "request", id: 1, action: "open_table", args: {}, generations: [4] });
    events.onmessage({ type: "request", id: 2, action: "otra", args: {}, generations: [4] });
    await settle();
    expect(answers()[0].outcome.error).toMatchObject({ code: "ambiguous", details: { candidates: [] } });
    expect(answers()[1].outcome.error.code).toBe("failed");
    expect(JSON.stringify(answers())).not.toContain("secreto");
  });

  it("una accion pedida para otra conexion no se atiende", async () => {
    const handle = vi.fn(async () => null);
    const { events } = await open(handle);
    events.onmessage({ type: "request", id: 1, action: "open_table", args: {}, generations: [3] });
    await settle();
    expect(handle).not.toHaveBeenCalled();
    expect(answers()[0].outcome.error.code).toBe("connection_changed");
  });

  it("una accion cancelada, o de un CLI que termino, no contesta", async () => {
    const signals: AbortSignal[] = [];
    const release: (() => void)[] = [];
    const { events, exit, exited } = await open((_action, _args, signal) => {
      signals.push(signal);
      return new Promise((resolve) => release.push(() => resolve(null)));
    });
    events.onmessage({ type: "request", id: 1, action: "a", args: {}, generations: [4] });
    events.onmessage({ type: "request", id: 2, action: "a", args: {}, generations: [4] });
    events.onmessage({ type: "cancelled", id: 1 });
    exit.onmessage(0);
    release.forEach((run) => run());
    await settle();
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    expect(answers()).toEqual([]);
    expect(exited).toHaveBeenCalledWith(0);
  });
});
