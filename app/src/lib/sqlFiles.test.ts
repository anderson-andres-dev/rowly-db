import { beforeEach, expect, it, vi } from "vitest";
import { get } from "svelte/store";

const disk = vi.hoisted(() => ({ read: (): Promise<unknown> => Promise.resolve(null) }));
vi.mock("$lib/backend", () => ({ invoke: vi.fn(() => disk.read()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

import { fileSettled, refreshCleanFiles } from "./sqlFiles";
import { currentQueryConsole, openSqlFileConsole, queryConsoles } from "./stores/queryConsoles";

const DELETE_OLD = "DELETE FROM old_table";
let id: string;

beforeEach(() => {
  queryConsoles.update((state) => ({ ...state, consoles: [] }));
  id = openSqlFileConsole("p1", "/tmp/a.sql", DELETE_OLD, "utf-8" as never);
});

it("ejecutar espera a que se lea el archivo, y no corre lo que ya no esta en el", async () => {
  let answer: (value: unknown) => void = () => {};
  disk.read = () => new Promise((resolve) => (answer = resolve));
  void refreshCleanFiles([id]);
  let allowed: boolean | null = null;
  const asked = fileSettled(id).then((result) => (allowed = result));
  await Promise.resolve();
  expect(allowed).toBeNull();
  answer({ contents: "SELECT 1", encoding: "utf-8" });
  await asked;
  expect(allowed).toBe(false);
  expect(currentQueryConsole(id)?.sql).toBe("SELECT 1");
  // Ya leido, no espera nada.
  expect(await fileSettled(id)).toBe(true);
});

it("si el archivo no cambio se ejecuta; si ahora lo pedido es un comentario, no", async () => {
  disk.read = () => Promise.resolve({ contents: DELETE_OLD, encoding: "utf-8" });
  void refreshCleanFiles([id]);
  expect(await fileSettled(id)).toBe(true);
  disk.read = () => Promise.resolve({ contents: `-- ${DELETE_OLD}`, encoding: "utf-8" });
  void refreshCleanFiles([id]);
  expect(await fileSettled(id)).toBe(false);
});

it("con dos lecturas a la vez vale la ultima, aunque conteste despues", async () => {
  const answers: ((value: unknown) => void)[] = [];
  disk.read = () => new Promise((resolve) => answers.push(resolve));
  const reads = [refreshCleanFiles([id]), refreshCleanFiles([id])];
  answers[0]({ contents: "V1", encoding: "utf-8" });
  await reads[0];
  expect(currentQueryConsole(id)?.sql).toBe(DELETE_OLD);
  answers[1]({ contents: "V2", encoding: "utf-8" });
  await reads[1];
  expect(currentQueryConsole(id)?.sql).toBe("V2");
});

it("un disco que no contesta no impide ejecutar lo que se ve", async () => {
  vi.useFakeTimers();
  disk.read = () => new Promise(() => {});
  void refreshCleanFiles([id]);
  const asked = fileSettled(id);
  await vi.advanceTimersByTimeAsync(2000);
  expect(await asked).toBe(true);
  vi.useRealTimers();
});

it("lo leido no pisa lo escrito mientras tanto", async () => {
  let answer: (value: unknown) => void = () => {};
  disk.read = () => new Promise((resolve) => (answer = resolve));
  const read = refreshCleanFiles([id]);
  queryConsoles.update((state) => ({ ...state, consoles: state.consoles.map((item) => ({ ...item, sql: "SELECT 'mio'" })) }));
  answer({ contents: "SELECT 1", encoding: "utf-8" });
  await read;
  expect(get(queryConsoles).consoles[0].sql).toBe("SELECT 'mio'");
});
