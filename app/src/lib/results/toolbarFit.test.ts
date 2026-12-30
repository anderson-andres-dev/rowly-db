import { describe, expect, it } from "vitest";
import { fitToolbar, type FitItem } from "$lib/results/toolbarFit";

const items: FitItem[] = [
  { id: "add", label: 60 },
  { id: "delete", label: 60 },
  { id: "undo", label: 60 },
  { id: "search", label: 60 },
  { id: "copy", label: 60 },
  { id: "export", label: 60 },
];

describe("lo que cabe en la barra del resultado", () => {
  it("con ancho, todo a la vista y con su nombre", () => {
    const { labels, hidden } = fitToolbar(900, items);
    expect(labels.size).toBe(items.length);
    expect(hidden.size).toBe(0);
  });

  it("al faltar ancho se van los nombres antes que las acciones", () => {
    const { labels, hidden } = fitToolbar(400, items);
    expect([...labels]).toEqual(["add", "copy", "export"]);
    expect(hidden.size).toBe(0);
  });

  it("mas angosta, lo menos usado pasa al menu y lo encendido se queda", () => {
    const { hidden } = fitToolbar(170, items.map((item) => (item.id === "undo" ? { ...item, keep: true } : item)));
    expect([...hidden]).toEqual(["export", "delete"]);
  });

  it("el campo de buscar abierto nunca pasa al menu", () => {
    const { hidden } = fitToolbar(320, items.map((item) => (item.id === "search" ? { ...item, width: 260 } : item)));
    expect(hidden.has("search")).toBe(false);
    expect(hidden.has("add")).toBe(true);
  });
});
