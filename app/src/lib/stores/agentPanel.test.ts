import { describe, expect, it } from "vitest";
import { AGENT_WIDTH, DEFAULT_PLACEMENT, parsePlacement, sideFor } from "$lib/stores/agentPanel";

describe("lugar del panel del agente", () => {
  it("sin eleccion, a la derecha en una ventana ancha y abajo en una angosta", () => {
    expect(sideFor(null, 1100)).toBe("right");
    expect(sideFor(null, 1099)).toBe("bottom");
  });

  it("lo que eligio el usuario manda sobre el ancho", () => {
    expect(sideFor("left", 900)).toBe("left");
    expect(sideFor("bottom", 1900)).toBe("bottom");
  });

  it("lo guardado se acota y lo que no se entiende se ignora", () => {
    expect(parsePlacement(null)).toEqual(DEFAULT_PLACEMENT);
    expect(parsePlacement("{")).toEqual(DEFAULT_PLACEMENT);
    expect(parsePlacement('{"side":"top","width":9999,"height":"x"}')).toEqual({ ...DEFAULT_PLACEMENT, width: AGENT_WIDTH.max });
  });
});
