import { describe, expect, it, vi } from "vitest";
import { typeProblem } from "./cellTypes";
import { localValue } from "./localFormats";
import { EMPTY_EDITS, buildChanges, inverseOf, rowLabels, type EditableColumn, type ResultEditInfo } from "./resultEditing";

describe("lo escrito como se escribe aqui", () => {
  it.each([
    ["24,99", "24.99"],
    ["$ 30", "30"],
    ["$1.250,50", "1250.50"],
    ["1,250.50", "1250.50"],
    ["1.250.000", "1250000"],
    ["-3,5", "-3.5"],
    ["1 250,5", "1250.5"],
    ["24.99", "24.99"],
  ])("%s es %s", (typed, stored) => expect(localValue(typed, "decimal(10,2)")).toBe(stored));

  it.each(["1.250", "1,250", "1.2.3", "12,34,5", "treinta", "", "1.25,000.1"])("%s no se adivina", (typed) => {
    expect(localValue(typed, "decimal(10,2)")).toBe(typed);
  });

  it("lo que tiene dos lecturas se marca, con las dos", () => {
    const column = { name: "p", dataType: "decimal(10,2)", nullable: true, isPrimaryKey: false, defaultValue: null, generated: false };
    expect(typeProblem(column, { kind: "text", value: "1.250" })).toEqual({ key: "type.thousands", params: { whole: "1250", decimal: "1.25" } });
    expect(typeProblem(column, { kind: "text", value: "1,250" })).not.toBeNull();
    expect(typeProblem({ ...column, dataType: "decimal(10,3)" }, { kind: "text", value: "1.250" })).toBeNull();
  });

  it("fechas: solo las que no se confunden", () => {
    expect(localValue("31/12/1990", "date")).toBe("1990-12-31");
    expect(localValue("12/31/1990 10:30", "datetime")).toBe("1990-12-31 10:30");
    expect(localValue("5/5/2026", "date")).toBe("2026-05-05");
    expect(localValue("05/06/2026", "date")).toBe("05/06/2026");
    expect(localValue("31/12/1990", "varchar(20)")).toBe("31/12/1990");
  });
});

describe("lo que se guarda", () => {
  const column = (name: string, dataType: string, nullable = true): EditableColumn => ({ name, dataType, nullable, isPrimaryKey: name === "id", defaultValue: null, generated: false });
  const info: ResultEditInfo = { target: { schema: "s", table: "clientes" }, columns: [column("id", "int", false), column("cedula", "char(10)", false), column("nombre", "varchar(80)")], keyColumns: ["id"] };
  const rows = [["1", "0102", "Ana"], ["2", "0103", null]];

  it("hoy y ahora, en los idiomas de la app, solo en columnas de fecha", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 4, 9, 5, 7));
    try {
      expect(localValue("Hoy", "date")).toBe("2026-12-04");
      expect(localValue("ahora", "date")).toBe("2026-12-04");
      expect(localValue("aujourd’hui", "datetime")).toBe("2026-12-04 00:00:00");
      expect(localValue(" now ", "timestamp without time zone")).toBe("2026-12-04 09:05:07");
      expect(localValue("hoy", "varchar(20)")).toBe("hoy");
    } finally {
      vi.useRealTimers();
    }
  });

  it("devolverlo solo vale para ediciones", () => {
    const edits = { ...EMPTY_EDITS, updates: new Map([[1, new Map([[2, { kind: "text" as const, value: "Bea" }]])]]) };
    const changes = buildChanges(edits, info, rows);
    const back = inverseOf(changes)!;
    expect(back.updates[0].set).toEqual([{ column: "nombre", value: { kind: "null" } }]);
    expect(inverseOf(back)).toEqual(changes);
    expect(inverseOf(buildChanges({ ...EMPTY_EDITS, deleted: new Set([0]) }, info, rows))).toBeNull();
    const key = { ...EMPTY_EDITS, updates: new Map([[0, new Map([[0, { kind: "text" as const, value: "9" }]])]]) };
    expect(inverseOf(buildChanges(key, info, rows))).toBeNull();
  });

  it("cada fila se llama por su nombre y su clave", () => {
    expect(rowLabels({ ...EMPTY_EDITS, deleted: new Set([1, 0]) }, info, rows)).toEqual({ deletes: ["Ana (id 1)", "id 2"], updates: [] });
  });

  it("una obligatoria sin llenar se omite: la dice la base, no un NULL", () => {
    const inserted = [[{ kind: "null" as const }, { kind: "null" as const }, { kind: "null" as const }]];
    expect(buildChanges({ ...EMPTY_EDITS, inserted }, info, rows).inserts[0].map(({ value }) => value.kind)).toEqual(["default", "default", "null"]);
  });
});
