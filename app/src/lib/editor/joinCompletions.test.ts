import { describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { ENGINES, type SqlProfile } from "$lib/engines";
import type { CatalogTable, ForeignKey } from "$lib/types";
import { buildCompletionSource, buildSqlSchema, dialectFor } from "./completionSource";
import { visibleScope } from "./joinConditions";

// Lo que se sugiere al unir tablas: claves de varias columnas, varias claves a
// la misma tabla, otros schemas, USING, alias y subconsultas.

const table = (name: string, columns: string[], foreignKeys: ForeignKey[] = [], options: { schema?: string; keys?: string[] } = {}): CatalogTable => ({
  schema: options.schema ?? "app",
  name,
  columns: columns.map((column, index) => ({
    name: column,
    dataType: "integer",
    nullable: false,
    isPrimaryKey: options.keys ? options.keys.includes(column) : index === 0,
  })),
  foreignKeys,
});
const fk = (name: string, column: string, referencedTable: string, referencedColumn: string, referencedSchema = "app"): ForeignKey => ({
  name,
  column,
  referencedSchema,
  referencedTable,
  referencedColumn,
});

const CATALOG = [
  table("users", ["id", "name"]),
  table("orders", ["id", "user_id", "created_by", "total"], [fk("fk_user", "user_id", "users", "id"), fk("fk_author", "created_by", "users", "id")]),
  table("countries", ["country_id", "title"]),
  table("cities", ["city_id", "country_id"], [fk("fk_country", "country_id", "countries", "country_id")]),
  table("airports", ["airport_id", "country_id"], [fk("fk_country", "country_id", "countries", "country_id")]),
  table("invoices", ["serie", "number", "total"], [], { keys: ["serie", "number"] }),
  table("lines", ["line_id", "serie", "number"], [fk("fk_invoice", "serie", "invoices", "serie"), fk("fk_invoice", "number", "invoices", "number")]),
  table("notes", ["id", "inv_serie", "inv_number"], [fk("fk_note", "inv_serie", "invoices", "serie"), fk("fk_note", "inv_number", "invoices", "number")]),
  table("employees", ["id", "manager_id"], [fk("fk_manager", "manager_id", "employees", "id")]),
  // Sin claves foraneas declaradas.
  table("categories", ["id", "label"]),
  table("posts", ["id", "category_id"]),
  // El mismo nombre en otro schema, con su propia clave.
  table("users", ["uid"], [], { schema: "audit" }),
  table("events", ["id", "uid"], [fk("fk_event", "uid", "users", "uid", "audit")], { schema: "audit" }),
];

async function suggest(withCursor: string, explicit = true, engine: SqlProfile = ENGINES.postgres) {
  const pos = withCursor.indexOf("|");
  const doc = withCursor.replace("|", "");
  const { schema, defaultSchema, fkIndex, tableIndex } = buildSqlSchema(CATALOG, { defaultSchema: "app", engine });
  const dialect = dialectFor(engine);
  const state = EditorState.create({ doc, selection: { anchor: pos }, extensions: [dialect.language] });
  const source = buildCompletionSource({ dialect, engine, schema, defaultSchema, fkIndex, tableIndex });
  const options = [...((await source(new CompletionContext(state, pos, explicit)))?.options ?? [])];
  return options.sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0));
}
const labels = async (...args: Parameters<typeof suggest>) => (await suggest(...args)).map((option) => option.displayLabel ?? option.label);
const joins = async (...args: Parameters<typeof suggest>) => (await suggest(...args)).filter((option) => option.type === "join").map((option) => option.displayLabel ?? option.label);

describe("claves foraneas", () => {
  it("una clave de varias columnas es una sola condicion", async () => {
    expect(await joins("SELECT * FROM invoices i JOIN no|")).toContain("notes n ON i.serie = n.inv_serie AND i.number = n.inv_number");
    expect(await joins("SELECT * FROM invoices i JOIN notes n ON |")).toContain("i.serie = n.inv_serie AND i.number = n.inv_number");
    // Ni partida en pedazos, aunque las columnas se llamen igual.
    expect(await joins("SELECT * FROM invoices i JOIN lines l ON |")).toEqual(["i.serie = l.serie AND i.number = l.number"]);
  });

  it("tras un AND solo queda lo que falta de la clave", async () => {
    const found = await joins("SELECT * FROM invoices i JOIN notes n ON n.inv_serie = i.serie AND |");
    expect(found).toContain("i.number = n.inv_number");
    expect(found).not.toContain("i.serie = n.inv_serie");
  });

  it("dos claves a la misma tabla: una opcion por cada una, y despues la que queda", async () => {
    const first = await joins("SELECT * FROM orders o JOIN us|");
    expect(first).toEqual(expect.arrayContaining(["users u ON u.id = o.user_id", "users u ON u.id = o.created_by"]));
    const second = await joins("SELECT o.created_by FROM orders o JOIN users u ON u.id = o.user_id JOIN us|");
    expect(second).toContain("users u1 ON u1.id = o.created_by");
    expect(second).not.toContain("users u1 ON u1.id = o.user_id");
  });

  it("una tabla consigo misma siempre lleva alias", async () => {
    expect(await joins("SELECT * FROM employees JOIN em|")).toContain("employees e ON e.id = employees.manager_id");
  });

  it("dos tablas con el mismo nombre en dos schemas no mezclan sus claves", async () => {
    expect(await joins("SELECT * FROM audit.events e JOIN us|")).toEqual(["audit.users u ON u.uid = e.uid", "audit.users u USING (uid)"]);
    expect((await joins("SELECT * FROM users u JOIN e|")).some((label) => label.includes("events"))).toBe(false);
  });

  it("solo une con las tablas escritas antes del cursor", async () => {
    const found = await joins("SELECT * FROM users u jo| JOIN invoices i ON true");
    expect(found.some((label) => label.includes("i."))).toBe(false);
    expect(found).toContain("JOIN orders o ON u.id = o.user_id");
  });

  it("un JOIN sin tabla antes no propone nada ni falla", async () => {
    expect(await joins("SELECT a.b.c JOIN o|")).toEqual([]);
  });
});

describe("USING", () => {
  it("se ofrece debajo del ON cuando las columnas se llaman igual", async () => {
    for (const engine of Object.values(ENGINES)) {
      expect(await joins("SELECT * FROM countries c JOIN ci|", true, engine)).toEqual(
        expect.arrayContaining(["cities c1 ON c.country_id = c1.country_id", "cities c1 USING (country_id)"]),
      );
    }
    expect(await joins("SELECT * FROM invoices i JOIN li|")).toContain("lines l USING (serie, number)");
    expect((await joins("SELECT * FROM users u JOIN o|")).some((label) => label.includes("USING"))).toBe(false);
  });

  it("no se ofrece si el motor no lo entiende", async () => {
    const without = { ...ENGINES.postgres, joinUsing: false };
    expect((await joins("SELECT * FROM countries c JOIN ci|", true, without)).some((label) => label.includes("USING"))).toBe(false);
    expect(await labels("SELECT * FROM countries c JOIN cities x us|", true, without)).not.toContain("USING");
  });

  it("no se ofrece si la columna ya es ambigua del lado izquierdo; unida con USING, si", async () => {
    const on = "SELECT * FROM countries c JOIN cities x ON x.country_id = c.country_id JOIN ai|";
    expect((await joins(on)).some((label) => label.includes("USING"))).toBe(false);
    expect(await joins("SELECT * FROM countries c JOIN cities x USING (country_id) JOIN ai|")).toContain("airports a USING (country_id)");
  });

  it("dentro del parentesis: solo las columnas en comun que faltan, aun sin escribir nada", async () => {
    expect(await labels("SELECT * FROM invoices i JOIN lines l USING (|)", false)).toEqual(["serie", "number"]);
    expect(await labels("SELECT * FROM invoices i JOIN lines l USING (serie, |)")).toEqual(["number"]);
    expect(await labels("SELECT * FROM users u JOIN invoices i USING (|)")).toEqual([]);
  });

  it("la columna unida no es ambigua; las demas repetidas si", async () => {
    const using = await labels("SELECT co| FROM countries c JOIN cities x USING (country_id)");
    expect(using).toContain("country_id");
    expect(using).not.toContain("c.country_id");
    const on = await labels("SELECT co| FROM countries c JOIN cities x ON x.country_id = c.country_id");
    expect(on).toEqual(expect.arrayContaining(["c.country_id", "x.country_id"]));
  });
});

describe("despues de la tabla del JOIN", () => {
  it("el alias, el ON y el USING ya resueltos, antes que la palabra sola", async () => {
    expect(await joins("SELECT * FROM users u JOIN orders o|")).toEqual(
      expect.arrayContaining(["ON u.id = orders.user_id", "o ON u.id = o.user_id"]),
    );
    expect(await joins("SELECT * FROM users u JOIN orders ord o|")).not.toContain("o ON u.id = o.user_id");
    const found = await labels("SELECT * FROM countries c JOIN cities x us|");
    expect(found.slice(0, 2)).toEqual(["USING (country_id)", "USING"]);
    const on = await labels("SELECT * FROM users u JOIN orders ord o|");
    expect(on[0]).toBe("ON u.id = ord.user_id");
    expect(on.indexOf("ON")).toBeLessThan(on.indexOf("ORDER"));
  });

  it("escribir otra cosa no lo trae", async () => {
    expect(await joins("SELECT * FROM users u JOIN orders o wh|")).toEqual([]);
    expect(await joins("SELECT * FROM users u o|")).toEqual([]);
  });
});

describe("sin clave foranea", () => {
  it("category_id y la clave de categories, antes que un nombre en comun", async () => {
    const found = await joins("SELECT * FROM categories c JOIN posts p ON |");
    expect(found[0]).toBe("c.id = p.category_id");
    expect(found).toContain("c.id = p.id");
  });
});

describe("recien escrito JOIN u ON, sin letras", () => {
  it("aparece solo lo que dice una clave foranea", async () => {
    expect(await labels("SELECT * FROM users u JOIN orders o ON |", false)).toEqual(["u.id = o.user_id", "u.id = o.created_by"]);
    expect(await labels("SELECT * FROM users u JOIN |", false)).toEqual(["orders o ON u.id = o.user_id", "orders o ON u.id = o.created_by"]);
    expect(await labels("SELECT * FROM categories c JOIN posts p ON |", false)).toEqual([]);
    expect(await labels("SELECT * FROM |", false)).toEqual([]);
    expect(await labels("SELECT * FROM users u JOIN orders o |", false)).toEqual([]);
    expect(await labels("SELECT * FROM users u JOIN orders o ON u.id = o.user_id AND |", false)).toEqual([]);
  });
});

describe("subconsultas, CTE y UNION", () => {
  it("el JOIN solo mira las tablas de su SELECT", async () => {
    const cte = await joins("WITH x AS (SELECT * FROM invoices i) SELECT * FROM users u JOIN |");
    expect(cte.every((label) => label.startsWith("orders"))).toBe(true);
    const union = await joins("SELECT * FROM invoices i UNION SELECT * FROM users u JOIN |");
    expect(union.every((label) => label.startsWith("orders"))).toBe(true);
    expect(await joins("SELECT * FROM users u WHERE EXISTS (SELECT 1 FROM invoices i JOIN |)")).toContain("lines l USING (serie, number)");
  });

  it("las columnas son las del SELECT del cursor y, en una subconsulta, tambien las de afuera", async () => {
    const cte = await labels("WITH x AS (SELECT * FROM invoices) SELECT na| FROM users");
    expect(cte).toContain("name");
    expect(cte).not.toContain("serie");
    const inner = await labels("SELECT * FROM users u WHERE EXISTS (SELECT 1 FROM invoices i WHERE n|)");
    expect(inner).toEqual(expect.arrayContaining(["number", "name"]));
  });

  it("no mueve las posiciones", () => {
    const text = "WITH x AS (SELECT 1\nFROM a) SELECT * FROM b";
    const scope = visibleScope(text, text.length, ENGINES.mysql.lexical, true);
    expect(scope).toHaveLength(text.length);
    expect(scope.indexOf("FROM b")).toBe(text.indexOf("FROM b"));
    expect(scope).not.toContain("FROM a");
  });
});
