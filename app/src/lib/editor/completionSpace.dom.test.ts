// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { autocompletion, completionStatus, startCompletion } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { completionSpace, cursorMargin } from "./completionSpace";

let view: EditorView | undefined;
afterEach(() => {
  view?.destroy();
  vi.useRealTimers();
});

const key = (type: string, name: string) => view!.contentDOM.dispatchEvent(new KeyboardEvent(type, { key: name, bubbles: true }));

describe("donde cabe la lista", () => {
  it("el margen bajo el cursor nunca tapa una consola baja: CodeMirror esconderia la lista", () => {
    for (const height of [60, 120, 180, 300]) expect(cursorMargin(height)).toBeLessThan(height / 2);
    expect(cursorMargin(900)).toBe(200);
  });

  it("Ctrl sostenido la aparta; Ctrl de un atajo, no", async () => {
    view = new EditorView({
      doc: "a",
      parent: document.body,
      extensions: [completionSpace, autocompletion({ override: [() => ({ from: 0, options: [{ label: "abc" }] })] })],
    });
    startCompletion(view);
    await vi.waitFor(() => expect(completionStatus(view!.state)).toBe("active"));
    vi.useFakeTimers();
    key("keydown", "Control");
    key("keydown", "c");
    vi.advanceTimersByTime(400);
    expect(view.dom.hasAttribute("data-peek")).toBe(false);
    key("keydown", "Control");
    vi.advanceTimersByTime(400);
    expect(view.dom.hasAttribute("data-peek")).toBe(true);
    key("keyup", "Control");
    expect(view.dom.hasAttribute("data-peek")).toBe(false);
  });
});
