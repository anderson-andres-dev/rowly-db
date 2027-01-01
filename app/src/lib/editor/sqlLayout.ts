import { knownWord, sqlRoles, type RoleToken } from "$lib/editor/sqlRoles";
import { commentAt } from "$lib/sqlComments";
import type { SqlLexical } from "$lib/sqlStatements";
import { concat, fill, flatWidth, group, hard, indent, isForced, join, line, print, softline, type Doc } from "$lib/editor/layoutPrinter";

// El formato en bloque de una sentencia, sobre lo que devuelve sql-formatter
// (editor/formatter.ts): el pone las mayusculas y los espacios; aqui se decide
// donde va cada salto de linea. Solo cambia el espacio entre piezas.
//
// - Cada clausula en una linea si cabe. Si no, la palabra sola y lo suyo
//   debajo, con sangria.
// - SELECT con mas de tres columnas o con alias, y WHERE con mas de una
//   condicion: una por linea.
// - Los JOIN bajo el FROM; su ON al lado si cabe, o debajo con sus AND.
// - Un parentesis o una funcion se abre solo si no cabe. Las subconsultas,
//   siempre.
// - Con `align`, los AS de un SELECT y las columnas de un CREATE TABLE.

export interface SqlLayoutOptions {
  width: number;
  align: boolean;
  // La sangria: su texto y cuanto ocupa.
  unit: string;
  unitWidth: number;
}

interface Piece {
  kind: "word" | "atom" | "open" | "close" | "comma" | "semi" | "operator" | "comment";
  text: string;
  // La palabra en minusculas; vacia si es parte de un nombre (t.from, :limit).
  word: string;
  from: number;
  // Lo que habia antes: algun espacio, o un salto de linea.
  space: boolean;
  newline: boolean;
}

const WORD = /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y;
const NUMBER = /\d[\w.]*/y;
const OPERATOR = /[<>=!|&~^%+\-*/:@#?]+/y;

function literalEnd(text: string, at: number, lexical: SqlLexical): number {
  const quote = text[at];
  if (quote === "$") {
    const tag = lexical.dollarQuotes ? /^\$(?:[A-Za-z_]\w*)?\$/.exec(text.slice(at, at + 80))?.[0] : undefined;
    if (!tag) return -1;
    const close = text.indexOf(tag, at + tag.length);
    return close === -1 ? text.length : close + tag.length;
  }
  if (quote !== "'" && quote !== '"' && quote !== "`") return -1;
  const escapes = quote !== "`" && (lexical.backslashEscapes || (quote === "'" && lexical.escapeStringPrefix && /(?:^|[^\w$])[eE]$/.test(text.slice(Math.max(0, at - 2), at))));
  let index = at + 1;
  while (index < text.length) {
    if (escapes && text[index] === "\\") index += 2;
    else if (text[index] !== quote) index += 1;
    else if (text[index + 1] === quote) index += 2;
    else return index + 1;
  }
  return text.length;
}

function readPieces(text: string, lexical: SqlLexical): Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  let space = false;
  let newline = false;
  const match = (pattern: RegExp) => {
    pattern.lastIndex = at;
    return pattern.exec(text)?.[0];
  };
  while (at < text.length) {
    const char = text[at];
    if (/\s/.test(char)) {
      space = true;
      if (char === "\n") newline = true;
      at += 1;
      continue;
    }
    let kind: Piece["kind"];
    let end = at + 1;
    let word = "";
    const comment = commentAt(text, at, lexical);
    const literal = comment ? -1 : literalEnd(text, at, lexical);
    if (comment) {
      kind = "comment";
      end = comment.end;
    } else if (literal !== -1) {
      kind = "atom";
      end = literal;
    } else if (char === "(" || char === "[") kind = "open";
    else if (char === ")" || char === "]") kind = "close";
    else if (char === ",") kind = "comma";
    else if (char === ";") kind = "semi";
    else {
      const name = match(WORD);
      const other = name ?? match(NUMBER);
      if (other !== undefined) {
        kind = name ? "word" : "atom";
        end = at + other.length;
        // Parte de un nombre o de un parametro, no una palabra del SQL.
        if (name && !/[.:@$]/.test(text[at - 1] ?? "") && text[end] !== ".") word = name.toLowerCase();
      } else {
        // Un comentario pegado a un operador no es parte de el.
        let run = match(OPERATOR) ?? char;
        for (let index = 1; index < run.length; index++) if (commentAt(text, at + index, lexical)) run = run.slice(0, index);
        kind = "operator";
        end = at + run.length;
      }
    }
    pieces.push({ kind, text: text.slice(at, end), word, from: at, space, newline });
    at = end;
    space = false;
    newline = false;
  }
  return pieces;
}

const words = (text: string) => new Set(text.split(" "));

// sql-formatter deja estas como vinieron.
const UPPER = words("is not null like rlike regexp xor div escape default auto_increment current_timestamp current_date current_time localtime localtimestamp");

const TABLE_OPTIONS = words("engine charset collate comment");
const INTERVAL_UNITS = words("microsecond second minute hour day week month quarter year");

export function uppercaseOperators(text: string, lexical: SqlLexical): string {
  const pieces = readPieces(text, lexical);
  const definition = ["create", "alter"].includes(pieces.find((piece) => piece.kind !== "comment")?.word ?? "");
  let out = "";
  let last = 0;
  let depth = 0;
  pieces.forEach((piece, index) => {
    if (piece.kind === "open") depth += 1;
    else if (piece.kind === "close") depth -= 1;
    const known =
      UPPER.has(piece.word) ||
      (definition && depth === 0 && TABLE_OPTIONS.has(piece.word) && pieces[index + 1]?.text === "=") ||
      (INTERVAL_UNITS.has(piece.word) && pieces[index - 2]?.word === "interval") ||
      // INTERVAL 30 DAY, no una columna que se llame asi.
      (piece.word === "interval" && INTERVAL_UNITS.has(pieces[index + 2]?.word ?? ""));
    if (!known || pieces[index + 1]?.text === "(") return;
    out += text.slice(last, piece.from) + piece.text.toUpperCase();
    last = piece.from + piece.text.length;
  });
  return out + text.slice(last);
}

// --- Cortar en partes --------------------------------------------------------

// El indice del cierre del parentesis que abre en `at`.
function closing(pieces: Piece[], at: number): number {
  let depth = 0;
  for (let index = at; index < pieces.length; index++) {
    if (pieces[index].kind === "open") depth += 1;
    else if (pieces[index].kind === "close" && --depth === 0) return index;
  }
  return pieces.length;
}

// El indice del END del CASE que abre en `at`.
function caseEnd(pieces: Piece[], at: number): number {
  let depth = 0;
  for (let index = at; index < pieces.length; index++) {
    if (pieces[index].word === "case") depth += 1;
    else if (pieces[index].word === "end" && --depth === 0) return index;
  }
  return pieces.length;
}

// Recorre lo de afuera: sin entrar a parentesis ni a un CASE.
function outer(pieces: Piece[], visit: (piece: Piece, index: number) => void) {
  for (let index = 0; index < pieces.length; index++) {
    visit(pieces[index], index);
    if (pieces[index].kind === "open") index = closing(pieces, index);
    else if (pieces[index].word === "case") index = caseEnd(pieces, index);
  }
}

function splitAt(pieces: Piece[], cuts: number[]): Piece[][] {
  const bounds = [0, ...cuts, pieces.length];
  return bounds.slice(0, -1).map((from, index) => pieces.slice(from, bounds[index + 1]));
}

interface ListItem {
  pieces: Piece[];
  // Comentarios que siguen a la coma en su misma linea.
  after: Piece[];
}

function splitCommas(pieces: Piece[]): ListItem[] {
  const cuts: number[] = [];
  outer(pieces, (piece, index) => piece.kind === "comma" && cuts.push(index));
  const items: ListItem[] = [];
  splitAt(pieces, cuts).forEach((part, index) => {
    let rest = index > 0 ? part.slice(1) : part;
    if (index > 0) {
      let count = 0;
      while (rest[count]?.kind === "comment" && !rest[count].newline) count += 1;
      items[index - 1].after = rest.slice(0, count);
      rest = rest.slice(count);
    }
    items.push({ pieces: rest, after: [] });
  });
  return items;
}

function splitConditions(pieces: Piece[]): Piece[][] {
  const cuts: number[] = [];
  let between = false;
  outer(pieces, (piece, index) => {
    if (piece.word === "between") between = true;
    else if (piece.word === "and" && between) between = false;
    else if ((piece.word === "and" || piece.word === "or") && index > 0) cuts.push(index);
  });
  return splitAt(pieces, cuts);
}

function flatText(pieces: Piece[]): string {
  return pieces.map((piece, index) => (index > 0 && spaced(pieces[index - 1], piece) ? " " : "") + piece.text).join("");
}

function spaced(previous: Piece, piece: Piece): boolean {
  return piece.space && previous.kind !== "open" && !["close", "comma", "semi"].includes(piece.kind);
}

// --- Expresiones -------------------------------------------------------------

const QUERY_START = words("select with insert update delete values table");
const WINDOW_PARTS = words("partition order rows range groups");
const ARITHMETIC = words("+ - * / % ||");
const COMPARISON = words("= <> != < > <= >= <=>");
// Un buen sitio para cortar si la linea no cabe.
const BREAK_BEFORE = words("order separator filter references default comment check using");
const SHORT_PAREN = 12;

function needsCutBefore(pieces: Piece[], index: number): boolean {
  const piece = pieces[index];
  const previous = pieces[index - 1];
  if (previous.kind === "comma") return true;
  if (piece.word) return BREAK_BEFORE.has(piece.word) || piece.word === "and" || piece.word === "or";
  if (piece.kind !== "operator" || previous.kind === "operator" || !pieces[index + 1]?.space) return false;
  if (ARITHMETIC.has(piece.text)) return true;
  // Con una funcion a la derecha conviene abrir la funcion.
  return COMPARISON.has(piece.text) && !pieces.slice(index).some((item) => item.kind === "open" || item.word === "case");
}

function commentDoc(piece: Piece, next: Piece | undefined): Doc {
  const ends = !piece.text.startsWith("/*") || !next || next.newline;
  return ends ? { type: "comment", text: piece.text } : piece.text;
}

class Layout {
  constructor(private align: boolean) {}

  expression(pieces: Piece[]): Doc {
    const parts: Doc[] = [];
    for (let index = 0; index < pieces.length; index++) {
      const piece = pieces[index];
      if (index > 0) {
        if (piece.kind === "comment" && piece.newline) parts.push(hard);
        else if (spaced(pieces[index - 1], piece)) parts.push(piece.kind !== "comment" && needsCutBefore(pieces, index) ? indent(fill) : " ");
      }
      if (piece.kind === "comment") parts.push(commentDoc(piece, pieces[index + 1]));
      else if (piece.kind === "open") {
        const end = closing(pieces, index);
        parts.push(this.parentheses(pieces.slice(index + 1, end), piece.text, pieces[end]?.text ?? ""));
        index = end;
      } else if (piece.word === "case") {
        const end = caseEnd(pieces, index);
        parts.push(this.caseBlock(pieces.slice(index + 1, end), piece.text, pieces[end]?.text ?? ""));
        index = end;
      } else parts.push(piece.text);
    }
    return concat(...parts);
  }

  list(items: ListItem[], docs: Doc[], separator: Doc): Doc {
    const last = items.length - 1;
    return concat(
      ...items.flatMap((item, index) => [
        docs[index],
        ...(index < last ? [","] : []),
        ...item.after.flatMap((comment): Doc[] => [" ", { type: "comment", text: comment.text }]),
        ...(index < last ? [separator] : []),
      ]),
    );
  }

  commaList(pieces: Piece[], separator: Doc): Doc {
    const items = splitCommas(pieces);
    return this.list(items, items.map((item) => this.expression(item.pieces)), separator);
  }

  conditions(parts: Piece[][], separator: Doc): Doc {
    return join(
      parts.map((part, index) => (index === 0 ? this.expression(part) : concat(`${part[0].text} `, this.expression(part.slice(1))))),
      separator,
    );
  }

  parentheses(inner: Piece[], open: string, close: string): Doc {
    if (inner.length === 0) return open + close;
    const first = inner.find((piece) => piece.kind !== "comment");
    if (open === "(" && first && QUERY_START.has(first.word)) return concat(open, indent(hard, this.query(inner)), hard, close);
    const plain = flatText(inner);
    if (plain.length <= SHORT_PAREN && !plain.includes("\n") && !inner.some((piece) => piece.kind === "comment")) return open + plain + close;

    let content: Doc;
    const items = splitCommas(inner);
    const parts = splitConditions(inner);
    if (first && WINDOW_PARTS.has(first.word)) {
      const cuts: number[] = [];
      outer(inner, (piece, index) => index > 0 && WINDOW_PARTS.has(piece.word) && cuts.push(index));
      content = join(splitAt(inner, cuts).map((part) => this.expression(part)), line);
    } else if (items.length > 1) {
      // Una lista de valores sueltos llena cada linea en vez de ir en columna.
      const values = items.every((item) => item.after.length === 0 && item.pieces.length <= 2 && item.pieces.every((piece) => piece.kind === "atom" || piece.text === "-"));
      content = this.list(items, items.map((item) => this.expression(item.pieces)), values ? fill : line);
    } else content = parts.length > 1 ? this.conditions(parts, line) : this.expression(inner);
    return group(open, indent(softline, content), softline, close);
  }

  caseBlock(inner: Piece[], open: string, close: string): Doc {
    const cuts: number[] = [];
    outer(inner, (piece, index) => index > 0 && (piece.word === "when" || piece.word === "else") && cuts.push(index));
    const parts = splitAt(inner, cuts);
    const operand = ["when", "else"].includes(parts[0][0]?.word ?? "") ? [] : parts.shift()!;
    const branches = parts.map((part) => {
      let then = part.length;
      outer(part, (piece, index) => {
        if (piece.word === "then" && then === part.length) then = index;
      });
      const head = concat(`${part[0].text} `, this.conditions(splitConditions(part.slice(1, then)), indent(fill)));
      return then === part.length ? head : group(head, indent(line, `${part[then].text} `, this.expression(part.slice(then + 1))));
    });
    return concat(
      open,
      operand.length > 0 ? concat(" ", this.expression(operand)) : "",
      indent(...branches.flatMap((branch) => [hard, branch])),
      hard,
      close,
    );
  }

  // --- Clausulas ---------------------------------------------------------------

  // Las columnas de un SELECT, con sus AS en una columna. Una expresion mucho
  // mas larga que las demas, o de varias lineas, no mueve al resto.
  selectItems(items: ListItem[]): Doc[] {
    const rows = items.map(({ pieces }) => {
      let at = -1;
      outer(pieces, (piece, index) => {
        if (piece.word === "as") at = index;
      });
      const alias = at > 0 && !pieces.slice(at).some((piece) => piece.kind === "comment" || piece.kind === "open") ? flatText(pieces.slice(at)) : null;
      const doc = this.expression(alias === null ? pieces : pieces.slice(0, at));
      return { doc, alias, length: isForced(doc) ? -1 : flatWidth(doc) };
    });
    const lengths = rows.filter((row) => row.alias !== null && row.length >= 0).map((row) => row.length).sort((a, b) => b - a);
    while (lengths.length > 1 && (lengths[0] > LONGEST_ALIGNED || (lengths.length > 2 && lengths[0] - lengths[1] > OUTLIER))) lengths.shift();
    const column = this.align && lengths.length > 1 ? lengths[0] : 0;
    return rows.map(({ doc, alias, length }) => {
      if (alias === null) return doc;
      const size = length >= 0 ? Math.max(0, column - length) : 0;
      return concat(doc, { type: "pad", size, rest: alias.length + 2 }, indent(fill), alias);
    });
  }

  // FROM y UPDATE: las tablas y, debajo, cada JOIN.
  relations(key: string, pieces: Piece[]): Doc {
    const cuts: number[] = [];
    let modifiers = 0;
    outer(pieces, (piece, index) => {
      if (piece.kind === "comma") cuts.push(index);
      else if (JOIN_MODIFIERS.has(piece.word) && pieces[index + 1]?.kind !== "open") modifiers += 1;
      else {
        if ((piece.word === "join" || piece.word === "straight_join") && index > 0) cuts.push(index - modifiers);
        modifiers = 0;
      }
    });
    const parts = splitAt(pieces, cuts.filter((cut) => cut > 0));
    const docs: Doc[] = [];
    parts.forEach((part, index) => {
      const comma = part[0]?.kind === "comma";
      const body = comma ? part.slice(1) : part;
      let on = -1;
      if (!comma && index > 0) outer(body, (piece, at) => {
        if (piece.word === "on" && on === -1) on = at;
      });
      if (comma) docs.push(",");
      if (index > 0) docs.push(hard);
      if (on === -1) docs.push(this.expression(body));
      else {
        const conditions = splitConditions(body.slice(on + 1));
        docs.push(group(
          this.expression(body.slice(0, on)),
          indent(conditions.length > 1 ? hard : line, `${body[on].text} `, this.conditions(conditions, hard)),
        ));
      }
    });
    return parts.length > 1 ? concat(key, indent(hard, ...docs)) : group(key, indent(line, ...docs));
  }

  clause({ name, key, body }: Clause): Doc {
    if (body.length === 0) return key;
    // Un comentario junto a la palabra (o una pista del optimizador).
    if (body[0].kind === "comment" && name !== "") {
      return concat(key, indent(hard, name === "where" || name === "having" ? this.conditions(splitConditions(body), hard) : this.commaList(body, hard)));
    }
    switch (name) {
      case "":
      case "insert":
      case "conflict":
      case "limit":
        return concat(key, key ? " " : "", this.expression(body));
      case "union":
        return concat(key, hard, this.expression(body));
      case "with":
        return concat(`${key} `, this.commaList(body, hard));
      case "from":
      case "update":
      case "delete":
        return this.relations(key, body);
      case "where":
      case "having": {
        const parts = splitConditions(body);
        return group(key, indent(parts.length > 1 ? hard : line, this.conditions(parts, hard)));
      }
      case "select": {
        const items = splitCommas(body);
        const docs = this.selectItems(items);
        const many = items.length > 3 || (items.length > 1 && items.some(({ pieces }) => {
          let aliased = false;
          outer(pieces, (piece) => (aliased ||= piece.word === "as"));
          return aliased;
        }));
        return group(key, indent(many ? hard : line, this.list(items, docs, line)));
      }
      case "values":
      case "set":
        return group(key, indent(splitCommas(body).length > 1 ? hard : line, this.commaList(body, line)));
      default:
        return group(key, indent(line, this.commaList(body, line)));
    }
  }

  query(pieces: Piece[]): Doc {
    return join(
      splitClauses(pieces).map((clause) => concat(...clause.lead.flatMap((comment): Doc[] => [comment.text, hard]), this.clause(clause))),
      hard,
    );
  }

  // --- CREATE TABLE ------------------------------------------------------------

  createTable(pieces: Piece[], open: number, end: number): Doc {
    const items = splitCommas(pieces.slice(open + 1, end));
    const rows = items.map(({ pieces: definition }) => {
      const comment = definition.some((piece) => piece.kind === "comment");
      if (comment || NOT_A_COLUMN.has(definition[0]?.word ?? "")) return null;
      let rest = definition.findIndex((piece, index) => index > 1 && AFTER_TYPE.has(piece.word));
      if (rest === -1) rest = definition.length;
      return { name: definition[0]?.text ?? "", type: flatText(definition.slice(1, rest)), rest: definition.slice(rest) };
    });
    const longest = (pick: (row: { name: string; type: string }) => string) =>
      this.align ? Math.max(0, ...rows.map((row) => (row ? pick(row).length : 0))) : 0;
    const nameWidth = longest((row) => row.name);
    const typeWidth = longest((row) => row.type);
    const pad = (size: number, rest: number): Doc => ({ type: "pad", size: Math.max(0, size), rest });
    const docs = items.map(({ pieces: definition }, index): Doc => {
      const row = rows[index];
      if (!row) return this.expression(definition);
      const head = concat(row.name, row.type ? pad(nameWidth - row.name.length, row.type.length + 2) : "", row.type ? ` ${row.type}` : "");
      if (row.rest.length === 0) return head;
      // NOT NULL, DEFAULT 0, COMMENT '…': cada restriccion entera.
      const cuts: number[] = [];
      row.rest.forEach((piece, at) => {
        const before = row.rest[at - 1]?.word ?? "";
        if (at > 0 && AFTER_TYPE.has(piece.word) && !["not", "default", "on", "set", "primary", "generated", "by", "update", "delete"].includes(before)) cuts.push(at);
      });
      const parts = splitAt(row.rest, cuts).map((part) => this.expression(part));
      return concat(head, pad(typeWidth - row.type.length, flatWidth(parts[0]) + 2), indent(fill, join(parts, fill)));
    });
    const options = pieces.slice(end + 1);
    return concat(
      this.expression(pieces.slice(0, open)),
      " (",
      indent(hard, this.list(items, docs, hard)),
      hard,
      ")",
      options.length > 0 ? concat(" ", this.expression(options)) : "",
    );
  }

  // Lo que no tiene clausulas (GRANT, CALL, SET) solo corta donde no cabe.
  statement(pieces: Piece[]): Doc {
    const start = pieces.findIndex((piece) => piece.kind !== "comment");
    const first = pieces[start];
    if (!first) return this.expression(pieces);
    if (QUERY_START.has(first.word) || first.word === "replace" || first.text === "(") return this.query(pieces);

    const lead = concat(...pieces.slice(0, start).flatMap((comment): Doc[] => [comment.text, hard]));
    const code = pieces.slice(start);
    if (first.word === "alter" && code[1]?.word === "table") {
      let actions = 2;
      while (["if", "exists", "only"].includes(code[actions]?.word)) actions += 1;
      actions += 1;
      while (code[actions] && !code[actions].space) actions += 1;
      return concat(lead, group(this.expression(code.slice(0, actions)), indent(line, this.commaList(code.slice(actions), line))));
    }
    if (first.word !== "create" && first.word !== "explain") return concat(lead, this.expression(code));
    const open = code.findIndex((piece) => piece.kind === "open");
    const query = code.findIndex((piece, index) => (piece.word === "select" || piece.word === "with") && (open === -1 || index < open || code[index - 1]?.word === "as"));
    const table = code.findIndex((piece) => piece.word === "table");
    if (first.word === "create" && table !== -1 && table <= 3 && open !== -1 && (query === -1 || open < query)) {
      const end = closing(code, open);
      // CREATE TABLE … AS SELECT: la consulta va debajo.
      const select = code.findIndex((piece, index) => index > end && (piece.word === "select" || piece.word === "with"));
      const table = this.createTable(select === -1 ? code : code.slice(0, select), open, end);
      return select === -1 ? concat(lead, table) : concat(lead, table, hard, this.query(code.slice(select)));
    }
    const allowed = first.word === "explain" || code.slice(0, query).some((piece) => piece.word === "view" || piece.word === "table");
    return query !== -1 && allowed ? concat(lead, this.expression(code.slice(0, query)), hard, this.query(code.slice(query))) : concat(lead, this.expression(code));
  }
}

const OUTLIER = 20;
const LONGEST_ALIGNED = 45;
const JOIN_MODIFIERS = words("left right inner outer cross full natural");
const NOT_A_COLUMN = words("primary key unique index constraint foreign check fulltext spatial exclude like period");
const AFTER_TYPE = words("not null default primary references unique check collate charset auto_increment comment generated constraint on as virtual stored invisible srid");

interface Clause {
  name: string;
  key: string;
  body: Piece[];
  // Comentarios en su propia linea, antes de la clausula.
  lead: Piece[];
}

const LIST_CLAUSES = words("where having window returning");

// Cuantas piezas ocupa la palabra que abre una clausula en `at`, y cual es.
function clauseAt(pieces: Piece[], at: number, current: string | null): { name: string; size: number } | null {
  const word = (offset: number) => pieces[at + offset]?.word ?? "";
  const start = current === null || current === "with";
  switch (word(0)) {
    case "with":
      return current === null || current === "insert" ? { name: "with", size: word(1) === "recursive" ? 2 : 1 } : null;
    case "select":
      return { name: "select", size: word(1) === "distinct" || word(1) === "all" ? 2 : 1 };
    case "from":
      return word(-1) === "distinct" && ["is", "not"].includes(word(-2)) ? null : { name: "from", size: 1 };
    case "into":
      return current === "select" ? { name: "into", size: 1 } : null;
    case "group":
    case "order":
      return word(1) === "by" ? { name: word(0), size: 2 } : null;
    case "union":
    case "intersect":
    case "except":
      return { name: "union", size: word(1) === "all" || word(1) === "distinct" ? 2 : 1 };
    case "limit":
      return { name: "limit", size: 1 };
    case "offset":
      return current === "limit" ? null : { name: "limit", size: 1 };
    case "fetch":
      return ["first", "next"].includes(word(1)) ? { name: "limit", size: 1 } : null;
    case "for":
      return ["update", "share", "no", "key"].includes(word(1)) ? { name: "limit", size: 1 } : null;
    case "insert":
    case "replace": {
      if (!start || pieces[at + 1]?.kind === "open") return null;
      let size = 1;
      while (size < 4 && word(size) && word(size - 1) !== "into") size += 1;
      return { name: "insert", size: word(size - 1) === "into" ? size : 1 };
    }
    case "update":
      return start ? { name: "update", size: 1 } : null;
    case "delete":
      return start ? { name: "delete", size: word(1) === "from" ? 2 : 1 } : null;
    case "values":
      return current === "duplicate" ? null : { name: "values", size: 1 };
    case "set":
      return ["update", "insert", "conflict"].includes(current ?? "") ? { name: "set", size: 1 } : null;
    case "on":
      if (word(1) === "duplicate") return { name: "duplicate", size: 4 };
      return word(1) === "conflict" ? { name: "conflict", size: 2 } : null;
    default:
      return LIST_CLAUSES.has(word(0)) ? { name: word(0), size: 1 } : null;
  }
}

function splitClauses(pieces: Piece[]): Clause[] {
  const clauses: Clause[] = [];
  let until = 0;
  let current: string | null = null;
  outer(pieces, (piece, index) => {
    if (index < until) return;
    const found = piece.word ? clauseAt(pieces, index, current) : null;
    if (found) {
      const lead: Piece[] = [];
      const previous = clauses[clauses.length - 1];
      while (previous?.body.at(-1)?.kind === "comment" && (previous.body.at(-1)!.newline || onlyComments(previous))) lead.unshift(previous.body.pop()!);
      if (previous && previous.name === "" && previous.body.length === 0) clauses.pop();
      until = index + found.size;
      current = found.name;
      clauses.push({ name: found.name, key: flatText(pieces.slice(index, until)), body: [], lead });
      return;
    }
    if (clauses.length === 0) clauses.push({ name: "", key: "", body: [], lead: [] });
    const end = piece.kind === "open" ? closing(pieces, index) : piece.word === "case" ? caseEnd(pieces, index) : index;
    clauses[clauses.length - 1].body.push(...pieces.slice(index, end + 1));
  });
  return clauses;
}

// Los comentarios que van antes de la primera palabra.
function onlyComments(clause: Clause): boolean {
  return clause.name === "" && clause.body.every((piece) => piece.kind === "comment");
}

// El cuerpo de una rutina no son clausulas sueltas.
function isRoutine(pieces: Piece[]): boolean {
  const code = pieces.filter((piece) => piece.kind !== "comment");
  const head = code.slice(0, 12).map((piece) => piece.word);
  return ["begin", "declare", "delimiter", "end"].includes(head[0]) ||
    (["create", "alter"].includes(head[0]) && head.some((word) => ["procedure", "function", "trigger", "event"].includes(word)) && !head.includes("table"));
}

// sql-formatter separa del parentesis las funciones que no conoce: mi_funcion
// (a) queda como COUNT(a).
function joinCalls(pieces: Piece[]): Piece[] {
  const kinds: Partial<Record<Piece["kind"], RoleToken["kind"]>> = { word: "word", comment: "comment", atom: "string" };
  const roles = sqlRoles(pieces.map((piece) => {
    const quoted = /^[`"]/.test(piece.text);
    const text = piece.kind === "word" ? piece.text.toLowerCase() : piece.text;
    return { kind: quoted ? "quoted" : (kinds[piece.kind] ?? "symbol"), text, from: piece.from, to: piece.from + piece.text.length, known: knownWord(piece.word) };
  }));
  return pieces.map((piece, index) => (piece.text === "(" && ["function", "builtin"].includes(roles[index - 1] ?? "") ? { ...piece, space: false } : piece));
}

// El texto formateado, o null si es una rutina.
export function layoutSql(formatted: string, lexical: SqlLexical, options: SqlLayoutOptions): string | null {
  const all = joinCalls(readPieces(formatted, lexical));
  const statements: Piece[][] = [[]];
  for (const piece of all) {
    statements[statements.length - 1].push(piece);
    if (piece.kind === "semi") statements.push([]);
  }
  if (statements.some(isRoutine)) return null;
  const out: string[] = [];
  for (const pieces of statements) {
    if (pieces.length === 0) continue;
    const plain = flatText(pieces);
    const commented = pieces.some((piece) => piece.kind === "comment");
    if (!commented && !plain.includes("\n") && plain.length <= options.width) {
      out.push(plain);
      continue;
    }
    const semi = pieces[pieces.length - 1].kind === "semi";
    const doc = new Layout(options.align).statement(semi ? pieces.slice(0, -1) : pieces);
    out.push(print(concat(doc, semi ? ";" : ""), options.width, options.unit, options.unitWidth));
  }
  return out.join("\n\n");
}
