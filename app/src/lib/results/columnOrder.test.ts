import { describe, expect, it } from "vitest";
import { dataPaste, inverse, mappedRanges, moved, rememberOrder, rememberedOrder, viewEdits } from "./columnOrder";

const text = (value: string) => ({ kind: "text" as const, value });

describe("orden visible de las columnas", () => {
  it("recuerda el orden por nombres, aunque lleguen en otro resultado igual", () => {
    expect(rememberedOrder(["a", "b", "c"])).toBeNull();
    rememberOrder(["a", "b", "c"], moved([0, 1, 2], 2, 0));
    expect(rememberedOrder(["a", "b", "c"])).toEqual([2, 0, 1]);
    rememberOrder(["a", "b", "c"], [0, 1, 2]);
    expect(rememberedOrder(["a", "b", "c"])).toBeNull();
  });

  it("con nombres repetidos se mueve la que se arrastro", () => {
    rememberOrder(["id", "id", "name"], [1, 0, 2]);
    expect(rememberedOrder(["id", "id", "name"])).toEqual([1, 0, 2]);
    // La segunda `id` sigue siendo la segunda aunque el resultado cambie de orden.
    expect(rememberedOrder(["id", "name", "id"])).toEqual([2, 0, 1]);
  });

  it("un rango visto se parte en las columnas reales que cubre", () => {
    const order = [2, 0, 1];
    const range = { minRow: 0, maxRow: 1, minCol: 0, maxCol: 1 };
    expect(mappedRanges(range, order).map((item) => [item.minCol, item.maxCol])).toEqual([[0, 0], [2, 2]]);
    expect(mappedRanges({ ...range, minCol: 2, maxCol: 2 }, inverse(order)).map((item) => item.minCol)).toEqual([0]);
  });

  it("los cambios pendientes se ven en la posicion de su columna", () => {
    const seen = viewEdits({ deleted: new Set(), updates: new Map([[0, new Map([[2, text("x")]])]]), inserted: [[text("a"), text("b"), text("c")]] }, [2, 0, 1]);
    expect([...seen.updates.get(0)!.keys()]).toEqual([0]);
    expect(seen.inserted[0]).toEqual([text("c"), text("a"), text("b")]);
  });

  it("pegar escribe en las columnas que se ven y no toca las de en medio", () => {
    const { anchor, block } = dataPaste({ rows: [[text("1"), text("2")]], alignedByName: false }, 0, [2, 0, 1]);
    expect(anchor).toBe(0);
    expect(block.rows[0]).toEqual([text("2"), undefined, text("1")]);
  });
});
