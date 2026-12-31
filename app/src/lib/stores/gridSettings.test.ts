import { describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { gridSettings, setGridRowStyle, type GridRowStyle } from "$lib/stores/gridSettings";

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
