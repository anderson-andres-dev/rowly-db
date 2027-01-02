import { get } from "svelte/store";
import { beforeEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const { spaceConnections } = await import("$lib/stores/connection");
const { knownNames, readNames } = await import("./names");

let connection = 0;
const connect = (id: number) => {
  const item = { profileId: "p", explorer: { context: { connection: id }, schemas: [] } };
  spaceConnections.set([item] as never);
};
const NAMES = [{ schema: "ventas", name: "facturas", kind: "table", arguments: "", columns: [] }];

beforeEach(() => {
  invoke.mockReset();
  connect(++connection);
});

it("se lee una vez, y otra si el explorador se recargo", async () => {
  invoke.mockResolvedValue(NAMES);
  await readNames("p");
  await readNames("p");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(get(knownNames)[connection]).toEqual({ names: NAMES, state: "ready" });
  connect(connection);
  const again = readNames("p");
  // Lo anterior sigue ahi mientras tanto.
  expect(get(knownNames)[connection]).toEqual({ names: NAMES, state: "reading" });
  await again;
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("si falla se dice, y la proxima vez se intenta de nuevo", async () => {
  invoke.mockRejectedValueOnce("x").mockResolvedValue(NAMES);
  await readNames("p");
  expect(get(knownNames)[connection].state).toBe("failed");
  await readNames("p");
  expect(get(knownNames)[connection].state).toBe("ready");
});

it("lo de una conexion cerrada no se guarda", async () => {
  let answer!: (names: unknown) => void;
  invoke.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const reading = readNames("p");
  spaceConnections.set([]);
  answer(NAMES);
  await reading;
  expect(get(knownNames)).toEqual({});
});
