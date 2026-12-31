import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import { describe, expect, it, vi } from "vitest";
import { reportContent } from "./fixtures";
import { applyOperations } from "./patch";
import schemas from "../../../src-tauri/src/services/report_schema.json";
import { IDEA_ICONS } from "./schema";
import { Invalid, readDefinition, usedNames, validateDefinition } from "./validate";

vi.mock("./drawing", () => ({ checkDrawing: (svg: string) => (svg.includes("script") ? ["<script> is not allowed."] : []) }));

function errorsOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof Invalid) return error.errors.join("\n");
    throw error;
  }
  return "";
}
// Cambia algo del reporte valido y devuelve los errores.
function broken(edit: (content: any) => void): string {
  const content = reportContent();
  edit(content);
  return errorsOf(() => readDefinition("report", content, STANDARD_LEXICAL));
}
const explanation = (nodes: unknown[]) => ({ title: "Los cobros", nodes });
const idea = { id: "idea", type: "ideaSteps", label: "Idea", title: "Pedir no es pagar", evidence: "simulated", steps: [{ label: "Pides", icon: "bag" }, { label: "Pagas", icon: "coins" }] };
const query = { id: "sql", type: "querySteps", label: "Consulta", tabId: "c1", steps: [{ label: "Junta", code: "JOIN o" }, { label: "Filtra", code: "WHERE o.paid" }] };

describe("definicion de un reporte", () => {
  it("la valida entera y le pone su version", () => {
    expect(readDefinition("report", reportContent(), STANDARD_LEXICAL)).toMatchObject({ schemaVersion: 1, kind: "report", title: "Cobros" });
    expect(readDefinition("explanation", explanation([idea, query]), STANDARD_LEXICAL).nodes).toHaveLength(2);
  });

  it("rechaza lo desconocido, tambien en lo mas hondo", () => {
    expect(broken((content) => (content.color = "red"))).toContain('unknown property "color"');
    expect(broken((content) => (content.nodes[0].onclick = "x"))).toContain('unknown property "onclick"');
    expect(broken((content) => (content.nodes[0].type = "script"))).toContain("must be one of");
    expect(broken((content) => (content.schemaVersion = 2))).toContain('unknown property "schemaVersion"');
    expect(broken((content) => (content.nodes[0].x = "a"))).toContain('metric does not use "x"');
  });

  it("los textos cortos no llevan caracteres de control: acaban en la terminal", () => {
    for (const label of ["a\nb", "a\u001b[31m", "a\rb", "a\u0085b"]) {
      expect(broken((content) => (content.nodes[0].label = label))).toContain("control characters");
    }
    expect(broken((content) => (content.datasets[1].sql = "SELECT month,\n total FROM monthly"))).toBe("");
  });

  it("cada referencia existe y no se repite", () => {
    expect(broken((content) => (content.nodes[0].dataset = "nada"))).toContain('no dataset "nada"');
    expect(broken((content) => (content.nodes[1].id = "paid"))).toContain('"paid" is repeated');
    expect(broken((content) => (content.datasets[1].sql = "SELECT :desde"))).toContain("no parameter gives :desde");
    expect(broken((content) => (content.nodes[1].parameter = "city"))).toContain("not a month parameter");
    expect(broken((content) => (content.datasets[2].sql += " WHERE d > :month_from"))).toContain("cannot use parameters");
  });

  it("los meses son reales y estan en su rango", () => {
    expect(broken((content) => (content.parameters[0].value = "2026-13"))).toContain("needs");
    expect(broken((content) => (content.parameters[0].value = "2024-01"))).toContain("outside");
    expect(broken((content) => (content.parameters[0].from = "2000-01"))).toContain("36 months");
    expect(broken((content) => content.parameters.shift())).toContain("compare: needs a month");
  });

  it("limita cuantas piezas, consultas y texto caben", () => {
    expect(broken((content) => (content.nodes = Array.from({ length: 13 }, (_, i) => ({ ...content.nodes[0], id: `n${i}` }))))).toContain("at most 12");
    expect(broken((content) => (content.title = "x".repeat(61)))).toContain("over 60");
    expect(broken((content) => (content.nodes[2] = { ...content.nodes[0], id: "otra" }))).toContain("one metric");
  });

  it("no se rompe con cualquier cosa", () => {
    for (const value of [null, 3, "x", [], {}, { title: null }, { title: "a", nodes: [null], datasets: [[]] }, JSON.parse('{"__proto__":{"a":1},"title":"a"}')]) {
      expect(errorsOf(() => readDefinition("report", value, STANDARD_LEXICAL))).not.toBe("");
    }
  });

  it("los iconos del esquema son los que se dibujan", () => {
    expect(schemas.explanationNode.properties.steps.items.properties.icon.enum).toEqual([...IDEA_ICONS]);
  });
});

describe("definicion de una explicacion", () => {
  it("dice de donde sale cada cosa", () => {
    const { evidence: _evidence, ...unmarked } = idea;
    expect(errorsOf(() => readDefinition("explanation", explanation([unmarked]), STANDARD_LEXICAL))).toContain('needs "evidence"');
    expect(errorsOf(() => readDefinition("explanation", explanation([{ id: "d", type: "drawing", label: "D", svg: "<svg/>", alt: "x" }]), STANDARD_LEXICAL))).toContain('needs "evidence"');
  });
  it("cada tipo de paso lleva lo suyo", () => {
    expect(errorsOf(() => readDefinition("explanation", explanation([{ ...query, steps: idea.steps }]), STANDARD_LEXICAL))).toContain("needs code");
    expect(errorsOf(() => readDefinition("explanation", explanation([{ ...idea, steps: query.steps }]), STANDARD_LEXICAL))).toContain("needs an icon");
  });
  it("un dibujo pasa por su validador", () => {
    const drawing = { id: "d", type: "drawing", label: "D", svg: "<svg><script/></svg>", alt: "x", evidence: "simulated" };
    expect(errorsOf(() => readDefinition("explanation", explanation([drawing]), STANDARD_LEXICAL))).toContain("<script> is not allowed");
  });
});

describe("cambios sobre una revision", () => {
  const base = readDefinition("report", reportContent(), STANDARD_LEXICAL);

  it("cambia lo que nombra y conserva lo demas", () => {
    const { definition, touched, compare, values } = applyOperations(base, [
      { op: "putNode", node: { id: "rank", type: "stackedBar", label: "Clientes", dataset: "clients", category: "name", value: "total" } },
      { op: "setCompare", compare: true },
      { op: "setParameters", values: { month: "2026-02" } },
    ], STANDARD_LEXICAL);
    expect(definition.nodes.map((node) => `${node.id}:${node.type}`)).toEqual(["paid:metric", "trend:lineChart", "rank:stackedBar"]);
    expect(definition.nodes[0]).toEqual(base.nodes[0]);
    expect([touched, compare, values]).toEqual([["rank"], true, { month: "2026-02" }]);
  });

  it("un dataset nuevo marca las piezas que lo usan", () => {
    const { touched } = applyOperations(base, [{ op: "putDataset", dataset: { id: "clients", sql: "SELECT name, total FROM pay" } }], STANDARD_LEXICAL);
    expect(touched).toEqual(["paid", "rank"]);
  });

  it("mueve una pieza sin duplicarla", () => {
    const { definition } = applyOperations(base, [{ op: "putNode", node: base.nodes[1], after: "rank" }], STANDARD_LEXICAL);
    expect(definition.nodes.map((node) => node.id)).toEqual(["paid", "rank", "trend"]);
  });

  it("si una falla no se aplica ninguna", () => {
    const before = structuredClone(base);
    for (const operations of [
      [{ op: "setTitle", title: "Otro" }, { op: "removeDataset", id: "clients" }],
      [{ op: "setTitle", title: "Otro" }, { op: "removeNode", id: "nada" }],
      [{ op: "setTitle", title: "Otro", id: "x" }],
      [{ op: "setParameters", values: { month: "2030-01" } }],
      [{ op: "setParameters", values: { otro: "a" } }],
      [{ op: "replaceAll" }],
    ]) expect(errorsOf(() => applyOperations(base, operations, STANDARD_LEXICAL))).not.toBe("");
    expect(base).toEqual(before);
  });
});

it("los nombres se leen fuera de textos, comentarios y tipos", () => {
  expect([...usedNames("SELECT ':a', x::date, \":b\" -- :c\n FROM t /* :d */ WHERE x = :e AND y > :f_to AND z = a[1:n]", STANDARD_LEXICAL)]).toEqual(["e", "f_to"]);
});

it("un texto largo del agente se rechaza; uno guardado antes se sigue leyendo", () => {
  const long = "x".repeat(200);
  expect(() => readDefinition("report", { ...reportContent(), notes: long }, STANDARD_LEXICAL)).toThrow(/definition\.notes: over 160/);
  const base = readDefinition("report", { ...reportContent(), subtitle: "Lo cobrado por cliente" }, STANDARD_LEXICAL);
  expect(() => applyOperations(base, [{ op: "setText", finding: long }], STANDARD_LEXICAL)).toThrow(/finding: over 120/);
  expect(() => validateDefinition({ ...base, notes: long } as typeof base, STANDARD_LEXICAL)).not.toThrow();
});
