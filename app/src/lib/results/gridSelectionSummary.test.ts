import { describe, expect, it } from "vitest";
import type { CellValue } from "$lib/results/resultEditing";
import { isNumericType, summarizeSelection } from "$lib/results/gridSelectionSummary";

const text = (value: string): CellValue => ({ kind: "text", value });

// abon_codi (int), nombre (varchar), saldo (decimal), telefono (varchar)
const TYPES = ["int unsigned", "varchar(120)", "decimal(12,2)", "varchar(10)"];
const DATA: (string | null)[][] = [
  ["101439", "Freddy", "10.10", "0967894466"],
  ["103826", "Manuel", "0.20", "0999889220"],
  ["106695", "Angela", null, "0988384641"],
  ["104155", "Dayanara", "-5.05", "0992648650"],
];

function summary(ranges: { minRow: number; maxRow: number; minCol: number; maxCol: number }[], hidden: number[] = [], keys: number[] = []) {
  return summarizeSelection({
    ranges,
    columnTypes: TYPES,
    isKey: (col) => keys.includes(col),
    totalRows: DATA.length,
    value: (row, col) => (DATA[row][col] === null ? { kind: "null" } : text(DATA[row][col] as string)),
    hidden: (row) => hidden.includes(row),
  });
}

describe("tipos numericos", () => {
  it("por nombre exacto, con modificadores y parentesis", () => {
    for (const type of ["int", "int unsigned", "bigint", "decimal(12,2)", "numeric", "double precision", "tinyint(1)", "real", "float8"]) {
      expect(isNumericType(type), type).toBe(true);
    }
    for (const type of ["varchar(10)", "interval", "point", "text", "date", "json", "character varying(255)"]) {
      expect(isNumericType(type), type).toBe(false);
    }
  });
});

describe("resumen de la seleccion", () => {
  it("filas, celdas y suma exacta de lo numerico", () => {
    const found = summary([{ minRow: 0, maxRow: 3, minCol: 2, maxCol: 2 }]);
    expect(found).toEqual({ rows: 4, cells: 4, sum: "5.25", average: "1.75", scale: 2 });
  });

  it("0.1 + 0.2 es 0.3, sin error de coma flotante", () => {
    const found = summarizeSelection({
      ranges: [{ minRow: 0, maxRow: 1, minCol: 0, maxCol: 0 }],
      columnTypes: ["numeric"],
      totalRows: 2,
      value: (row) => text(row === 0 ? "0.1" : "0.2"),
      hidden: () => false,
    });
    expect(found.sum).toBe("0.3");
  });

  it("los numeros guardados como texto (telefonos) no se suman", () => {
    const found = summary([{ minRow: 0, maxRow: 1, minCol: 3, maxCol: 3 }]);
    expect(found).toEqual({ rows: 2, cells: 2, sum: null, average: null, scale: 0 });
  });

  it("varias columnas: cuenta todas, suma solo las numericas", () => {
    const found = summary([{ minRow: 0, maxRow: 1, minCol: 0, maxCol: 3 }]);
    expect(found.rows).toBe(2);
    expect(found.cells).toBe(8);
    expect(found.sum).toBe("205275.30");
  });

  it("lo oculto por el filtro no cuenta", () => {
    const found = summary([{ minRow: 0, maxRow: 3, minCol: 2, maxCol: 2 }], [0, 3]);
    expect(found).toEqual({ rows: 2, cells: 2, sum: "0.20", average: null, scale: 2 });
  });

  it("rangos que se solapan (Ctrl+clic) no cuentan dos veces", () => {
    const found = summary([
      { minRow: 0, maxRow: 1, minCol: 2, maxCol: 2 },
      { minRow: 1, maxRow: 2, minCol: 2, maxCol: 2 },
    ]);
    expect(found).toEqual({ rows: 3, cells: 3, sum: "10.30", average: "5.15", scale: 2 });
  });

  it("negativos que dejan la suma bajo cero", () => {
    const found = summary([{ minRow: 3, maxRow: 3, minCol: 2, maxCol: 2 }]);
    expect(found.sum).toBe("-5.05");
  });
});

describe("claves y promedio", () => {
  const row = { minRow: 0, maxRow: 0, minCol: 0, maxCol: 3 };

  it("una fila entera no suma su clave con el saldo", () => {
    expect(summary([row], [], [0]).sum).toBe("10.10");
  });

  it("un saldo NULL no hace sumar la clave", () => {
    expect(summary([{ ...row, minRow: 2, maxRow: 2 }], [], [0]).sum).toBeNull();
  });

  it("si solo hay claves numericas, se suman", () => {
    expect(summary([{ minRow: 0, maxRow: 1, minCol: 0, maxCol: 1 }], [], [0]).sum).toBe("205265");
  });

  it("el promedio se redondea al mas cercano, tambien bajo cero", () => {
    const average = (...values: string[]) =>
      summarizeSelection({
        ranges: [{ minRow: 0, maxRow: values.length - 1, minCol: 0, maxCol: 0 }],
        columnTypes: ["numeric"],
        totalRows: values.length,
        value: (at) => text(values[at]),
        hidden: () => false,
      }).average;
    expect(average("1", "2")).toBe("1.5");
    expect(average("100", "200")).toBe("150");
    expect(average("1", "1", "0")).toBe("0.67");
    expect(average("-1", "-1", "0")).toBe("-0.67");
    expect(average("0.005", "0.006")).toBe("0.006");
    expect(average("10.00", "20.00")).toBe("15.00");
  });
});
