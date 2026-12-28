import { describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { gridSettings, setGridRowStyle, toggleToolbarAction, type GridRowStyle } from "$lib/stores/gridSettings";

describe("estilo de las filas del resultado", () => {
  it("empieza plano y cambia a franjas y de vuelta", () => {
    expect(get(gridSettings).rowStyle).toBe("plain");
    setGridRowStyle("striped");
    expect(get(gridSettings).rowStyle).toBe("striped");
    setGridRowStyle("plain");
    expect(get(gridSettings).rowStyle).toBe("plain");
  });

  it("un valor desconocido vuelve a plano", () => {
    setGridRowStyle("otro" as GridRowStyle);
    expect(get(gridSettings).rowStyle).toBe("plain");
  });
});

describe("acciones fijadas en la barra del resultado", () => {
  it("cada una queda detras de las que ya estaban, en el orden en que se fijan", () => {
    expect(get(gridSettings).toolbar).toEqual(["search", "add", "delete", "reload", "copy"]);
    toggleToolbarAction("search");
    toggleToolbarAction("export");
    expect(get(gridSettings).toolbar).toEqual(["add", "delete", "reload", "copy", "export"]);
    toggleToolbarAction("search");
    expect(get(gridSettings).toolbar).toEqual(["add", "delete", "reload", "copy", "export", "search"]);
  });
});
