import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { MySQL, PostgreSQL, schemaCompletionSource } from "@codemirror/lang-sql";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { completeFromCatalog, type CatalogSchema } from "./schemaSource";

const table = (name: string, columns: string[]) => ({
  self: { label: name, type: "table", apply: `\`${name}\`` },
  children: columns.map((label) => ({ label, type: "column" })),
});
const SCHEMA: CatalogSchema = {
  core: {
    users: table("users", ["id", "name", "orders"]),
    orders: table("orders", ["id", "user_id"]),
    "con espacio": table("con espacio", ["valor uno"]),
    constructor: table("constructor", ["id"]),
    rara: table("rara", ["\u0001x", "\u000199"]),
  },
  other: { users: table("users", ["codigo"]), "con.punto": table("con.punto", ["x"]) },
  vacio: {},
};

// "|" es el cursor.
const POSITIONS = [
  "SELECT | FROM users",
  "SELECT u|",
  "SELECT u.| FROM users u",
  "SELECT u.na| FROM core.users AS u JOIN orders o ON o.",
  "SELECT o.| FROM users u JOIN orders o ON 1",
  "SELECT users.| FROM users",
  "SELECT * FROM core.|",
  "SELECT * FROM other.u|",
  "SELECT other.users.| FROM other.users",
  "SELECT * FROM nada.|",
  "SELECT * FROM vacio.|",
  "SELECT * FROM `us|`",
  "SELECT * FROM `con espacio` c WHERE c.|",
  "SELECT `con espacio`.| FROM `con espacio`",
  'SELECT "u|" FROM users',
  "SELECT constructor.| FROM constructor",
  "SELECT '\"' AS c, \"con espacio\".| FROM \"con espacio\"",
  "SELECT rara.| FROM rara",
  "SELECT other.con.| FROM users",
  "SELECT 1; SELECT x.| FROM orders x; SELECT x FROM users x",
  "|",
];

const shape = (result: CompletionResult | null) =>
  result && {
    from: result.from,
    to: result.to,
    options: result.options.map(({ label, type, apply }) => `${label}|${type}|${typeof apply === "string" ? apply : ""}`).sort(),
  };

describe("completeFromCatalog", () => {
  it.each(POSITIONS)("da lo mismo que lang-sql con el catalogo entero: %s", (text) => {
    const pos = text.indexOf("|");
    const doc = text.replace("|", "");
    for (const dialect of [MySQL, PostgreSQL]) {
      const state = EditorState.create({ doc, extensions: [dialect.language] });
      for (const defaultSchema of ["core", undefined]) {
        for (const defaultTable of [undefined, "users", "orders"]) {
          const at = () => new CompletionContext(state, pos, true);
          const expected = shape(schemaCompletionSource({ dialect, schema: SCHEMA, defaultSchema, defaultTable })(at()) as CompletionResult | null);
          const actual = shape(completeFromCatalog(at(), { dialect, schema: SCHEMA, defaultSchema, defaultTable }));
          if (defaultSchema || !defaultTable) {
            expect(actual).toEqual(expected);
            continue;
          }
          // Sin schema por defecto, lang-sql inventa uno con el nombre de la
          // tabla y lo ofrece, o encuentra ahi una lista vacia.
          const invented = new RegExp(`^["\`]?${defaultTable}["\`]?\\|type\\|`);
          expect(actual?.options ?? []).toEqual(expected?.options.filter((option) => !invented.test(option)) ?? []);
        }
      }
    }
  });

  it("con miles de tablas no compara cada nombre con todos los demas", () => {
    const many: CatalogSchema = { core: Object.fromEntries(Array.from({ length: 20_000 }, (_, index) => [`tabla_${index}`, table(`tabla_${index}`, ["id"])])) };
    const state = EditorState.create({ doc: "SELECT * FROM tab", extensions: [MySQL.language] });
    const start = performance.now();
    const result = completeFromCatalog(new CompletionContext(state, 17, true), { dialect: MySQL, schema: many, defaultSchema: "core" });
    expect(result!.options.length).toBe(20_001);
    // Comparandolos tarda mas de dos segundos; asi, unos milisegundos.
    expect(performance.now() - start).toBeLessThan(500);
  });
});
