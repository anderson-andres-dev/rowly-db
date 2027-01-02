import { describe, expect, it } from "vitest";
import { translator } from "$lib/i18n";
import type { DestructiveStatement, StatementSubject } from "$lib/types";
import { guardText } from "./guardText";

const es = translator("es");
const ask = (statement: DestructiveStatement, subject: Partial<StatementSubject> | null, ...more: (DestructiveStatement | null)[]) => {
  const { title, message } = guardText({ statements: [statement, ...more], subject: subject && { action: "other", table: null, column: null, ...subject }, schema: "public" }, es, "es");
  return [title, message];
};

describe("pregunta antes de ejecutar", () => {
  it("nombra la tabla y dice que se pierde", () => {
    expect(ask("dropTable", { action: "dropTable", table: "public.clientes" })).toEqual(["¿Eliminar la tabla «clientes»?", "Sus registros serán eliminados."]);
    expect(ask("deleteWithoutWhere", { action: "delete", table: "clientes" })).toEqual(["¿Borrar todos los registros de «clientes»?", "La consulta no tiene WHERE."]);
    expect(ask("dropColumn", { action: "dropColumn", table: "clientes", column: "fax" })).toEqual(["¿Eliminar la columna «fax» de «clientes»?", "Sus datos serán eliminados."]);
  });

  it("el schema se dice si no es el de la conexion", () => {
    expect(ask("dropTable", { action: "dropTable", table: "otro.clientes" })[0]).toBe("¿Eliminar la tabla «otro.clientes»?");
  });

  it("sin saber a que toca, no inventa un nombre", () => {
    expect(ask("deleteWithoutWhere", null)).toEqual(["¿Ejecutar esta instrucción?", "Contiene DELETE sin WHERE."]);
    expect(ask("writeInProduction", { action: "other" })).toEqual(["¿Ejecutar esta instrucción?", ""]);
    expect(ask("dropColumn", { action: "alterTable", table: "clientes" })).toEqual(["¿Modificar la estructura de «clientes»?", "Contiene DROP COLUMN."]);
  });

  it("un script se cuenta entero", () => {
    expect(ask("truncate", null, null, "dropTable", "truncate")).toEqual(["¿Ejecutar 4 instrucciones?", "Contiene TRUNCATE y DROP TABLE."]);
    expect(ask("writeInProduction", null, null)).toEqual(["¿Ejecutar 2 instrucciones?", ""]);
  });

  it("en produccion dice que hace", () => {
    expect(ask("writeInProduction", { action: "insert", table: "public.clientes" })[0]).toBe("¿Agregar registros a «clientes»?");
    expect(ask("writeInProduction", { action: "drop", table: "activos" })[0]).toBe("¿Eliminar «activos»?");
  });
});
