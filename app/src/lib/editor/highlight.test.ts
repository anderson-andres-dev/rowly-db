import { describe, expect, it } from "vitest";
import { highlightSql, highlightSqlLines } from "./highlight";

describe("highlightSql", () => {
  it("resalta cada cosa y escapa el texto", () => {
    expect(highlightSql("UPDATE t SET a = 'o''h<b>', n = 24;")).toBe(
      '<span class="s-kw">UPDATE</span> <span class="s-tab">t</span> <span class="s-kw">SET</span> ' +
        '<span class="s-col">a</span> <span class="s-pun">=</span> ' +
        '<span class="s-str">&#39;o&#39;&#39;h&lt;b&gt;&#39;</span><span class="s-pun">,</span> ' +
        '<span class="s-col">n</span> <span class="s-pun">=</span> <span class="s-num">24</span><span class="s-pun">;</span>',
    );
  });

  it("no pinta palabras clave dentro de identificadores citados ni nombres", () => {
    expect(highlightSql("SELECT `order`, order_id FROM t1")).toBe(
      '<span class="s-kw">SELECT</span> <span class="s-col">`order`</span><span class="s-pun">,</span> ' +
        '<span class="s-col">order_id</span> <span class="s-kw">FROM</span> <span class="s-tab">t1</span>',
    );
  });

  it("por lineas: el contexto sigue y ningun span queda abierto", () => {
    expect(highlightSqlLines("SELECT 'a\nb'\nFROM\n  t")).toEqual([
      '<span class="s-kw">SELECT</span> <span class="s-str">&#39;a</span>',
      '<span class="s-str">b&#39;</span>',
      '<span class="s-kw">FROM</span>',
      '  <span class="s-tab">t</span>',
    ]);
  });
});
