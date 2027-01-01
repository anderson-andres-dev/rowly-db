// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { acceptCompletion, autocompletion, completionStatus, currentCompletions, moveCompletionSelection, startCompletion } from "@codemirror/autocomplete";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { ENGINES, type SqlProfile } from "$lib/engines";
import type { SchemaObjects } from "$lib/types";
import { buildCatalogCompletions } from "./catalogCompletions";
import { completionMarks } from "./completionMarks";
import { catalogStatus, completionNotice, type CatalogStatus } from "./completionNotice";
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

const settle = () => new Promise((resolve) => setTimeout(resolve, 120));
const press = (key: string, options: KeyboardEventInit = {}) => runScopeHandlers(view!, new KeyboardEvent("keydown", { key, ...options }), "editor");
const status = new Compartment();

const shown = () => (completionStatus(view!.state) === "active" ? currentCompletions(view!.state).map((option) => option.displayLabel ?? option.label) : []);

// Escribe lo que va antes de `|` y espera lo que salga.
async function type(withCursor: string, engine: SqlProfile = ENGINES.mysql, catalogState: CatalogStatus = { state: "ready" }) {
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
      extensions: [dialect.language, sqlLexical.of(engine.lexical), statementIndex, completionMarks, completionNotice, status.of(catalogStatus.of(catalogState)), autocompletion({ ...completionDisplay, override: [source], activateOnTypingDelay: 0, interactionDelay: 0 })],
    }),
  });
  view.dispatch({ changes: { from: at - 1, insert: doc[at - 1] }, selection: { anchor: at }, userEvent: "input.type" });
  await settle();
  return shown();
}
// Lo que queda tras Enter, con el cursor marcado.
async function enter(withCursor: string, engine?: SqlProfile) {
  await type(withCursor, engine);
  acceptCompletion(view!);
  return written();
}
function written() {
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

  it("las palabras poco usadas, solo si no hay otra cosa que empiece igual", async () => {
    const found = await type("SELECT co| FROM sales");
    expect(found).toContain("COUNT");
    expect(found).not.toContain("COLLATE");
    expect(await type("SELECT coll| FROM sales")).toEqual(["COLLATE"]);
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

describe("lo que se escribe de una vez", () => {
  it("una columna sin FROM trae su tabla, y solo si no hay FROM", async () => {
    expect((await type("SELECT bo|"))[0]).toBe("boss_id FROM sellers");
    expect(await enter("SELECT bo|")).toBe("SELECT boss_id| FROM sellers");
    expect(await enter("SELECT bo|, 1;\nSELECT 2")).toBe("SELECT boss_id|, 1 FROM sellers;\nSELECT 2");
    expect(await type("SELECT boss| FROM customers")).toEqual([]);
  });

  it("`*` a pedido se cambia por sus columnas, calificadas si hay varias tablas", async () => {
    expect(await type("SELECT *| FROM coins")).toEqual([]);
    startCompletion(view!);
    await settle();
    expect(acceptCompletion(view!)).toBe(true);
    expect(written()).toBe("SELECT coin_id, code| FROM coins");
    await type("SELECT c.*| FROM coins c JOIN sellers s ON true");
    startCompletion(view!);
    await settle();
    acceptCompletion(view!);
    expect(written()).toBe("SELECT c.coin_id, c.code| FROM coins c JOIN sellers s ON true");
    // Una multiplicacion no es un asterisco, ni se adivina lo que no se conoce.
    for (const text of ["SELECT coin_id *| FROM coins", "SELECT *| FROM nothing"]) {
      await type(text);
      startCompletion(view!);
      await settle();
      expect(currentCompletions(view!.state).some((option) => /\*/.test(option.label)), text).toBe(false);
    }
  });

  it("los valores de un ENUM, con sus comillas", async () => {
    expect(await type("SELECT * FROM sales WHERE state = '|'")).toEqual(["open", "paid", "void"]);
    expect(await enter("SELECT * FROM sales WHERE state = 'p|'")).toBe("SELECT * FROM sales WHERE state = 'paid'|");
    expect(await enter("SELECT * FROM sales s WHERE s.state = |")).toBe("SELECT * FROM sales s WHERE s.state = 'open'|");
    expect(await enter("UPDATE sales SET state = '|' WHERE sale_id = 1")).toBe("UPDATE sales SET state = 'open'| WHERE sale_id = 1");
    expect(await type("SELECT * FROM sales WHERE total = '|'")).toEqual([]);
    expect(await type("SELECT * FROM customers WHERE name = 'se|'")).toEqual([]);
  });

  it("GROUP BY: lo que no agrega; ORDER BY: lo nombrado con AS", async () => {
    const grouped = "SELECT city, name, COUNT(*) AS cuantos FROM customers GROUP BY";
    expect(await type(`${grouped} |`)).toEqual(["city, name", "city", "name"]);
    expect(await enter(`${grouped} |`)).toBe(`${grouped} city, name|`);
    expect(await type("SELECT city FROM customers GROUP BY |")).toEqual([]);
    expect((await type(`${grouped} city ORDER BY cu|`))[0]).toBe("cuantos");
  });

  it("INSERT: con la primary key y sin ella; despues, las que faltan", async () => {
    expect(await type("INSERT INTO coins (|)")).toHaveLength(2);
    expect(await enter("INSERT INTO coins (|)")).toBe("INSERT INTO coins (code|)");
    expect(await type("INSERT INTO customers (name, n|)")).toEqual(["notes"]);
    expect(await type("INSERT INTO coins (code) VALUES (|)")).toEqual([]);
  });

  it("las tablas de un WITH y sus columnas tapan a las de la base", async () => {
    const cte = "WITH sales AS (SELECT city, COUNT(*) AS cuantas FROM customers GROUP BY city)";
    expect((await type(`${cte} SELECT * FROM sal|`))[0]).toBe("sales");
    expect((await type(`${cte} SELECT cu| FROM sales`))[0]).toBe("cuantas");
    expect(await type(`${cte} SELECT s.| FROM sales s`)).toEqual(["city", "cuantas"]);
    expect(await type(`${cte} SELECT tot| FROM sales`)).not.toContain("total");
    expect(await type("WITH r AS (SELECT * FROM coins) SELECT r.| FROM r")).toEqual(["coin_id", "code"]);
  });

  it("una tabla mal escrita: la corrige, sola o con el JOIN", async () => {
    const rows = await type("SELECT * FROM saless jo|");
    expect(view!.dom.querySelector("li")?.textContent).toContain("sales");
    // No se marca como escrito lo que no se escribio.
    expect(view!.dom.querySelector("li:first-child .cm-completionMatchedText")).toBeNull();
    expect(rows[1]).toMatch(/^JOIN \w+ \w+ ON /);
    acceptCompletion(view!);
    expect(written()).toBe("SELECT * FROM sales jo|");
    await type("SELECT * FROM saless jo|");
    moveCompletionSelection(true)(view!);
    acceptCompletion(view!);
    expect(written()).toBe(`SELECT * FROM sales ${rows[1]}|`);
    // WHERE sigue primero: Enter no corrige sin querer.
    expect(await enter("SELECT * FROM saless wh|")).toBe("SELECT * FROM saless WHERE|");
    expect(await type("CREATE TABLE saless (a int);\nSELECT * FROM saless jo|")).toEqual(["JOIN"]);
  });

  it("sin foreign keys, JOIN dice por que no hay mas", async () => {
    await type("SELECT * FROM coins c jo|");
    expect(currentCompletions(view!.state).map((option) => option.label)).toEqual(["JOIN"]);
    expect(currentCompletions(view!.state)[0].detail).toContain("coins");
  });
});

describe("marcar varias columnas", () => {
  it("Shift+Enter marca y quita sin cerrar; Enter escribe en ese orden", async () => {
    const rows = await type("SELECT c.| FROM customers c");
    moveCompletionSelection(true)(view!);
    press("Enter", { shiftKey: true });
    moveCompletionSelection(true)(view!);
    moveCompletionSelection(true)(view!);
    press("Enter", { shiftKey: true });
    moveCompletionSelection(false)(view!);
    press("Enter", { shiftKey: true });
    press("Enter", { shiftKey: true });
    expect(completionStatus(view!.state)).toBe("active");
    await settle();
    expect([...view!.dom.querySelectorAll(".cm-completionMark")].map((mark) => mark.textContent).join("|")).toBe("|1||2|");
    press("Enter");
    expect(written()).toBe(`SELECT c.${rows[1]}, c.${rows[3]}| FROM customers c`);
  });

  it("al cerrar la lista no queda nada marcado", async () => {
    const rows = await type("SELECT c.| FROM customers c");
    press("Enter", { shiftKey: true });
    press("Escape");
    await settle();
    startCompletion(view!);
    await settle();
    moveCompletionSelection(true)(view!);
    press("Enter");
    expect(written()).toBe(`SELECT c.${rows[1]}| FROM customers c`);
  });
});

describe("cuando el catalogo no esta", () => {
  const notice = () => view!.dom.querySelector(".cm-completionNotice");

  it("lo dice al nombrar una tabla, y al llegar abre la lista", async () => {
    await type("SELECT * FROM sa|", ENGINES.mysql, { state: "loading" });
    expect(notice()).not.toBeNull();
    view!.dispatch({ effects: status.reconfigure(catalogStatus.of({ state: "ready" })) });
    await settle();
    expect(notice()).toBeNull();
    expect(shown()).toContain("sales");
    await type("SELECT 1 wh|", ENGINES.mysql, { state: "loading" });
    expect(notice()).toBeNull();
  });

  it("si fallo, Ctrl+Espacio reintenta", async () => {
    let retries = 0;
    await type("SELECT * FROM zz|", ENGINES.mysql, { state: "failed", retry: () => (retries += 1) });
    expect(notice()).not.toBeNull();
    press(" ", { ctrlKey: true });
    expect(retries).toBe(1);
  });
});
