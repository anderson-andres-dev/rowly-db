import { describe, expect, it } from "vitest";
import { fitToolbar, type FitItem } from "$lib/results/toolbarFit";

const items: FitItem[] = [{ id: "add" }, { id: "delete" }, { id: "undo" }, { id: "search" }, { id: "copy", popup: true }, { id: "export" }];

describe("lo que cabe en la barra del resultado", () => {
  it("con ancho, todo a la vista", () => {
    expect(fitToolbar(900, items).hidden.size).toBe(0);
  });

  it("la flecha del menu cuenta en el ancho", () => {
    expect(fitToolbar(206, items).hidden.size).toBe(0);
    expect(fitToolbar(205, items).hidden.size).toBeGreaterThan(0);
  });

  it("mas angosta, lo menos usado pasa al menu y lo encendido se queda", () => {
    const { hidden } = fitToolbar(190, items.map((item) => (item.id === "undo" ? { ...item, keep: true } : item)));
    expect([...hidden]).toEqual(["export", "delete"]);
  });

  it("el campo de buscar abierto nunca pasa al menu", () => {
    const { hidden } = fitToolbar(320, items.map((item) => (item.id === "search" ? { ...item, width: 260 } : item)));
    expect(hidden.has("search")).toBe(false);
    expect(hidden.has("add")).toBe(true);
  });
});
