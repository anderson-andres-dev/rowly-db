import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDITOR_FRACTION,
  MAX_EDITOR_FRACTION,
  MIN_EDITOR_FRACTION,
  parseEditorFraction,
} from "$lib/stores/editorSplit";

describe("parseEditorFraction", () => {
  it("conserva la altura guardada", () => {
    expect(parseEditorFraction("0.35")).toBe(0.35);
  });

  it("acota lo que queda fuera del rango", () => {
    expect(parseEditorFraction("0.01")).toBe(MIN_EDITOR_FRACTION);
    expect(parseEditorFraction("7")).toBe(MAX_EDITOR_FRACTION);
  });

  it("vuelve a la altura inicial sin un valor util", () => {
    for (const raw of [null, "", "abc", "-1"]) expect(parseEditorFraction(raw)).toBe(DEFAULT_EDITOR_FRACTION);
  });
});
