// @vitest-environment happy-dom
import { sql } from "@codemirror/lang-sql";
import { forceParsing } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { ENGINES } from "$lib/engines";
import { buildCmTheme } from "$lib/theming/codemirrorTheme";
import { palettes } from "$lib/theming/palettes";
import { SYNTAX_CLASSES } from "$lib/theming/syntaxStyles";
import { highlightSql } from "./highlight";

const SHORT: Record<string, string> = {
  "s-kw": "kw", "s-op": "op", "s-fn": "fn", "s-bi": "fn", "s-type": "type", "s-con": "con", "s-par": "par", "s-tab": "tab", "s-col": "col", "s-ali": "ali",
  "cm-sqlKeyword": "kw", "cm-sqlWordOperator": "op", "cm-sqlFunction": "fn", "cm-sqlBuiltinCall": "fn", "cm-sqlType": "type", "cm-sqlConstant": "con",
  "cm-sqlParameter": "par", "cm-sqlTable": "tab", "cm-sqlColumn": "col", "cm-sqlQualifier": "ali",
};

// "SELECT/kw id/col": cada palabra con su rol.
function read(root: Element): string {
  const out: string[] = [];
  root.querySelectorAll("span").forEach((span) => {
    const role = [...span.classList].map((name) => SHORT[name]).find(Boolean);
    if (role) out.push(`${span.textContent}/${role}`);
  });
  return out.join(" ").replace(/:\/par (\w+)\/par/g, ":$1/par");
}

function editor(text: string, engine: "mysql" | "postgres"): string {
  const state = EditorState.create({ doc: text, extensions: [sql({ dialect: ENGINES[engine].editorDialect }), buildCmTheme(palettes.rowly.dark.editor, "dark")] });
  const view = new EditorView({ state });
  forceParsing(view, text.length, 5000);
  const result = read(view.contentDOM);
  view.destroy();
  return result;
}

function preview(text: string): string {
  const root = document.createElement("pre");
  root.innerHTML = highlightSql(text);
  return read(root);
}

const CASES: [string, string, string][] = [
  ["consulta con JOIN, funciones y alias",
    "SELECT c.nombre, COUNT(p.id) AS compras, mi_funcion(c.id) FROM clientes c LEFT JOIN tienda.pedidos AS p ON p.cliente_id = c.id AND p.estado IS NOT NULL WHERE c.correo LIKE 'a%' AND p.creado >= :desde",
    "SELECT/kw c/ali nombre/col COUNT/fn p/ali id/col AS/kw compras/col mi_funcion/fn c/ali id/col FROM/kw clientes/tab c/ali LEFT/kw JOIN/kw tienda/ali pedidos/tab AS/kw p/ali ON/kw p/ali cliente_id/col c/ali id/col AND/op p/ali estado/col IS/op NOT/op NULL/con WHERE/kw c/ali correo/col LIKE/op AND/op p/ali creado/col :desde/par"],
  ["nombres que el dialecto cree palabras clave",
    "SELECT status, name, date, count FROM user ORDER BY type",
    "SELECT/kw status/col name/col date/col count/col FROM/kw user/tab ORDER/kw BY/kw type/col"],
  ["LEFT como funcion y como JOIN", "SELECT LEFT(a, 2) FROM t LEFT JOIN u USING (id)",
    "SELECT/kw LEFT/fn a/col FROM/kw t/tab LEFT/kw JOIN/kw u/tab USING/kw id/col"],
  ["INSERT: la tabla con parentesis no es una funcion", "INSERT INTO pedidos (id, total) VALUES (1, NOW())",
    "INSERT/kw INTO/kw pedidos/tab id/col total/col VALUES/kw NOW/fn"],
  ["UPDATE y DELETE", "UPDATE pedidos p SET p.total = 1 WHERE id IN (1, 2); DELETE FROM pagos WHERE id = 3",
    "UPDATE/kw pedidos/tab p/ali SET/kw p/ali total/col WHERE/kw id/col IN/op DELETE/kw FROM/kw pagos/tab WHERE/kw id/col"],
  ["varias tablas con coma y tabla derivada", "SELECT 1 FROM a x, b y, (SELECT id FROM c) z WHERE x.id = y.id",
    "SELECT/kw FROM/kw a/tab x/ali b/tab y/ali SELECT/kw id/col FROM/kw c/tab z/ali WHERE/kw x/ali id/col y/ali id/col"],
  ["WITH", "WITH ventas AS (SELECT id FROM pedidos) SELECT * FROM ventas",
    "WITH/kw ventas/tab AS/kw SELECT/kw id/col FROM/kw pedidos/tab SELECT/kw FROM/kw ventas/tab"],
  ["EXTRACT no nombra una tabla", "SELECT EXTRACT(YEAR FROM creado) FROM t",
    "SELECT/kw EXTRACT/fn YEAR/kw FROM/kw creado/col FROM/kw t/tab"],
  ["INTERVAL", "SELECT NOW() - INTERVAL 30 DAY, day FROM t", "SELECT/kw NOW/fn INTERVAL/kw DAY/kw day/col FROM/kw t/tab"],
  ["CREATE TABLE", "CREATE TABLE IF NOT EXISTS pagos (id INT NOT NULL PRIMARY KEY, monto DECIMAL(10, 2) DEFAULT 0, pedido INT REFERENCES pedidos (id))",
    "CREATE/kw TABLE/kw IF/kw NOT/kw EXISTS/kw pagos/tab id/col INT/type NOT/op NULL/con PRIMARY/kw KEY/kw monto/col DECIMAL/type DEFAULT/kw pedido/col INT/type REFERENCES/kw pedidos/tab id/col"],
  ["CREATE INDEX", "CREATE INDEX idx_total ON pedidos (total)", "CREATE/kw INDEX/kw idx_total/col ON/kw pedidos/tab total/col"],
  ["CASE", "SELECT CASE WHEN a > 1 THEN 'x' ELSE NULL END AS nivel FROM t",
    "SELECT/kw CASE/kw WHEN/kw a/col THEN/kw ELSE/kw NULL/con END/kw AS/kw nivel/col FROM/kw t/tab"],
  ["UNION ALL es una sola palabra clave", "SELECT 1 UNION ALL SELECT 2", "SELECT/kw UNION/kw ALL/kw SELECT/kw"],
];

describe("roles de las palabras del SQL", () => {
  for (const [name, text, expected] of CASES) {
    it(`${name}: la vista de solo lectura`, () => expect(preview(text)).toBe(expected));
    for (const engine of ["mysql", "postgres"] as const) {
      it(`${name}: el editor (${engine})`, () => expect(editor(text, engine)).toBe(expected));
    }
  }

  it("un nombre entre comillas es un nombre, no un texto", () => {
    expect(editor("SELECT `a b` FROM `t x`", "mysql")).toBe("SELECT/kw `a b`/col FROM/kw `t x`/tab");
    expect(preview("SELECT `a b` FROM `t x`")).toBe("SELECT/kw `a b`/col FROM/kw `t x`/tab");
  });

  it("un cast de Postgres es un tipo y no un parametro", () => {
    expect(editor("SELECT a::text, :b FROM t", "postgres")).toBe("SELECT/kw a/col text/type :b/par FROM/kw t/tab");
    expect(preview("SELECT a::text, :b FROM t")).toBe("SELECT/kw a/col text/type :b/par FROM/kw t/tab");
  });

  it("los temas de referencia no cambian los nombres", () => {
    for (const family of ["datagrip", "vscode"] as const) {
      const { table, column, qualifier, emphasis } = palettes[family].dark.editor;
      expect([table, column, qualifier, emphasis]).toEqual([undefined, undefined, undefined, undefined]);
    }
    expect(new Set(Object.values(SYNTAX_CLASSES)).size).toBe(Object.keys(SYNTAX_CLASSES).length);
  });
});
