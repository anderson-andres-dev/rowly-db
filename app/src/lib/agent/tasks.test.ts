import { describe, expect, it } from "vitest";
import { taskFor } from "./tasks";

describe("lo que hace cada ficha del selector", () => {
  it("abre, inicia sesion, o deja escrito el comando que el usuario ejecuta", () => {
    expect(taskFor("codex", "ready", false)).toEqual({ kind: "agent", agent: "codex" });
    expect(taskFor("claude", "signedOut", false)).toEqual({ kind: "login", agent: "claude" });
    expect(taskFor("claude", "unavailable", false)).toEqual({ kind: "shell", typed: "claude doctor" });
    for (const agent of ["claude", "codex"] as const) {
      for (const windows of [false, true]) {
        const task = taskFor(agent, "missing", windows);
        // Sin salto de linea: un instalador nunca se ejecuta solo.
        expect(task).toMatchObject({ kind: "shell", typed: expect.not.stringMatching(/[\r\n]/) });
      }
    }
  });
});
