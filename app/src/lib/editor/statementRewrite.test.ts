import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { executionMarker } from "$lib/editor/executionMarker";
import { statementIndex } from "$lib/editor/statementIndex";
import { changedLines, rewriteAt, rewritesField, writeStatement } from "./statementRewrite";

function editor(doc: string, cursor = 0) {
  let state = EditorState.create({ doc, selection: { anchor: cursor }, extensions: [statementIndex, executionMarker, rewritesField] });
  const view = {
    get state() {
      return state;
    },
    dispatch: (spec: Parameters<EditorState["update"]>[0]) => void (state = state.update(spec).state),
  } as unknown as EditorView;
  return { view, text: () => state.doc.toString(), type: (from: number, insert: string, to = from) => view.dispatch({ changes: { from, to, insert } }) };
}

const BASE = "SELECT * FROM t";
const FILTERED = `${BASE}\nWHERE a = 1`;

describe("la sentencia que cambia la cuadricula", () => {
  it("cambia solo ese rango, guarda el original y vuelve a el", () => {
    const { view, text } = editor(`SELECT 1;\n${BASE};\nSELECT 2;`);
    expect(writeStatement(view, { base: BASE, text: FILTERED })).toBe(true);
    expect(text()).toBe(`SELECT 1;\n${FILTERED};\nSELECT 2;`);
    writeStatement(view, { base: BASE, text: `${BASE}\nORDER BY a` });
    expect(rewriteAt(view.state, 12)).toMatchObject({ original: BASE, base: BASE });
    writeStatement(view, { base: BASE, text: BASE });
    expect(text()).toBe(`SELECT 1;\n${BASE};\nSELECT 2;`);
    expect(view.state.field(rewritesField)).toEqual([]);
  });

  it("escribir antes no la pierde; editarla a mano olvida el original", () => {
    const { view, type, text } = editor(`\n${BASE};`);
    writeStatement(view, { base: BASE, text: FILTERED });
    type(0, "-- nota\n");
    expect(rewriteAt(view.state, 12)?.original).toBe(BASE);
    type(text().length - 1, "0");
    expect(view.state.field(rewritesField)).toEqual([]);
    expect(writeStatement(view, { base: BASE, text: BASE })).toBe(false);
  });

  it("si se ejecuta la reescrita y se vuelve a filtrar, el original es el del usuario", () => {
    const { view } = editor(BASE);
    writeStatement(view, { base: BASE, text: FILTERED });
    writeStatement(view, { base: FILTERED, text: `${FILTERED}\n  AND b = 2` });
    expect(rewriteAt(view.state, 0)).toMatchObject({ original: BASE, base: FILTERED });
  });

  it("con la consulta del agente, la cuadricula sale de ella", () => {
    const { view, text } = editor(BASE);
    writeStatement(view, { base: BASE, text: "SELECT a FROM t", next: "SELECT a FROM t;" });
    expect(rewriteAt(view.state, 0)).toMatchObject({ original: BASE, base: "SELECT a FROM t" });
    writeStatement(view, { base: "SELECT a FROM t", text: BASE, next: BASE });
    expect(text()).toBe(BASE);
  });
});

it("marca las lineas que no estaban", () => {
  expect(changedLines(`${BASE};`, `${FILTERED};`)).toEqual([1]);
  expect(changedLines("SELECT a\nFROM t", "SELECT a\nFROM t")).toEqual([]);
});
