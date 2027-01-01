// @vitest-environment happy-dom
import { get } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("$app/environment", () => ({ browser: true }));

const KEY = "khipu:editor-settings:v1";

async function reload() {
  vi.resetModules();
  return import("./editorSettings");
}

describe("ancho de linea de fabrica", () => {
  beforeEach(() => localStorage.clear());

  it("es 80; el 60 que quedo guardado de fabrica pasa a 80 y lo elegido se respeta", async () => {
    expect(get((await reload()).editorSettings).formatterLineWidth).toBe(80);
    localStorage.setItem(KEY, JSON.stringify({ version: 2, formatterLineWidth: 60 }));
    expect(get((await reload()).editorSettings).formatterLineWidth).toBe(80);
    localStorage.setItem(KEY, JSON.stringify({ version: 2, formatterLineWidth: 100 }));
    expect(get((await reload()).editorSettings).formatterLineWidth).toBe(100);
    localStorage.setItem(KEY, JSON.stringify({ version: 3, formatterLineWidth: 60 }));
    expect(get((await reload()).editorSettings).formatterLineWidth).toBe(60);
  });
});
