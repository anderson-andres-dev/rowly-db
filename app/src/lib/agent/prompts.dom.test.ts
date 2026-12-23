// @vitest-environment happy-dom
import { get } from "svelte/store";
import { describe, expect, it, vi } from "vitest";
import { ignoresTyping } from "./promptDialog";
import { createAgentPrompts, type RowsRequest, type WriteRequest } from "./prompts";

const write = { sql: "DELETE FROM t" } as WriteRequest;

describe("preguntas del agente", () => {
  it("contesta a quien pregunto y se va solo cuando termina de cerrarse", async () => {
    const terminal = document.body.appendChild(document.createElement("textarea"));
    terminal.focus();
    const prompts = createAgentPrompts();
    const answer = prompts.confirmWrite("codex", write, new AbortController().signal);
    const first = get(prompts.current)!;
    expect(first).toMatchObject({ kind: "write", agent: "codex", request: write });
    if (first.kind === "write") first.answer({ decision: "renew" });
    expect(await answer).toEqual({ decision: "renew" });

    const button = document.body.appendChild(document.createElement("button"));
    button.focus();
    // La pregunta siguiente llega antes de que la primera termine de cerrarse.
    void prompts.shareRows("claude", {} as RowsRequest, new AbortController().signal);
    first.done();
    expect(get(prompts.current)?.kind).toBe("rows");
    get(prompts.current)!.done();
    expect(get(prompts.current)).toBeNull();
    // Y el foco vuelve a donde estaba antes de las dos.
    expect(document.activeElement).toBe(terminal);
  });

  it("lo que el usuario venia tecleando no contesta el dialogo", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const dialog = document.createElement("div");
    const button = dialog.appendChild(document.createElement("button"));
    const { destroy } = ignoresTyping(dialog);
    const press = (key: string, extra = {}) =>
      button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
    expect(press("Enter")).toBe(false);
    expect(press("Escape")).toBe(false);
    expect(press("Tab")).toBe(true);
    now.mockReturnValue(1600);
    expect(press("Enter")).toBe(true);
    expect(press("Enter", { repeat: true })).toBe(false);
    destroy();
    now.mockRestore();
  });
});
