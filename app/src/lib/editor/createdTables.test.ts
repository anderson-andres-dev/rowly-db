import { describe, expect, it, vi } from "vitest";
import { Text } from "@codemirror/state";
import { createdTables } from "$lib/editor/createdTables";

const created = (sql: string) => createdTables(Text.of(sql.split("\n")));

describe("tablas que crea el documento", () => {
  it("CREATE TABLE, TEMPORARY, TEMP, IF NOT EXISTS, OR REPLACE y vistas", () => {
    expect(
      created(
        [
          "CREATE TEMPORARY TABLE tmp_mora AS SELECT 1;",
          "create temp table tmp_pg (id int);",
          "CREATE TABLE IF NOT EXISTS bitacora (id INT);",
          "CREATE OR REPLACE VIEW v_saldos AS SELECT 1;",
          "CREATE MATERIALIZED VIEW mv AS SELECT 1;",
        ].join("\n"),
      ),
    ).toEqual(["bitacora", "mv", "tmp_mora", "tmp_pg", "v_saldos"]);
  });

  it("con schema o comillas, el nombre sin ellos", () => {
    expect(created("CREATE TABLE `app`.`reporte` (id INT);\nCREATE TABLE \"Resumen\" (id int);")).toEqual([
      "Resumen",
      "reporte",
    ]);
  });

  it("el nombre en la linea siguiente", () => {
    expect(created("CREATE TEMPORARY TABLE\n  tmp_x AS SELECT 1;")).toEqual(["tmp_x"]);
  });

  it("tras editar en cualquier sitio da lo mismo que leyendolo entero, y sin volver a leerlo", () => {
    let seed = 7;
    const random = (limit: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % limit;
    const lines = ["SELECT 1;", "CREATE TABLE", "  tmp_a (id INT);", "create view v_b as", "", "DROP TABLE x;"];
    let doc = Text.of(Array.from({ length: 3000 }, () => lines[random(lines.length)]));
    for (let round = 0; round < 60; round++) {
      const from = random(doc.length);
      const to = Math.min(doc.length, from + random(200));
      doc = doc.replace(from, to, Text.of(["", `CREATE TABLE nueva_${round}`, lines[random(lines.length)]]));
      expect(createdTables(doc)).toEqual(created(doc.toString()));
    }
    const read = vi.spyOn(Object.getPrototypeOf(Text.of([""])), "iterLines");
    createdTables(doc.replace(10, 11, Text.of(["y"])));
    expect(read.mock.calls.length).toBeLessThan(4);
    read.mockRestore();
  });

  it("sin CREATE, nada", () => {
    expect(created("SELECT * FROM clientes;\nDROP TABLE tmp;")).toEqual([]);
  });
});
