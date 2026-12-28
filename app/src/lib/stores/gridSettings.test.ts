import { describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { gridSettings, setGridRowStyle, toggleToolbarAction, type GridRowStyle } from "$lib/stores/gridSettings";

describe("estilo de las filas del resultado", () => {
  it("empieza con franjas y cambia a planas y de vuelta", () => {
    expect(get(gridSettings).rowStyle).toBe("striped");
    setGridRowStyle("plain");
    expect(get(gridSettings).rowStyle).toBe("plain");
    setGridRowStyle("striped");
    expect(get(gridSettings).rowStyle).toBe("striped");
  });

  it("un valor desconocido vuelve a con franjas", () => {
    setGridRowStyle("otro" as GridRowStyle);
    expect(get(gridSettings).rowStyle).toBe("striped");
  });
});

describe("acciones fijadas en la barra del resultado", () => {
  it("empieza con agregar, quitar y buscar, y fijar respeta el orden de la barra", () => {
    expect(get(gridSettings).toolbar).toEqual(["add", "delete", "search", "copy"]);
    toggleToolbarAction("reload");
    expect(get(gridSettings).toolbar).toEqual(["reload", "add", "delete", "search", "copy"]);
    toggleToolbarAction("reload");
    toggleToolbarAction("delete");
    expect(get(gridSettings).toolbar).toEqual(["add", "search", "copy"]);
    toggleToolbarAction("delete");
  });
});
