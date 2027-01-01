// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { autocompletion, currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ENGINES } from "$lib/engines";
import type { CatalogTable } from "$lib/types";
import { completionDisplay } from "./completionDisplay";
import { buildCompletionSource, buildSqlSchema, dialectFor } from "./completionSource";

// El orden que se ve: el de CodeMirror, que suma a la prioridad su propia
// puntuacion de lo escrito.

const table = (name: string, key: string, references: [string, string][] = []): CatalogTable => ({
  schema: "app",
  name,
  columns: [key, ...references.map(([column]) => column)].map((column, index) => ({ name: column, dataType: "int", nullable: false, isPrimaryKey: index === 0 })),
  foreignKeys: references.map(([column, referencedTable]) => ({ name: `fk_${column}`, column, referencedTable, referencedColumn: column })),
});
const CATALOG = [
  table("sales", "sale_id", [["customer_identifier", "customers"], ["plan_id", "plans"]]),
  table("customers", "customer_identifier"),
  table("plans", "plan_id"),
];

let view: EditorView | undefined;
afterEach(() => view?.destroy());

async function seen(withCursor: string) {
  const engine = ENGINES.mysql;
  const { schema, defaultSchema, fkIndex, tableIndex } = buildSqlSchema(CATALOG, { engine });
  const dialect = dialectFor(engine);
  const source = buildCompletionSource({ dialect, engine, schema, defaultSchema, fkIndex, tableIndex });
  const anchor = withCursor.indexOf("|");
  view?.destroy();
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc: withCursor.replace("|", ""), selection: { anchor }, extensions: [dialect.language, autocompletion({ ...completionDisplay, override: [source] })] }),
  });
  startCompletion(view);
  await expect.poll(() => currentCompletions(view!.state).length).toBeGreaterThan(0);
  return currentCompletions(view.state).map((option) => option.displayLabel ?? option.label);
}

describe("orden de los JOIN en la lista", () => {
  const ON = ["customers c ON c.customer_identifier = s.customer_identifier", "plans p ON p.plan_id = s.plan_id"];
  const USING = ["customers c USING (customer_identifier)", "plans p USING (plan_id)"];

  it("la palabra sola, los ON y despues los USING, se escriba como se escriba", async () => {
    for (const typed of ["j", "jo", "JO", "join"]) {
      const list = await seen(`SELECT * FROM sales s ${typed}|`);
      expect(list.slice(0, 5), typed).toEqual(["JOIN", ...[...ON, ...USING].map((text) => `JOIN ${text}`)]);
    }
  });

  it("escribiendo la tabla: su ON, su USING y la tabla sola", async () => {
    for (const typed of ["cu", "CU", "customers"]) {
      expect((await seen(`SELECT * FROM sales s JOIN ${typed}|`)).slice(0, 3), typed).toEqual([ON[0], USING[0], "customers"]);
    }
  });

  it("tras el ON, la condicion empieza por la tabla que se escribe", async () => {
    expect((await seen("SELECT * FROM sales s JOIN plans p ON p|"))[0]).toBe("p.plan_id = s.plan_id");
    expect((await seen("SELECT * FROM sales s JOIN plans p ON s|"))[0]).toBe("s.plan_id = p.plan_id");
  });
});

describe("como se pinta la lista", () => {
  const rows = () => [...view!.dom.querySelectorAll<HTMLElement>(".cm-tooltip-autocomplete li")];
  const marked = (row: HTMLElement) => [...(row.querySelector(".cm-completionRow") ?? row).querySelectorAll(".cm-completionMatchedText")].map((mark) => mark.textContent);

  it("un JOIN: la tabla, por que columna une y el SQL entero abajo", async () => {
    await seen("SELECT * FROM sales s JOIN cu|");
    await expect.poll(rows).not.toHaveLength(0);
    const painted = [...rows()[0].querySelectorAll(".cm-completionRow > span")].map((part) => part.textContent);
    expect(painted).toEqual(["customers c", "ON customer_identifier"]);
    const preview = view!.dom.querySelector(".cm-completionInfo .cm-completionPreview")!;
    expect([...preview.children].map((part) => part.textContent)).toEqual(["customers c", "ON c.customer_identifier = s.customer_identifier"]);
    expect(preview.querySelector(".s-kw")?.textContent).toBe("ON");
  });

  it("lo escrito se marca igual en un JOIN, una palabra clave, una tabla y una columna calificada", async () => {
    await seen("SELECT * FROM sales s jo|");
    await expect.poll(() => rows().slice(0, 2).map(marked)).toEqual([["JO"], ["JO"]]);
    await seen("SELECT * FROM cus|");
    await expect.poll(() => marked(rows()[0])).toEqual(["cus"]);
    await seen("SELECT plan| FROM sales s JOIN plans p ON true");
    await expect.poll(() => rows().slice(0, 2).map((row) => [row.querySelector(".cm-completionRow")?.textContent, marked(row)])).toEqual([
      // En el orden de la consulta.
      ["s.plan_id", ["plan"]],
      ["p.plan_id", ["plan"]],
    ]);
  });
});
