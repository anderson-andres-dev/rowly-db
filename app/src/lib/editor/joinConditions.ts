// Como se unen dos tablas: por sus claves foraneas (completas, aunque sean de
// varias columnas), por una columna que nombra a la otra tabla (`user_id` y la
// clave de `users`) o por un nombre en comun. Funciones puras: lo que se
// ofrece y cuando lo decide editor/completionSource.ts.

import { sqlTokens } from "$lib/editor/context";
import type { SqlProfile } from "$lib/engines";
import type { SqlLexical } from "$lib/sqlStatements";
import type { SyntaxRole } from "$lib/theming/syntaxStyles";
import type { CatalogTable } from "$lib/types";

// Una clave foranea vista desde una de sus dos tablas.
export interface Relationship {
  // La otra tabla.
  schema: string;
  table: string;
  pairs: { own: string; other: string }[];
  // La otra es la referenciada.
  referenced: boolean;
}

// Por el schema y el nombre exactos del catalogo (tableKey).
export type FkIndex = Map<string, Relationship[]>;

export function tableKey(schema: string, name: string): string {
  return `${schema}\u0000${name}`;
}

export function buildFkIndex(tables: readonly Pick<CatalogTable, "schema" | "name" | "foreignKeys">[]): FkIndex {
  const index: FkIndex = new Map();
  const add = (key: string, relationship: Relationship) => {
    const known = index.get(key);
    if (known) known.push(relationship);
    else index.set(key, [relationship]);
  };
  for (const table of tables) {
    // Una clave de varias columnas llega como una fila por columna, con el
    // mismo nombre. Sin nombre, cada fila es una clave.
    const keys = new Map<string | number, CatalogTable["foreignKeys"]>();
    table.foreignKeys.forEach((row, position) => {
      const key = row.name ?? position;
      keys.set(key, [...(keys.get(key) ?? []), row]);
    });
    for (const rows of keys.values()) {
      const schema = rows[0].referencedSchema ?? table.schema;
      const name = rows[0].referencedTable;
      add(tableKey(table.schema, table.name), {
        schema,
        table: name,
        pairs: rows.map((row) => ({ own: row.column, other: row.referencedColumn })),
        referenced: true,
      });
      add(tableKey(schema, name), {
        schema: table.schema,
        table: table.name,
        pairs: rows.map((row) => ({ own: row.referencedColumn, other: row.column })),
        referenced: false,
      });
    }
  }
  return index;
}

// Una tabla de la sentencia, ya encontrada en el catalogo.
export interface JoinSide {
  // Como se la nombra: su alias o su nombre, como se escribio.
  ref: string;
  schema: string;
  name: string;
  columns: readonly { label: string; type?: string }[];
  // Las columnas de su USING: ya son una sola con las de antes.
  using: readonly string[];
}

export interface JoinRules {
  nameMatches: SqlProfile["nameMatches"];
  identifier: (name: string) => string;
  joinUsing: boolean;
  fkIndex: FkIndex;
}

export interface JoinCondition {
  source: "fk" | "key" | "name";
  origin: JoinSide;
  pairs: { origin: string; target: string }[];
  // La tabla de antes es la referenciada: su columna va primero.
  originFirst: boolean;
}

const sameColumn = (rules: Pick<JoinRules, "nameMatches">, a: string, b: string) => rules.nameMatches(a, true, b);

// `user_id`, `userId` o `userid` para la tabla `users` con clave `id`.
function namesTable(column: string, table: string, key: string): boolean {
  const plain = (name: string) => name.toLowerCase().replace(/_/g, "");
  const name = plain(table);
  const singulars = [name, name.replace(/ies$/, "y"), name.replace(/es$/, ""), name.replace(/s$/, "")];
  return singulars.some((singular) => singular !== "" && plain(column) === singular + plain(key));
}

function primaryKey(side: JoinSide): string | undefined {
  const keys = side.columns.filter((column) => column.type === "column-pk");
  return keys.length === 1 ? keys[0].label : undefined;
}

// Las formas de unir `target` con las tablas de antes, de la mas segura a la
// menos: una misma condicion sale una sola vez.
export function joinConditions(rules: JoinRules, earlier: readonly JoinSide[], target: JoinSide): JoinCondition[] {
  const found: Record<JoinCondition["source"], JoinCondition[]> = { fk: [], key: [], name: [] };
  const relationships = rules.fkIndex.get(tableKey(target.schema, target.name)) ?? [];
  for (const origin of earlier) {
    for (const { schema, table, pairs, referenced } of relationships) {
      if (schema !== origin.schema || table !== origin.name) continue;
      found.fk.push({
        source: "fk",
        origin,
        pairs: pairs.map((pair) => ({ origin: pair.other, target: pair.own })),
        originFirst: referenced,
      });
    }
    const originKey = primaryKey(origin);
    const targetKey = primaryKey(target);
    if (originKey && origin.name !== target.name) {
      for (const column of target.columns) {
        if (!namesTable(column.label, origin.name, originKey)) continue;
        found.key.push({ source: "key", origin, pairs: [{ origin: originKey, target: column.label }], originFirst: true });
      }
    }
    if (targetKey && origin.name !== target.name) {
      for (const column of origin.columns) {
        if (!namesTable(column.label, target.name, targetKey)) continue;
        found.key.push({ source: "key", origin, pairs: [{ origin: column.label, target: targetKey }], originFirst: false });
      }
    }
    for (const column of target.columns) {
      // El mismo nombre como lo ve el motor (en Postgres, "Id" no es id).
      const same = origin.columns.find((candidate) => sameColumn(rules, column.label, candidate.label));
      if (!same) continue;
      // La clave de una sola de las dos: es casi seguro la relacion. Si no,
      // es solo una pista (dos `id` no tienen por que ser lo mismo).
      const source = (same.type === "column-pk") !== (column.type === "column-pk") ? "key" : "name";
      found[source].push({ source, origin, pairs: [{ origin: same.label, target: column.label }], originFirst: true });
    }
  }
  // Un pedazo de una clave de varias columnas no es otra forma de unir.
  const partial = (condition: JoinCondition) =>
    found.fk.some(
      (key) =>
        key.origin === condition.origin &&
        key.pairs.length > 1 &&
        key.pairs.some((pair) => pair.origin === condition.pairs[0].origin && pair.target === condition.pairs[0].target),
    );
  const seen = new Set<string>();
  return [...found.fk, ...[...found.key, ...found.name].filter((condition) => !partial(condition))].filter((condition) => {
    const key = `${condition.origin.ref}|${condition.pairs.map((pair) => `${pair.origin}=${pair.target}`).join()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Un trozo de SQL con su rol, para pintarlo como en el editor.
export interface Piece {
  text: string;
  role?: SyntaxRole;
}

export const pieceText = (pieces: readonly Piece[]) => pieces.map((piece) => piece.text).join("");

export function conditionPieces(rules: JoinRules, condition: JoinCondition, targetRef: string): Piece[] {
  const column = (ref: string, name: string): Piece[] => [
    { text: ref, role: "qualifier" },
    { text: ".", role: "punctuation" },
    { text: rules.identifier(name), role: "column" },
  ];
  return condition.pairs.flatMap((pair, index) => {
    const origin = column(condition.origin.ref, pair.origin);
    const target = column(targetRef, pair.target);
    const [first, second] = condition.originFirst ? [origin, target] : [target, origin];
    return [...(index > 0 ? [{ text: " AND ", role: "wordOperator" } as const] : []), ...first, { text: " = ", role: "punctuation" } as const, ...second];
  });
}

export const conditionText = (...args: Parameters<typeof conditionPieces>) => pieceText(conditionPieces(...args));

// Por que columnas une, sin repetir de que tabla es cada una: primero la de la
// tabla nueva, que es lo que distingue dos claves entre las mismas tablas.
export function columnPieces(rules: JoinRules, condition: JoinCondition): Piece[] {
  return condition.pairs.flatMap(({ origin, target }, index) => {
    const names = rules.nameMatches(origin, true, target) ? [origin] : [target, origin];
    return names.flatMap((name, position): Piece[] => [
      ...(position > 0 ? [{ text: " = ", role: "punctuation" } as const] : index > 0 ? [{ text: ", ", role: "punctuation" } as const] : []),
      { text: rules.identifier(name), role: "column" },
    ]);
  });
}

// Si `USING (column)` se entiende: del lado izquierdo tiene que haber una sola
// columna con ese nombre. Las que un USING anterior ya unio cuentan como una.
export function fitsUsing(rules: JoinRules, earlier: readonly JoinSide[], column: string): boolean {
  const has = (columns: readonly string[]) => columns.some((name) => sameColumn(rules, column, name));
  return earlier.filter((side) => has(side.columns.map(({ label }) => label)) && !has(side.using)).length === 1;
}

// La condicion como `USING (a, b)`, si las columnas se llaman igual en las dos
// tablas y el motor la entiende.
export function usingPieces(rules: JoinRules, earlier: readonly JoinSide[], condition: JoinCondition): Piece[] | undefined {
  const fits =
    rules.joinUsing &&
    condition.pairs.every((pair) => sameColumn(rules, pair.target, pair.origin) && fitsUsing(rules, earlier, pair.target));
  if (!fits) return undefined;
  return [{ text: "USING", role: "keyword" }, { text: " (", role: "punctuation" }, ...columnPieces(rules, condition), { text: ")", role: "punctuation" }];
}

const SET_OPERATORS = new Set(["union", "except", "intersect"]);

// El texto con solo lo que se ve desde `pos`, en las mismas posiciones: sin
// las subconsultas ni los CTE donde no esta el cursor, ni los otros SELECT de
// un UNION. `inner`: solo el SELECT del cursor; si no, tambien los de afuera,
// que una subconsulta puede nombrar.
export function visibleScope(text: string, pos: number, lexical: SqlLexical, inner: boolean): string {
  if ((text.match(/\bselect\b/gi)?.length ?? 0) < 2) return text;
  interface Block {
    from: number;
    to: number;
    select: boolean;
    cuts: number[];
  }
  const root: Block = { from: 0, to: text.length, select: true, cuts: [] };
  const open = [root];
  const blocks = [root];
  for (const token of sqlTokens(text, lexical)) {
    const block = open[open.length - 1];
    if (token.kind === "lparen") {
      const child: Block = { from: token.to, to: text.length, select: false, cuts: [] };
      open.push(child);
      blocks.push(child);
    } else if (token.kind === "rparen" && open.length > 1) {
      block.to = token.from;
      open.pop();
    } else if (token.kind === "word" && token.text === "select") {
      block.select = true;
    } else if (token.kind === "word" && SET_OPERATORS.has(token.text)) {
      block.cuts.push(token.from);
    }
  }
  const hidden: [number, number][] = [];
  let current = root;
  for (const block of blocks) {
    if (!block.select) continue;
    if (block.from <= pos && pos <= block.to) current = block;
    else hidden.push([block.from, block.to]);
  }
  const from = Math.max(current.from, ...current.cuts.filter((cut) => cut < pos));
  const to = Math.min(current.to, ...current.cuts.filter((cut) => cut >= pos));
  hidden.push([current.from, from], [to, current.to]);
  if (inner) hidden.push([0, current.from], [current.to, text.length]);
  let visible = text;
  for (const [start, end] of hidden) {
    if (end > start) visible = visible.slice(0, start) + visible.slice(start, end).replace(/[^\n]/g, " ") + visible.slice(end);
  }
  return visible;
}
