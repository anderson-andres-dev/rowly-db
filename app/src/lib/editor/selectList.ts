// Lo que se lee de una sentencia a medio escribir ademas de sus tablas: las
// partes del SELECT, las tablas de un WITH, la lista de columnas de un INSERT
// y el valor que se compara. Funciones puras sobre el texto.

import { sqlTokens, type Token } from "$lib/editor/context";
import type { SqlLexical } from "$lib/sqlStatements";

const isName = (token: Token | undefined): token is Token => token?.kind === "word" || token?.kind === "quoted";
const nameOf = (token: Token) => (token.kind === "word" ? token.raw : token.text);

export interface SelectItem {
  // La expresion, sin su AS.
  text: string;
  // El nombre de su AS.
  alias?: string;
  // Como se llama la columna que devuelve: el AS o la columna sola.
  name?: string;
  // Calcula sobre varias filas: no se agrupa por ella.
  aggregate: boolean;
  // Es `*` o `t.*`.
  star: boolean;
}

const AGGREGATES = new Set(
  ("any_value array_agg avg bit_and bit_or bit_xor bool_and bool_or count every group_concat json_agg json_arrayagg json_object_agg json_objectagg " +
    "jsonb_agg jsonb_object_agg max min mode percentile_cont percentile_disc std stddev stddev_pop stddev_samp string_agg sum var_pop var_samp variance").split(" "),
);

// `from` y `to`: la parte entera, con los numeros y operadores, que no son tokens.
function toItem(text: string, from: number, to: number, tokens: Token[]): SelectItem | undefined {
  if (tokens.length === 0) return undefined;
  const last = tokens[tokens.length - 1];
  const named = tokens.length > 2 && tokens[tokens.length - 2].text === "as" && isName(last);
  const body = named ? tokens.slice(0, -2) : tokens;
  const end = body[body.length - 1].to;
  const expression = text.slice(from, named ? tokens[tokens.length - 2].from : to).trim();
  const plain = body.every((token, index) => (index % 2 === 0 ? isName(token) : token.kind === "dot")) && text.slice(body[0].from, end).trim() === expression;
  const alias = named ? nameOf(last) : undefined;
  return {
    text: expression,
    alias,
    name: alias ?? (plain ? nameOf(body[body.length - 1]) : undefined),
    // Con OVER es una ventana: tampoco se agrupa por ella.
    aggregate: body.some((token, index) => token.kind === "word" && (token.text === "over" || (AGGREGATES.has(token.text) && body[index + 1]?.kind === "lparen"))),
    star: body[body.length - 1].kind === "star" && (body.length === 1 || body[body.length - 2].kind === "dot"),
  };
}

// Las partes del SELECT de `text`, que tiene uno solo (visibleScope).
export function selectItems(text: string, lexical: SqlLexical): SelectItem[] {
  const tokens = sqlTokens(text, lexical);
  const start = tokens.findIndex((token) => token.kind === "word" && token.text === "select");
  if (start < 0) return [];
  const items: SelectItem[] = [];
  let depth = 0;
  let own: Token[] = [];
  let from = tokens[start].to;
  const close = (to: number) => {
    const item = toItem(text, from, to, own);
    if (item) items.push(item);
    own = [];
    from = to + 1;
  };
  for (const token of tokens.slice(start + 1)) {
    if (token.kind === "lparen") depth += 1;
    if (token.kind === "rparen") depth -= 1;
    if (depth < 0) break;
    if (depth === 0 && token.kind === "word" && token.text === "from") {
      close(token.from);
      return items;
    }
    if (depth === 0 && token.kind === "comma") close(token.from);
    else if (own.length === 0 && items.length === 0 && token.kind === "word" && (token.text === "distinct" || token.text === "all")) from = token.to;
    else own.push(token);
  }
  close(tokens[tokens.length - 1].to);
  return items;
}

export interface CteDefinition {
  name: string;
  // Las columnas escritas tras el nombre: `WITH r (a, b) AS`.
  columns?: string[];
  // Su consulta, sin los parentesis.
  from: number;
  to: number;
  recursive: boolean;
}

// Las tablas que define el WITH de la sentencia.
export function cteDefinitions(text: string, lexical: SqlLexical): CteDefinition[] {
  if (!/\bwith\b/i.test(text)) return [];
  const tokens = sqlTokens(text, lexical);
  const definitions: CteDefinition[] = [];
  let at = tokens.findIndex((token) => token.kind === "word" && token.text === "with") + 1;
  const recursive = tokens[at]?.text === "recursive";
  if (recursive) at += 1;
  while (at > 0 && isName(tokens[at])) {
    const name = nameOf(tokens[at]);
    at += 1;
    let columns: string[] | undefined;
    if (tokens[at]?.kind === "lparen") {
      columns = [];
      for (at += 1; tokens[at] && tokens[at].kind !== "rparen"; at += 1) if (isName(tokens[at])) columns.push(nameOf(tokens[at]));
      at += 1;
    }
    if (tokens[at]?.text !== "as") break;
    for (at += 1; ["not", "materialized"].includes(tokens[at]?.text ?? ""); at += 1);
    if (tokens[at]?.kind !== "lparen") break;
    const from = tokens[at].to;
    let depth = 1;
    for (at += 1; tokens[at] && depth > 0; at += 1) depth += tokens[at].kind === "lparen" ? 1 : tokens[at].kind === "rparen" ? -1 : 0;
    definitions.push({ name, columns, from, to: depth === 0 ? tokens[at - 1].from : text.length, recursive });
    if (depth > 0 || tokens[at]?.kind !== "comma") break;
    at += 1;
  }
  return definitions;
}

export interface InsertColumns {
  schema?: string;
  schemaQuoted?: boolean;
  table: string;
  quoted: boolean;
  // Las que ya se escribieron antes del cursor.
  written: string[];
}

// Si el cursor esta en la lista de columnas de `INSERT INTO t (|`.
export function insertColumns(before: string, lexical: SqlLexical): InsertColumns | undefined {
  if (!/^\s*(?:insert|replace)\b/i.test(before)) return undefined;
  const tokens = sqlTokens(before, lexical);
  let at = tokens.length - 1;
  const written: string[] = [];
  while (isName(tokens[at]) || tokens[at]?.kind === "comma") {
    if (isName(tokens[at])) written.push(nameOf(tokens[at]));
    at -= 1;
  }
  const table = tokens[at - 1];
  if (tokens[at]?.kind !== "lparen" || !isName(table)) return undefined;
  const schema = tokens[at - 2]?.kind === "dot" ? tokens[at - 3] : undefined;
  if (tokens[schema ? at - 4 : at - 2]?.text !== "into") return undefined;
  return { table: nameOf(table), quoted: table.kind === "quoted", written, ...(isName(schema) ? { schema: nameOf(schema), schemaQuoted: schema.kind === "quoted" } : {}) };
}

// `v.estado = 'pa|`: la columna que se compara y lo escrito del valor.
// Separado del resto porque sqlTokens no guarda textos ni operadores.
const COMPARED = /(?:([\w$]+)\s*\.\s*)?([\w$]+)\s*(?:=|<>|!=|\bin\s*\((?:\s*'[^']*'\s*,)*)\s*(')?([^'\n]*)$/i;

export function comparedColumn(before: string): { qualifier?: string; column: string; quoted: boolean; typed: string } | undefined {
  const [, qualifier, column, quote, typed] = COMPARED.exec(before.slice(-400)) ?? [];
  return column && (quote || !typed) ? { qualifier, column, quoted: !!quote, typed } : undefined;
}

// Cuantas letras hay que cambiar, con dos en otro orden como un solo error.
// Por encima de `limit` no se sigue contando.
function distance(a: string, b: string, limit: number): number {
  let older: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], older[j - 2] + 1);
    }
    if (Math.min(...row) > limit) return limit + 1;
    older = previous;
    previous = row;
  }
  return previous[b.length];
}

// El unico nombre de `names` (en minusculas) que pudo querer escribirse. Con
// dos igual de parecidos, ninguno.
export function nearestName(written: string, names: Iterable<string>): string | undefined {
  const name = written.toLowerCase();
  const limit = name.length >= 8 ? 2 : 1;
  if (name.length < 3) return undefined;
  let best: string | undefined;
  let least = limit + 1;
  for (const candidate of names) {
    if (Math.abs(candidate.length - name.length) > limit) continue;
    const found = distance(name, candidate, limit);
    if (found === 0) return undefined;
    if (found < least) [best, least] = [candidate, found];
    else if (found === least) best = undefined;
  }
  return least <= limit ? best : undefined;
}
