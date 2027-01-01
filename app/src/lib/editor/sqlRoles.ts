import type { SyntaxRole } from "$lib/theming/syntaxStyles";

// Que es cada palabra de un SQL: tabla, columna, alias, funcion, palabra
// clave… Ni la gramatica del editor ni una expresion regular lo dicen, asi que
// sale del orden en que vienen (lo que sigue a FROM es una tabla; lo que va
// antes de un punto, un alias). Lo usan el editor (codemirrorTheme.ts) y las
// vistas de solo lectura (highlight.ts), para que pinten lo mismo.

export interface RoleToken {
  kind: "word" | "quoted" | "string" | "number" | "comment" | "variable" | "symbol";
  // En minusculas si es una palabra.
  text: string;
  from: number;
  to: number;
  // Lo que dice el dialecto de la palabra; sin nada, es un nombre.
  known?: "keyword" | "type";
}

const words = (text: string) => new Set(text.split(" "));

// Las palabras que arman una sentencia, para todos los motores. Los dialectos
// del editor marcan muchas mas (en Postgres, hasta `id`): dentro de una
// consulta, lo que no esta aqui es un nombre.
const KEYWORDS = words(
  "select from where and or not null is in as on join left right inner outer full cross natural using lateral straight_join " +
    "insert into values update set delete default returning order by group having limit ignore replace " +
    "offset distinct union intersect except all case when then else end true false unknown like ilike rlike regexp similar between exists any some xor div " +
    "create alter drop truncate table index view primary key foreign references unique constraint check begin commit rollback " +
    "asc desc nulls with recursive over partition rows range preceding following unbounded current row interval escape within " +
    "add column modify change rename to if cascade restrict auto_increment collate engine charset generated always identity stored virtual " +
    "trigger procedure function call before after for each duplicate conflict do nothing explain analyze show use describe " +
    "current_date current_time current_timestamp localtime localtimestamp fetch first next only window filter separator materialized temporary " +
    "force lock share locked outfile rollup low_priority high_priority delayed quick concurrently",
);

const TYPES = words(
  "int integer bigint smallint tinyint mediumint decimal numeric float double real char varchar text tinytext mediumtext longtext " +
    "blob longblob binary varbinary date datetime time timestamp timestamptz year boolean bool json jsonb uuid serial bigserial bytea enum bit",
);

// Lo que es una palabra sin preguntarle a un dialecto.
export function knownWord(word: string): RoleToken["known"] {
  return TYPES.has(word) ? "type" : KEYWORDS.has(word) ? "keyword" : undefined;
}

const WORD_OPERATORS = words("and or not is like ilike in between exists any all some xor div regexp rlike similar");

// Las que los dialectos traen como palabra clave aunque sean funciones.
const BUILTIN_FUNCTIONS = words(
  "count sum avg min max cast convert coalesce ifnull nullif isnull concat concat_ws substring substr " +
    "length char_length lower upper trim ltrim rtrim replace round floor ceil ceiling abs mod power sqrt " +
    "now current_date current_time current_timestamp date time year month day hour minute second " +
    "date_format date_add date_sub datediff extract to_char to_date to_timestamp group_concat string_agg " +
    "array_agg json_extract json_object json_array json_agg jsonb_agg row_number rank dense_rank lag lead " +
    "first_value last_value greatest least if left right position user database schema version format",
);

const CONSTANTS = words("null true false unknown current_date current_time current_timestamp localtime localtimestamp");

// Palabras que los dialectos marcan y que casi siempre son el nombre de una
// columna. Con el resto de BUILTIN_FUNCTIONS sin parentesis pasa lo mismo.
const SOFT = words(
  "name names status type types value user host level role data action code description title position state version " +
    "language comment account date time timestamp datetime year month day hour minute second week quarter text label " +
    "number category source owner parent path location message domain class format options length count sum min max avg rank",
);

const INTERVAL_UNITS = words("microsecond second minute hour day week month quarter year");
const UNIT_CALLS = words("extract timestampdiff timestampadd date_trunc date_part");

// No cortan la espera del nombre de la tabla: DROP TABLE IF EXISTS x.
const TRANSPARENT = words("if not exists only lateral low_priority high_priority delayed ignore quick table temporary concurrently as");
const ENDS_FROM = words("where set group order having limit union intersect except select values returning window");
const QUERY_STARTS = words("select insert update delete with replace values");

interface Frame {
  // Se espera el nombre de una tabla o, ya dado, su alias.
  expect: "table" | "alias" | null;
  // La espera viene de un FROM o JOIN: ahi `f(` es una funcion y no una tabla.
  relation: boolean;
  fromList: boolean;
  // El nombre de la funcion cuyos argumentos son este parentesis.
  call: string | null;
  query: boolean;
}

const frame = (call: string | null = null, expect: Frame["expect"] = null): Frame => ({
  expect,
  relation: expect !== null,
  fromList: expect !== null,
  call,
  query: false,
});

export function sqlRoles(tokens: readonly RoleToken[]): (SyntaxRole | null)[] {
  const roles: (SyntaxRole | null)[] = new Array(tokens.length).fill(null);
  let frames = [frame()];
  // La primera palabra de la sentencia y si ya se esta en una consulta.
  let statement = "";
  let inQuery = false;
  // CREATE INDEX i ON tabla, CREATE TRIGGER t … ON tabla.
  let onTable = false;

  const code: number[] = [];
  tokens.forEach((token, index) => {
    if (token.kind === "comment") roles[index] = "comment";
    else code.push(index);
  });

  for (let at = 0; at < code.length; at++) {
    const index = code[at];
    const token = tokens[index];
    const prev = at > 0 ? tokens[code[at - 1]] : undefined;
    const before = at > 1 ? tokens[code[at - 2]] : undefined;
    const next = at + 1 < code.length ? tokens[code[at + 1]] : undefined;
    const afterNext = at + 2 < code.length ? tokens[code[at + 2]] : undefined;
    const top = frames[frames.length - 1];
    const opens = next?.text === "(";

    if (token.kind === "string" || token.kind === "number") {
      roles[index] = token.kind;
      continue;
    }
    if (token.kind === "variable") {
      roles[index] = "parameter";
      top.expect = null;
      continue;
    }
    if (token.kind === "symbol") {
      roles[index] = "punctuation";
      if (token.text === "(") {
        const role = at > 0 ? roles[code[at - 1]] : null;
        const call = role === "function" || role === "builtin" ? prev!.text : null;
        const table = top.expect === "table" && top.relation;
        frames.push(frame(call, table ? "table" : null));
        // Tras una tabla derivada o una funcion del FROM viene su alias.
        top.expect = table || (call !== null && top.expect === "alias") ? "alias" : null;
      } else if (token.text === ")") {
        if (frames.length > 1) frames.pop();
      } else if (token.text === ",") {
        top.expect = top.fromList ? "table" : null;
      } else if (token.text === ";") {
        frames = [frame()];
        statement = "";
        inQuery = false;
        onTable = false;
      }
      continue;
    }

    const word = token.kind === "word" ? token.text : "";
    if (!statement) {
      statement = word;
      inQuery = QUERY_STARTS.has(word);
    }

    const touchesPrev = prev !== undefined && prev.to === token.from;
    if (touchesPrev && prev.text === ":" && !(before?.text === ":" && before.to === prev.from)) {
      roles[index] = "parameter";
      roles[code[at - 1]] = "parameter";
      continue;
    }
    if (touchesPrev && (prev.text === "::" || prev.text === ":")) {
      roles[index] = "type";
      continue;
    }

    const afterDot = touchesPrev && prev.text === ".";
    if (next?.text === "." && next.from === token.to) {
      roles[index] = "qualifier";
      continue;
    }

    // INTERVAL 30 DAY.
    if (INTERVAL_UNITS.has(word === "interval" ? (afterNext?.text ?? "") : before?.text === "interval" ? word : "")) {
      roles[index] = "keyword";
      continue;
    }

    if (!afterDot && token.kind === "word" && token.known && !isSoftName()) {
      roles[index] = keywordRole();
      continue;
    }
    roles[index] = nameRole();

    // Una palabra que el dialecto conoce pero aqui nombra algo.
    function isSoftName(): boolean {
      const unknown = token.known === "keyword" && !KEYWORDS.has(word) && !BUILTIN_FUNCTIONS.has(word);
      if (unknown && inQuery) return !top.call || !UNIT_CALLS.has(top.call);
      if (opens || CONSTANTS.has(word) || (!unknown && !SOFT.has(word))) return false;
      if (prev?.kind === "number" || prev?.kind === "string" || next?.kind === "string") return false;
      if (top.call && (UNIT_CALLS.has(top.call) || prev?.text === "as")) return false;
      if (top.expect) return true;
      if (inQuery) return prev?.text !== "interval";
      // En un CREATE o ALTER solo lo es donde empieza una columna.
      return frames.length > 1 || statement === "alter"
        ? ["(", ",", "add", "column", "modify", "change", "drop"].includes(prev?.text ?? "")
        : false;
    }

    function keywordRole(): SyntaxRole {
      if (WORD_OPERATORS.has(word)) {
        if (word === "all" && !(opens && !["union", "intersect", "except"].includes(prev?.text ?? ""))) return "keyword";
        if (prev?.text === "if" || (word === "exists" && prev?.text === "not" && before?.text === "if")) return "keyword";
        if (!TRANSPARENT.has(word)) top.expect = null;
        return "wordOperator";
      }
      if (opens && BUILTIN_FUNCTIONS.has(word)) {
        if (top.expect === "table") top.expect = "alias";
        return "builtin";
      }
      if (CONSTANTS.has(word)) return "constant";
      // EXTRACT(YEAR FROM x): la unidad, no el tipo.
      if (top.call && UNIT_CALLS.has(top.call) && SOFT.has(word)) return "keyword";
      if (token.known === "type") return "type";
      advance();
      return "keyword";
    }

    function advance() {
      const expectTable = (relation: boolean) => {
        top.expect = "table";
        top.relation = relation;
        if (relation) top.fromList = true;
      };
      if (word === "from") {
        // EXTRACT(YEAR FROM x), IS DISTINCT FROM y: no nombran una tabla.
        const other = (top.call !== null && !top.query) || (prev?.text === "distinct" && ["is", "not"].includes(before?.text ?? ""));
        if (!other) expectTable(true);
      } else if (word === "join" || word === "straight_join") expectTable(true);
      else if (word === "update") {
        if (!["key", "on", "for", "do", "before", "after", "or", "no"].includes(prev?.text ?? "")) {
          expectTable(false);
          top.fromList = true;
        }
      } else if (word === "into" || word === "references" || word === "view" || word === "truncate") expectTable(false);
      else if (word === "table") {
        expectTable(false);
        top.fromList = statement === "drop";
      } else if (word === "on" && onTable) {
        onTable = false;
        expectTable(false);
      } else {
        if ((word === "index" || word === "trigger") && frames.length === 1 && !inQuery) onTable = true;
        if (!TRANSPARENT.has(word)) top.expect = null;
        if (ENDS_FROM.has(word)) top.fromList = false;
        if (word === "select") {
          top.query = true;
          inQuery = true;
        }
      }
    }

    function nameRole(): SyntaxRole {
      if (top.expect === "table") {
        const call = opens && top.relation;
        top.expect = "alias";
        return call ? "function" : "table";
      }
      if (top.expect === "alias") {
        top.expect = null;
        return "qualifier";
      }
      const previous = prev?.text ?? "";
      const commonTable = previous === "with" || previous === "recursive";
      if (commonTable || (previous === "," && statement === "with" && next?.text === "as" && afterNext?.text === "(")) return "table";
      if (["call", "procedure", "function"].includes(previous)) return "function";
      if (opens && !["key", "index", "constraint"].includes(previous)) return BUILTIN_FUNCTIONS.has(word) ? "builtin" : "function";
      return "column";
    }
  }
  return roles;
}
