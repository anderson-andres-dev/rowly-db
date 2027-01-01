import { KEYWORDS, sqlRoles, type RoleToken } from "$lib/editor/sqlRoles";
import { escapeHtml } from "$lib/results/jsonHighlight";
import { SYNTAX_CLASSES, type SyntaxRole } from "$lib/theming/syntaxStyles";

// Resaltado de SQL liviano para vistas de solo lectura (p.ej. la vista
// previa de cambios): una pasada de regex a HTML escapado. Montar un
// CodeMirror entero para mostrar unas lineas fijas costaba mas que todo el
// resto del modal; esto es instantaneo. Que es cada palabra lo decide
// sqlRoles.ts, igual que en el editor; los colores, styles/syntax.css.

const TYPES = new Set(
  (
    "int integer bigint smallint tinyint mediumint decimal numeric float double real char varchar text tinytext mediumtext longtext " +
      "blob longblob binary varbinary date datetime time timestamp timestamptz year boolean bool json jsonb uuid serial bigserial bytea enum bit"
  ).split(" "),
);

// 1: comentario, 2: string, 3: identificador citado, 4: variable o parametro
// posicional, 5: numero, 6: palabra, 7: cualquier otro signo.
const TOKEN =
  /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^'\\]|\\.|'')*')|(`[^`]*`|"[^"]*")|(@{1,2}[A-Za-z_][\w$]*|\$\d+|\?)|\b(\d+(?:\.\d+)?)\b|([A-Za-z_][A-Za-z0-9_]*)|(::|[^\s\w])/g;

function tokenize(sql: string): RoleToken[] {
  const tokens: RoleToken[] = [];
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(sql); match !== null; match = TOKEN.exec(sql)) {
    const [whole, comment, string, quoted, variable, number, word] = match;
    const span = { text: whole, from: match.index, to: match.index + whole.length };
    if (comment !== undefined) tokens.push({ kind: "comment", ...span });
    else if (string !== undefined) tokens.push({ kind: "string", ...span });
    else if (quoted !== undefined) tokens.push({ kind: "quoted", ...span });
    else if (variable !== undefined) tokens.push({ kind: "variable", ...span });
    else if (number !== undefined) tokens.push({ kind: "number", ...span });
    else if (word !== undefined) {
      const text = word.toLowerCase();
      tokens.push({ kind: "word", ...span, text, known: TYPES.has(text) ? "type" : KEYWORDS.has(text) ? "keyword" : undefined });
    } else tokens.push({ kind: "symbol", ...span });
  }
  return tokens;
}

// Cada linea por separado, sin spans abiertos entre una y otra, pero leidas
// juntas: una tabla sola en su linea sigue siendo la del FROM de arriba.
export function highlightSqlLines(sql: string): string[] {
  const tokens = tokenize(sql);
  const roles = sqlRoles(tokens);
  const lines = [""];
  const add = (text: string, role: SyntaxRole | null) => {
    text.split("\n").forEach((part, index) => {
      if (index > 0) lines.push("");
      if (part) lines[lines.length - 1] += role ? `<span class="${SYNTAX_CLASSES[role]}">${escapeHtml(part)}</span>` : escapeHtml(part);
    });
  };
  let last = 0;
  for (let index = 0; index < tokens.length; index++) {
    const { from } = tokens[index];
    const role = roles[index];
    let { to } = tokens[index];
    // Los seguidos del mismo rol, en un solo span.
    while (index + 1 < tokens.length && roles[index + 1] === role && tokens[index + 1].from === to) to = tokens[++index].to;
    add(sql.slice(last, from), null);
    add(sql.slice(from, to), role);
    last = to;
  }
  add(sql.slice(last), null);
  return lines;
}

export function highlightSql(sql: string): string {
  return highlightSqlLines(sql).join("\n");
}
