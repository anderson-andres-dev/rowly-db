import { describe, expect, it } from "vitest";
import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import { shortNames } from "./charts/base";
import { SAMPLES } from "./charts/samples";
import { rowsOf } from "./fixtures";
import { CHART_KINDS, type ReportNode } from "./schema";
import { formOf, formsFor, redrawn } from "./swap";
import { validateDefinition } from "./validate";

const names = rowsOf(["name", "total"], ["Ana", "9"], ["Luz", "5"], ["Eva", "4"], ["Sol", "1"]);
const list: ReportNode = { id: "r", type: "barList", label: "Clientes", caption: "De mayor a menor", dataset: "d", category: "name", value: "total", unit: "USD" };
const definition = (node: ReportNode) => ({
  schemaVersion: 1 as const,
  kind: "report" as const,
  title: "Prueba",
  parameters: [{ id: "month", type: "month" as const, label: "Mes", value: "2026-01", from: "2025-01", to: "2026-03" }],
  datasets: [{ id: "d", sql: "SELECT 1" }],
  nodes: [node],
});

describe("cambiar el grafico de una pieza", () => {
  it("ofrece lo que los datos admiten", () => {
    expect(formsFor(list, names)).toEqual(["barList", "horizontalBar", "bar", "lollipop", "donut", "stackedBar", "treemap", "pareto"]);
    // Un negativo no es parte de un total.
    expect(formsFor(list, rowsOf(["name", "total"], ["Ana", "9"], ["Luz", "-5"]))).toEqual(["barList", "horizontalBar", "bar", "lollipop"]);
    const months: ReportNode = { id: "m", type: "lineChart", label: "Por mes", dataset: "d", x: "month", value: "total", parameter: "month" };
    expect(formsFor(months, rowsOf(["month", "total"], ["2025-12", "9"], ["2026-01", "5"]))).toEqual(["line", "area", "bar", "stepLine"]);
    expect(formsFor(list, undefined)).toEqual([]);
  });

  it("conserva nombre, unidad, lugar y ancho, y se puede volver", () => {
    const donut = redrawn(list, "donut");
    expect(donut).toEqual({ id: "r", type: "chart", kind: "donut", label: "Clientes", caption: "De mayor a menor", dataset: "d", width: "half", fields: { category: "name", value: "total" }, unit: "USD" });
    expect(redrawn(donut, "barList")).toEqual({ ...list, width: "half" });
  });

  it("todo lo que ofrece es un reporte valido", () => {
    let offered = 0;
    for (const kind of CHART_KINDS) {
      const [sample, data] = SAMPLES[kind];
      const node = { id: "n", type: "chart", kind, dataset: "d", ...sample } as ReportNode;
      for (const form of formsFor(node, data)) {
        const next = redrawn(node, form);
        expect(() => validateDefinition(definition(next), STANDARD_LEXICAL), `${kind} a ${form}`).not.toThrow();
        expect(formOf(next)).toBe(form);
        offered++;
      }
    }
    expect(offered).toBeGreaterThan(40);
  });

  it("donde la forma es parte del dato no ofrece nada", () => {
    for (const kind of ["sankey", "heatmap", "gauge", "gantt", "waterfall", "scatter", "bullet"] as const) {
      const [sample, data] = SAMPLES[kind];
      expect(formsFor({ id: "n", type: "chart", kind, dataset: "d", ...sample } as ReportNode, data), kind).toEqual([]);
    }
  });
});

it("un nombre largo va en dos lineas y no se confunde con otro", () => {
  expect(shortNames(["Ana", "Servicio de Internet 100 Mbps"], 20)).toEqual(["Ana", "Servicio de Internet\n100 Mbps"]);
  const [one, two] = shortNames(["Servicio de Internet residencial con fibra 100 Mbps", "Servicio de Internet residencial con fibra 300 Mbps"], 20);
  expect([one, two]).toEqual(["Servicio de Internet\n…con fibra 100 Mbps", "Servicio de Internet\n…con fibra 300 Mbps"]);
});
