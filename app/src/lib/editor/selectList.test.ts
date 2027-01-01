import { describe, expect, it } from "vitest";
import { ENGINES } from "$lib/engines";
import { comparedColumn, cteDefinitions, insertColumns, nearestName, selectItems } from "./selectList";

const lexical = ENGINES.mysql.lexical;

describe("selectItems", () => {
  it("separa por las comas de fuera, con su AS y si agrega", () => {
    const items = selectItems("SELECT DISTINCT c.country, CONCAT(a, ', ', b) AS full, COUNT(*) AS total, 1 + x FROM t", lexical);
    expect(items.map(({ text, name, aggregate }) => [text, name, aggregate])).toEqual([
      ["c.country", "country", false],
      ["CONCAT(a, ', ', b)", "full", false],
      ["COUNT(*)", "total", true],
      ["1 + x", undefined, false],
    ]);
  });

  it("una ventana no se agrupa; `*` y `t.*` se reconocen, una multiplicacion no", () => {
    expect(selectItems("SELECT SUM(x) OVER (PARTITION BY y), t.*, a * b FROM t", lexical).map(({ aggregate, star }) => [aggregate, star])).toEqual([
      [true, false],
      [false, true],
      [false, false],
    ]);
  });
});

describe("cteDefinitions", () => {
  it("varias, con columnas propias y MATERIALIZED", () => {
    const text = "WITH RECURSIVE a (x, y) AS (SELECT 1, (2)), b AS NOT MATERIALIZED (SELECT z FROM a) SELECT * FROM b";
    const found = cteDefinitions(text, lexical);
    expect(found.map(({ name, columns }) => [name, columns])).toEqual([["a", ["x", "y"]], ["b", undefined]]);
    expect(text.slice(found[1].from, found[1].to)).toBe("SELECT z FROM a");
  });

  it("WITH ROLLUP no define nada", () => {
    expect(cteDefinitions("SELECT a FROM t GROUP BY a WITH ROLLUP", lexical)).toEqual([]);
  });
});

describe("insertColumns", () => {
  it("solo dentro de la lista de columnas", () => {
    expect(insertColumns("INSERT INTO s.t (a, b, ", lexical)).toMatchObject({ schema: "s", table: "t", written: ["b", "a"] });
    expect(insertColumns("INSERT INTO t (a) VALUES (", lexical)).toBeUndefined();
    expect(insertColumns("SELECT f(", lexical)).toBeUndefined();
  });
});

describe("comparedColumn", () => {
  it("la columna, con o sin comillas abiertas", () => {
    expect(comparedColumn("WHERE s.state = 'pa")).toEqual({ qualifier: "s", column: "state", quoted: true, typed: "pa" });
    expect(comparedColumn("WHERE state IN ('a', ")).toMatchObject({ column: "state", quoted: false });
    expect(comparedColumn("WHERE state = pa")).toBeUndefined();
  });
});

describe("nearestName", () => {
  it("una letra de mas, de menos o cambiada de lugar; con dos parecidas, ninguna", () => {
    const names = ["sales", "sellers", "customers", "coin", "coins"];
    expect(nearestName("saless", names)).toBe("sales");
    expect(nearestName("slaes", names)).toBe("sales");
    expect(nearestName("cusotmer", names)).toBe("customers");
    expect(nearestName("coinz", names)).toBeUndefined();
    expect(nearestName("sales", names)).toBeUndefined();
    expect(nearestName("orders", names)).toBeUndefined();
  });
});
