import { describe, expect, it } from "vitest";
import { bindingErrors, categories, isBlank, measure, options, points } from "./data";
import { rowsOf } from "./fixtures";
import { monthName, monthsBetween, shiftMonth } from "./periods";
import type { ReportNode } from "./schema";

const sales = rowsOf(["Name", "total"], ["Ana", "10.50"], [null, "4"], ["Luz", null], ["Ana", "2"]);

describe("cifras", () => {
  it("un nulo no cuenta como cero", () => {
    expect(measure(sales, { value: "total" })).toBe(16.5);
    expect(measure(sales, { value: "total", aggregate: "average" })).toBe(5.5);
    expect(measure(sales, { value: "total", aggregate: "min" })).toBe(2);
    expect(measure(sales, { aggregate: "count" })).toBe(4);
    expect(measure(sales, { value: "total", aggregate: "count" })).toBe(3);
    expect(measure(rowsOf(["total"], [null]), { value: "total" })).toBeNull();
  });
  it("junta las categorias repetidas y las ordena", () => {
    expect(categories(sales, { category: "name", value: "total" })).toEqual([
      { name: "Ana", value: 12.5 }, { name: null, value: 4 }, { name: "Luz", value: 0 },
    ]);
  });
  it("vacio es sin filas o un total sin nada", () => {
    expect(isBlank(rowsOf(["n"]))).toBe(true);
    expect(isBlank(rowsOf(["a", "b"], ["0", null]))).toBe(true);
    expect(isBlank(rowsOf(["a"], ["0.01"]))).toBe(false);
  });
});

describe("serie", () => {
  it("los meses que faltan son huecos y van en orden", () => {
    const data = rowsOf(["m", "v"], ["2026-01-01", "3"], ["2025-11-01 00:00:00", "1"]);
    expect(points(data, { x: "m", value: "v" })).toEqual([
      { x: "2025-11", month: "2025-11", value: 1 }, { x: "2025-12", month: "2025-12", value: null }, { x: "2026-01", month: "2026-01", value: 3 },
    ]);
  });
  it("lo que no son meses queda tal como vino", () => {
    expect(points(rowsOf(["m", "v"], ["2026-01-05", "3"], ["2026-01-01", "1"]), { x: "m", value: "v" }).map((point) => point.x)).toEqual(["2026-01-05", "2026-01-01"]);
  });
});

it("dice que columna falta o no es numero, sin mostrar valores", () => {
  const node = { id: "r", type: "barList", label: "R", dataset: "d", category: "city", value: "name" } as ReportNode;
  const errors = bindingErrors(node, { d: sales }).join("\n");
  expect(errors).toContain('no column "city"');
  expect(errors).toContain("not a number");
  expect(errors).not.toContain("Ana");
  expect(options(sales, "name")).toEqual(["Ana", "Luz"]);
});

it("meses", () => {
  expect([shiftMonth("2026-01", -1), shiftMonth("2025-12", 1), shiftMonth("2026-03", -15)]).toEqual(["2025-12", "2026-01", "2024-12"]);
  expect(monthsBetween("2025-12", "2026-02")).toEqual(["2025-12", "2026-01", "2026-02"]);
  expect([monthName("2026-01", "es"), monthName("2026-01", "es", "short"), monthName("2026-03", "de", "long", true), monthName("2026-01", "es", "inline"), monthName("2026-01", "de", "inline")]).toEqual(["Enero", "Ene", "März 2026", "enero", "Januar"]);
});

it("una fecha de relleno no se come los meses recientes", () => {
  const found = points(rowsOf(["m", "v"], ["2026-02", "3"], ["1900-01", "1"], ["2026-01", "2"]), { x: "m", value: "v" });
  expect(found.map((point) => point.month)).toEqual(["1900-01", "2026-01", "2026-02"]);
});
