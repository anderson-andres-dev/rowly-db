// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { acceptCompletion, autocompletion, completionStatus, currentCompletions } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ENGINES, type SqlProfile } from "$lib/engines";
import type { SchemaObjects } from "$lib/types";
import { buildCatalogCompletions } from "./catalogCompletions";
import { completionDisplay } from "./completionDisplay";
import { buildCompletionSource, buildSqlSchema, dialectFor } from "./completionSource";
import { sqlLexical, statementIndex } from "./statementIndex";

// Los casos de docs/specs/editor/mockup/autocompletado, escribiendo la ultima
// letra en un editor de verdad: que lista sale sola y que escribe Enter.

const column = (name: string, dataType = "int", isPrimaryKey = false) => ({ name, dataType, nullable: false, isPrimaryKey });
const table = (name: string, columns: ReturnType<typeof column>[], foreignKeys: [string, string, string][] = [], schema = "shop") => ({
  schema,
  name,
  kind: "table" as const,
  columns,
  foreignKeys: foreignKeys.map(([own, referencedTable, referencedColumn]) => ({ name: `fk_${own}`, column: own, referencedSchema: schema, referencedTable, referencedColumn })),
});
const SHOP = [
  table("customers", [column("customer_id", "int", true), column("name", "varchar(80)"), column("email", "varchar(120)"), column("city", "varchar(60)"), column("notes", "text")]),
  table("sellers", [column("seller_id", "int", true), column("name", "varchar(80)"), column("email", "varchar(120)"), column("boss_id")], [["boss_id", "sellers", "seller_id"]]),
  table("sales", [column("sale_id", "int", true), column("customer_id"), column("seller_id"), column("state", "enum('open','paid','void')"), column("total", "decimal(10,2)")], [
    ["customer_id", "customers", "customer_id"],
    ["seller_id", "sellers", "seller_id"],
  ]),
  table("sale_lines", [column("sale_id", "int", true), column("quantity")], [["sale_id", "sales", "sale_id"]]),
  table("coins", [column("coin_id", "int", true), column("code", "char(3)")]),
];
const routine = (name: string, kind: "function" | "procedure") => ({ name, kind, arguments: "", returnType: null, parameters: [] });
const SCHEMAS = [{ schema: "shop", tables: SHOP, routines: [routine("total_of", "function")], sequences: [], events: [], warnings: [] }] as unknown as SchemaObjects[];

let view: EditorView | undefined;
afterEach(() => view?.destroy());

const shown = () => (completionStatus(view!.state) === "active" ? currentCompletions(view!.state).map((option) => option.displayLabel ?? option.label) : []);

// Escribe lo que va antes de `|` y espera lo que salga.
async function type(withCursor: string, engine: SqlProfile = ENGINES.mysql) {
  const at = withCursor.indexOf("|");
  const doc = withCursor.replace("|", "");
  const catalog = buildSqlSchema([], { defaultSchema: "shop", engine, explorerSchemas: SCHEMAS });
  const dialect = dialectFor(engine);
  const source = buildCompletionSource({ dialect, engine, ...catalog, catalogCompletions: buildCatalogCompletions(SCHEMAS, engine, "shop") });
  view?.destroy();
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: doc.slice(0, at - 1) + doc.slice(at),
      selection: { anchor: at - 1 },
      extensions: [dialect.language, sqlLexical.of(engine.lexical), statementIndex, autocompletion({ ...completionDisplay, override: [source], activateOnTypingDelay: 0, interactionDelay: 0 })],
    }),
  });
  view.dispatch({ changes: { from: at - 1, insert: doc[at - 1] }, selection: { anchor: at }, userEvent: "input.type" });
  await new Promise((resolve) => setTimeout(resolve, 120));
  return shown();
}
// Lo que queda tras Enter, con el cursor marcado.
async function enter(withCursor: string, engine?: SqlProfile) {
  await type(withCursor, engine);
  acceptCompletion(view!);
  const { doc, selection } = view!.state;
  return `${doc.sliceString(0, selection.main.head)}|${doc.sliceString(selection.main.head)}`;
}

describe("solo lo que cabe donde esta el cursor", () => {
  it("al empezar, SELECT primero y solo lo que empieza igual", async () => {
    expect(await type("se|")).toEqual(["SELECT", "SET"]);
  });

  it("tras una columna ya escrita, FROM y no otra columna", async () => {
    expect(await type("SELECT name f|")).toEqual(["FROM"]);
    expect(await type("SELECT name em|")).toEqual([]);
    expect(await type("SELECT total * em| FROM customers")).toEqual(["email"]);
  });

  it("las columnas van antes que las funciones, y nada que no empiece por lo escrito", async () => {
    expect(await type("SELECT * FROM sales WHERE to|")).toEqual(["total", "total_of"]);
    expect(await type("SELECT ven| FROM customers")).toEqual([]);
  });

  it("dentro de una funcion se escribe lo mismo que fuera", async () => {
    expect((await type("SELECT SUM(tot|) FROM sales s JOIN customers c ON c.customer_id = s.customer_id"))[0]).toBe("total");
    expect(await enter("SELECT SUM(tot|) FROM sales")).toBe("SELECT SUM(total|) FROM sales");
  });

  it("tras AS va un nombre nuevo; en un CAST, un tipo", async () => {
    expect(await type("SELECT COUNT(*) AS to|")).toEqual([]);
    expect(await type("SELECT CAST(total AS dec|) FROM sales")).toContain("DECIMAL");
  });

  it("una palabra entera cierra la lista", async () => {
    expect(await type("SELECT * FROM sales|")).toEqual([]);
    expect(await type("SELECT * FROM sal|")).toEqual(["sale_lines", "sales"]);
  });
});

describe("columnas", () => {
  it("UPDATE ... SET ofrece las de su tabla", async () => {
    expect((await type("UPDATE customers SET n|")).slice(0, 2)).toEqual(["name", "notes"]);
    expect(await type("UPDATE customers s|")).toEqual(["SET"]);
    expect((await type("UPDATE customers SET name = 'x' WHERE ci|"))[0]).toBe("city");
  });

  it("repetidas, calificadas y en el orden de la consulta", async () => {
    expect((await type("SELECT cust| FROM sales s JOIN customers c ON c.customer_id = s.customer_id")).slice(0, 2)).toEqual(["s.customer_id", "c.customer_id"]);
  });

  it("tras el punto, en el orden de la tabla", async () => {
    expect(await type("SELECT s.| FROM sellers s")).toEqual(["seller_id", "name", "email", "boss_id"]);
  });

  it("elegir cambia la palabra entera", async () => {
    expect(await enter("SELECT nam|xx FROM customers")).toBe("SELECT name| FROM customers");
    expect(await enter("SELECT c.na|xx FROM customers c")).toBe("SELECT c.name| FROM customers c");
  });
});

describe("JOIN", () => {
  it("la lista sale sola tras `JOIN ` y `ON `, tambien al final de la sentencia", async () => {
    for (const engine of [ENGINES.mysql, ENGINES.postgres]) {
      expect((await type("SELECT * FROM sales s JOIN |", engine))).toContain("sale_lines sl ON s.sale_id = sl.sale_id");
      expect(await type("SELECT * FROM sales s JOIN customers c ON |", engine)).toEqual(["c.customer_id = s.customer_id"]);
      expect(await type("SELECT 1;\nSELECT * FROM sales s JOIN customers c ON |", engine)).toEqual(["c.customer_id = s.customer_id"]);
    }
    expect(await type("SELECT * FROM sales s JOIN customers c ON true; |")).toEqual([]);
  });

  it("una tabla consigo misma: dos filas que se distinguen", async () => {
    await type("SELECT * FROM sellers v JOIN |");
    const right = [...view!.dom.querySelectorAll(".cm-completionRow > span + span")].map((part) => part.textContent);
    expect(right).toEqual(expect.arrayContaining(["ON seller_id = boss_id", "ON boss_id = seller_id"]));
  });
});
