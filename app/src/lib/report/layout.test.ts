import { describe, expect, it } from "vitest";
import { layout, widthOf } from "./layout";
import type { NodeWidth, ReportNode } from "./schema";

const list = (id: string, width?: NodeWidth): ReportNode => ({ id, type: "barList", label: id, dataset: "d", category: "c", value: "v", ...(width ? { width } : {}) });
const line = (id: string): ReportNode => ({ id, type: "lineChart", label: id, dataset: "d", x: "x", value: "v" });
const spans = (nodes: ReportNode[], added?: string[]) => layout(nodes, added).map(({ id, span }) => [id, span]);

describe("reticula del reporte", () => {
  it("cada tipo tiene su ancho y el del agente manda", () => {
    expect(widthOf(list("a"))).toBe("half");
    expect(widthOf(list("a", "third"))).toBe("third");
    expect(widthOf(line("a"))).toBe("full");
  });

  it("llena las filas en el orden dado", () => {
    expect(spans([line("a"), list("b"), list("c"), list("d", "third"), list("e", "third"), list("f", "third")])).toEqual([
      ["a", 12], ["b", 6], ["c", 6], ["d", 4], ["e", 4], ["f", 4],
    ]);
  });

  it("lo que no completa una fila se estira en proporcion", () => {
    expect(spans([list("a"), line("b")])).toEqual([["a", 12], ["b", 12]]);
    expect(spans([list("a"), list("b", "third")])).toEqual([["a", 7], ["b", 5]]);
    expect(spans([list("a", "third"), list("b", "third")])).toEqual([["a", 6], ["b", 6]]);
  });

  it("dos vecinas ceden para compartir fila", () => {
    expect(spans([list("a", "twoThirds"), list("b", "twoThirds")])).toEqual([["a", 6], ["b", 6]]);
    expect(spans([list("a"), list("b", "twoThirds")])).toEqual([["a", 5], ["b", 7]]);
    expect(spans([list("a"), list("b"), list("c", "third")])).toEqual([["a", 6], ["b", 6], ["c", 12]]);
    expect(spans([line("a"), list("b", "third")])).toEqual([["a", 12], ["b", 12]]);
  });

  it("las cifras no entran", () => {
    expect(spans([{ id: "m", type: "metric", label: "M", dataset: "d", value: "v" }, list("a")])).toEqual([["a", 12]]);
  });

  it("una pieza nueva va al final sin mover las demas", () => {
    expect(spans([list("a")], ["a", "nueva"])).toEqual([["a", 12], ["nueva", 12]]);
    expect(layout([list("a")], ["nueva"])[1].node).toBeNull();
  });
});
