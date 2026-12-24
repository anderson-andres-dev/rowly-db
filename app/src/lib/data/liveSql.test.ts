import { describe, expect, it } from "vitest";
import { mysql } from "$lib/engines/mysql";
import { postgres } from "$lib/engines/postgres";
import type { EditableColumn, ResultEditInfo } from "$lib/results/resultEditing";
import { identity, keysWhere, locate, matchingSql, roundDecimal, storedValue } from "./liveSql";

const columns = [{ name: "id", type: "INT" }, { name: "nombre", type: "VARCHAR" }];
const column = (name: string, dataType = "int"): EditableColumn => ({ name, dataType, nullable: true, isPrimaryKey: name === "id", defaultValue: null, generated: false });
const info: ResultEditInfo = { target: { schema: "s", table: "t" }, columns: [column("id"), column("nombre")], keyColumns: ["ID"] };

describe("filas de una grilla en SQL", () => {
  it("una fila es su clave si se puede editar; si no, entera", () => {
    expect(identity(columns, info)).toEqual([0]);
    expect(identity(columns, null)).toEqual([0, 1]);
    expect(identity(columns, { ...info, keyColumns: ["otra"] })).toEqual([0, 1]);
  });

  it("la condicion habla de las columnas de la consulta y un comentario al final no se come el resto", () => {
    expect(matchingSql("SELECT * FROM t -- todas", columns, [0], "edad > 20 -- mayores", ["edad + 1"], mysql)).toBe(
      `SELECT ${mysql.identifier("id")}, (\nedad + 1\n) AS rowly_new_1\nFROM (\nSELECT * FROM t -- todas\n) AS rowly_rows\nWHERE (\nedad > 20 -- mayores\n)`,
    );
  });

  it("las filas elegidas a mano se dicen por su clave, con nulos y comillas", () => {
    const rows = [["1", "O'Hara"], ["2", null]];
    const where = keysWhere(rows, [0, 1], columns, [0, 1], postgres);
    expect(where).toContain("O''Hara");
    expect(where).toMatch(/nombre"? IS NULL/);
    expect(where.split(" OR ")).toHaveLength(2);
  });

  it("encuentra las filas a la vista y lo que se calculo para cada una", () => {
    const rows = [["1", "a"], ["2", "b"], ["3", "c"]];
    expect([...locate(rows, [0], [["3", "30"], ["1", "10"], ["9", "90"]])]).toEqual([[0, ["10"]], [2, ["30"]]]);
    expect(locate(rows, [0], []).size).toBe(0);
    // Nulo no es la palabra NULL.
    expect(locate([[null], ["null"]], [0], [[null]]).size).toBe(1);
  });

  it("redondea sobre el texto, sin coma flotante", () => {
    expect([["10.98900", 2], ["1.005", 2], ["-0.004", 2], ["-1.5", 0], ["99.995", 2], ["12345678901234567.125", 2], ["5", 2], ["1e5", 2]].map(([text, scale]) => roundDecimal(text as string, scale as number))).toEqual([
      "10.99", "1.01", "0.00", "-2", "100.00", "12345678901234567.13", "5.00", "1e5",
    ]);
  });

  it("la grilla enseña lo que guarda la columna", () => {
    expect(storedValue("10.98900", column("precio", "decimal(10,2)"))).toEqual({ kind: "text", value: "10.99" });
    expect(storedValue("10.98900", column("precio", "double"))).toEqual({ kind: "text", value: "10.98900" });
    expect(storedValue(null, column("precio"))).toEqual({ kind: "null" });
  });
});
