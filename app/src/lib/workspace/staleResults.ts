// Que resultados quedan viejos cuando otro (el agente) escribe en la base por
// fuera de la grilla.
import { sqlTokens } from "$lib/editor/context";
import type { SqlLexical } from "$lib/sqlStatements";

// Delante de un parentesis, lo que no hace nada mas que leer. Un SELECT con
// otra funcion no se repite solo: podria tener efectos (nextval).
const PURE = new Set(
  "in and or not where on using as exists values from select having by over when then else case any all some join with distinct union sum count avg min max coalesce ifnull nullif round abs lower upper trim concat substring length char_length date year month day extract cast date_format to_char date_trunc".split(" "),
);

const names = (sql: string, lexical: SqlLexical) => new Set(sqlTokens(sql, lexical).map((token) => token.text.toLowerCase()));

// Las tablas del catalogo que nombra lo que se escribio.
export function writtenTables(sql: string, tables: readonly string[], lexical: SqlLexical): Set<string> {
  const said = names(sql, lexical);
  return new Set(tables.map((table) => table.toLowerCase()).filter((table) => said.has(table)));
}

// Si `sql` lee alguna de esas tablas y se puede repetir sin preguntar.
export function readsAny(sql: string, written: ReadonlySet<string>, lexical: SqlLexical): boolean {
  const tokens = sqlTokens(sql, lexical);
  if (tokens.find((token) => token.kind === "word")?.text !== "select") return false;
  if (tokens.some((token, index) => token.kind === "lparen" && tokens[index - 1]?.kind === "word" && !PURE.has(tokens[index - 1].text))) return false;
  return tokens.some((token) => written.has(token.text.toLowerCase()));
}
