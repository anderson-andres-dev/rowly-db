// Lo que el autocompletado escribe de una vez a partir de la sentencia y del
// catalogo ya leido: nunca consulta datos. Los casos, uno por uno, en
// docs/specs/editor/mockup/autocompletado; editor/completionSource.ts decide
// cuando se ofrece cada uno.

import { CompletionContext, startCompletion, type Completion, type CompletionResult } from "@codemirror/autocomplete";
import type { SQLDialect } from "@codemirror/lang-sql";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { previewOf, type SqlCompletion } from "$lib/editor/completionDisplay";
import { isColumn } from "$lib/editor/completionRefine";
import { insertAs, writtenName, type SmartEnv, type StatementInfo } from "$lib/editor/completionSource";
import { createdTables } from "$lib/editor/createdTables";
import { classifyContext, sqlTokens, type ClauseContext } from "$lib/editor/context";
import { visibleScope, type Piece } from "$lib/editor/joinConditions";
import { relationRef, statementRelations, type StatementRelation } from "$lib/editor/relations";
import { comparedColumn, cteDefinitions, insertColumns, nearestName, selectItems } from "$lib/editor/selectList";
import { sqlLexical } from "$lib/editor/statementIndex";
import { preferDefault, resolveTable, type TableEntry } from "$lib/editor/tableIndex";
import { translate } from "$lib/i18n";
import { boostFor } from "$lib/usageStats";

interface Statement {
  text: string;
  offset: number;
}

const GAP: Piece = { text: " " };
const columnPiece = (text: string): Piece => ({ text, role: "column" });
const listed = (names: readonly string[]): Piece[] =>
  names.flatMap((name, index) => [...(index > 0 ? [{ text: ", ", role: "punctuation" } as const] : []), columnPiece(name)]);
// Cada nombre en su parte: la lista se corta entre columnas.
const previewList = (names: readonly string[]) =>
  previewOf(names.map((name, index) => [columnPiece(name), ...(index < names.length - 1 ? [{ text: ",", role: "punctuation" } as const] : [])]));

const resolve = (env: SmartEnv, relation: StatementRelation) => resolveTable(env.tableIndex, relation, env.nameMatches);

// Los valores de `enum('a','b')`, como se escribieron en la definicion.
export function enumValues(dataType: string): string[] | undefined {
  if (!/^enum\s*\(/i.test(dataType)) return undefined;
  return [...dataType.matchAll(/'((?:[^']|'')*)'/g)].map((match) => match[1]);
}

// Las tablas que define el WITH y se ven desde el cursor, con las columnas que
// devuelven. undefined si no hay ninguna.
export function cteTables(env: SmartEnv, text: string, offset: number): Map<string, TableEntry> | undefined {
  const tables = new Map<string, TableEntry>();
  for (const { name, columns, from, to, recursive } of cteDefinitions(text, env.lexical)) {
    // Dentro de su propia consulta todavia no existe, ni las que siguen.
    const inside = from <= offset && offset <= to;
    if (inside && !recursive) break;
    const known = { ...env, tableIndex: { ...env.tableIndex, ctes: new Map(tables) } };
    const found = columns ? columns.map(columnPiece).map(({ text: label }): SqlCompletion => ({ label })) : returned(known, text.slice(from, to));
    tables.set(name.toLowerCase(), {
      schema: "",
      name,
      kind: "table",
      columns: found.map((column, index) => ({
        label: column.label,
        type: "column",
        origin: name,
        detail: column.detail,
        values: column.values,
        sortText: String(index).padStart(4, "0"),
        insert: env.identifier(column.label),
        apply: insertAs(env.identifier(column.label)),
      })),
    });
    if (inside) break;
  }
  return tables.size > 0 ? tables : undefined;
}

// Las columnas que devuelve una consulta. Las expresiones sin AS no tienen un
// nombre que se pueda escribir.
function returned(env: SmartEnv, query: string): SqlCompletion[] {
  const scope = visibleScope(query, 0, env.lexical, true);
  const { relations } = statementRelations(scope, env.lexical);
  const columnsOf = (relation: StatementRelation) => resolve(env, relation)?.columns ?? [];
  const found = selectItems(scope, env.lexical).flatMap((item): SqlCompletion[] => {
    if (!item.star) return item.name ? [{ label: item.name }] : [];
    const qualifier = /^([^.]+)\./.exec(item.text)?.[1].trim();
    return relations.filter((relation) => !qualifier || relationRef(relation).toLowerCase() === qualifier.toLowerCase()).flatMap(columnsOf);
  });
  return [...new Map(found.map((column) => [column.label, column])).values()];
}

// Los valores de una columna ENUM al compararla, con las comillas abiertas o
// sin abrir. null: dentro de un texto no hay otra cosa que ofrecer.
export function valueOptions(env: SmartEnv, { text, offset }: Statement, lexical: ClauseContext["lexical"], context: CompletionContext): CompletionResult | null | undefined {
  if (lexical !== "string" && lexical !== "code") return undefined;
  const compared = comparedColumn(text.slice(0, offset));
  if (!compared || compared.quoted !== (lexical === "string")) return undefined;
  const { qualifier, column: name, quoted, typed } = compared;
  if (!quoted && !context.explicit && !/\s$/.test(text.slice(0, offset))) return undefined;
  const open = offset - typed.length - (quoted ? 1 : 0);
  const close = offset + (quoted ? (/^\w*'/.exec(text.slice(offset, offset + 200))?.[0].length ?? 0) : 0);
  const masked = text.slice(0, open) + " ".repeat(close - open) + text.slice(close);
  const column = statementRelations(visibleScope(masked, open, env.lexical, false), env.lexical)
    .relations.filter((relation) => !qualifier || env.nameMatches(qualifier, false, relation.alias ?? relation.table))
    .flatMap((relation) => resolve(env, relation)?.columns ?? [])
    .find(({ label, values }) => values && env.nameMatches(name, false, label));
  if (!column) return quoted ? null : undefined;
  if (typed && !context.explicit && column.values!.includes(typed)) return null;
  const base = context.pos - offset;
  return {
    from: context.pos - typed.length,
    options: column.values!.map(
      (value, index): SqlCompletion => ({
        label: value,
        type: "type",
        origin: column.label,
        boost: -index,
        row: { left: [{ text: quoted ? value : `'${value}'`, role: "string" }] },
        apply: (view) => insertAs(`'${value}'`)(view, column, base + open, base + close),
      }),
    ),
  };
}

// `SELECT *|` a pedido: las columnas que representa. Solo si se conocen todas.
export function starOption(env: SmartEnv, { text, offset }: Statement, context: CompletionContext): CompletionResult | undefined {
  if (!context.explicit || text[offset - 1] !== "*") return undefined;
  const tokens = sqlTokens(text, env.lexical, offset);
  const previous = tokens[tokens.length - 2];
  const dotted = previous?.kind === "dot";
  if (!dotted && previous?.kind !== "comma" && !["select", "distinct", "all"].includes(previous?.text ?? "")) return undefined;
  const scope = visibleScope(text, offset, env.lexical, true);
  const { relations, aliases } = statementRelations(scope, env.lexical);
  const qualifier = tokens[tokens.length - 3];
  const wanted = dotted ? relations.filter((relation) => env.nameMatches(qualifier.kind === "word" ? qualifier.raw : qualifier.text, qualifier.kind === "quoted", relation.alias ?? relation.table)) : relations;
  const tables = wanted.map((relation) => ({ ref: relationRef(relation), columns: resolve(env, relation)?.columns ?? [] }));
  // Una subconsulta en el FROM tambien pone columnas, y no se sabe cuales.
  const hidden = !dotted && aliases.length > relations.filter((relation) => relation.alias).length;
  if (hidden || tables.length === 0 || tables.some(({ columns }) => columns.length === 0)) return undefined;
  const names = tables.flatMap(({ ref, columns }) => columns.map(({ label }) => `${dotted || tables.length > 1 ? `${ref}.` : ""}${env.identifier(label)}`));
  const from = dotted ? context.pos - (offset - qualifier.from) : context.pos - 1;
  return {
    from: context.pos - 1,
    filter: false,
    options: [wholeList(translate("editor.completion.expandStar"), names, from)],
  };
}

// Una fila que escribe varias columnas, que se leen abajo.
function wholeList(label: string, names: readonly string[], from?: number): SqlCompletion {
  const text = names.join(", ");
  return {
    label,
    type: "column",
    detail: translate("editor.completion.columnCount", { count: names.length }),
    row: { left: [{ text: label }] },
    info: () => previewList(names),
    apply: (view, completion, start, to) => insertAs(text)(view, completion, from ?? start, to),
  };
}

// La lista de columnas de un INSERT: entera mientras esta vacia; despues, las
// que faltan. Con la primary key y sin ella: no se sabe si se genera sola.
export function insertOptions(env: SmartEnv, { text, offset }: Statement, pos: number): CompletionResult | null | undefined {
  const typed = /\w*$/.exec(text.slice(0, offset))![0];
  const list = insertColumns(text.slice(0, offset - typed.length), env.lexical);
  if (!list) return undefined;
  const columns = resolve(env, { ...list, from: 0, written: list.table })?.columns;
  if (!columns) return null;
  if (!typed) {
    if (list.written.length > 0 || !/^\s*(?:\)|$)/.test(text.slice(offset))) return null;
    const names = (some: readonly Completion[]) => some.map(({ label }) => env.identifier(label));
    const rest = columns.filter(({ type }) => type !== "column-pk");
    return {
      from: pos,
      filter: false,
      options: [
        ...(rest.length > 0 && rest.length < columns.length ? [wholeList(translate("editor.completion.insertNoKey"), names(rest))] : []),
        wholeList(translate("editor.completion.insertAll"), names(columns)),
      ],
    };
  }
  const left = columns.filter(({ label }) => !list.written.some((name) => env.nameMatches(name, true, label)) && label.toLowerCase().includes(typed.toLowerCase()));
  if (left.length === 0 || left.some(({ label }) => label.toLowerCase() === typed.toLowerCase())) return null;
  return { from: pos - typed.length, options: left };
}

// Sin contar todo el catalogo en la lista: lo que no cabe se encuentra con una
// letra mas.
const MAX_WITHOUT_FROM = 100;

// Una columna sin FROM: con su tabla, que se escribe al final de la sentencia.
export function columnsWithFrom(env: SmartEnv, { text, offset }: Statement, info: StatementInfo, typed: string): SqlCompletion[] {
  const tokens = sqlTokens(text, env.lexical);
  const count = (word: string) => tokens.filter((token) => token.kind === "word" && token.text === word).length;
  if (!info.isQuery || count("select") !== 1 || count("from") > 0 || count("with") > 0) return [];
  const prefix = typed.toLowerCase();
  const end = text.replace(/[\s;]+$/, "").length;
  const options: SqlCompletion[] = [];
  for (const entry of env.tableIndex.byKey.values()) {
    for (const column of entry.columns) {
      if (!column.label.toLowerCase().startsWith(prefix)) continue;
      const table = writtenName(env, entry.name, entry.schema);
      const name = env.identifier(column.label);
      options.push({
        label: column.label,
        displayLabel: `${column.label} FROM ${table}`,
        type: column.type,
        boost: (entry.schema === env.defaultSchema && entry.kind === "table" ? 10 : 5) + boostFor(`table:${entry.name}`),
        row: { left: [columnPiece(column.label)], right: [{ text: "FROM", role: "keyword" }, GAP, { text: table, role: "table" }] },
        apply: (view, _completion, from, to) => {
          // El final de la sentencia, contado desde el cursor.
          const last = Math.max(to, view.state.selection.main.head + end - offset);
          view.dispatch({
            changes: last === to ? { from, to, insert: `${name} FROM ${table}` } : [{ from, to, insert: name }, { from: last, insert: ` FROM ${table}` }],
            selection: { anchor: from + name.length },
            userEvent: "input.complete",
          });
        },
      });
    }
  }
  return options.sort((a, b) => b.boost! - a.boost!).slice(0, MAX_WITHOUT_FROM);
}

// Lo que hay que agrupar cuando el SELECT mezcla columnas y agregaciones: todo
// junto y, sin nada escrito, tambien de a una.
export function groupByOptions(env: SmartEnv, info: StatementInfo, typed: string): SqlCompletion[] {
  if (!/\bby\s+$/i.test(info.scope.slice(0, info.wordFrom))) return [];
  const items = selectItems(info.scope, env.lexical);
  if (items.some((item) => item.star) || !items.some((item) => item.aggregate)) return [];
  const plain = [...new Set(items.filter((item) => !item.aggregate).map((item) => item.text))];
  if (plain.length === 0) return [];
  const option = (names: string[], boost: number, detail?: string): SqlCompletion => {
    const text = names.join(", ");
    return { label: text, type: "column", boost, detail, row: { left: listed(names) }, apply: insertAs(text) };
  };
  return [
    ...(plain.length > 1 || !typed ? [option(plain, 60, translate("editor.completion.fromSelect"))] : []),
    ...(plain.length > 1 && !typed ? plain.map((name, index) => option([name], 20 - index)) : []),
  ];
}

// Los nombres puestos con AS, con lo que calculan.
export function orderByOptions(env: SmartEnv, info: StatementInfo): SqlCompletion[] {
  return selectItems(info.scope, env.lexical).flatMap(({ alias, text }): SqlCompletion[] =>
    alias ? [{ label: alias, type: "column", boost: 40, detail: text.replace(/\s+/g, " "), apply: insertAs(env.identifier(alias)) }] : [],
  );
}

// Una tabla que no existe pero se parece a una sola que si: se ofrece
// corregirla y lo que habria con ella bien escrita (`FROM saless jo|`).
export async function fixedTable(request: {
  env: SmartEnv;
  dialect: SQLDialect;
  current: Statement;
  context: CompletionContext;
  result: CompletionResult | null;
  complete: (context: CompletionContext) => Promise<CompletionResult | null>;
}): Promise<CompletionResult | null> {
  const { env, dialect, current, context, result, complete } = request;
  const { text, offset } = current;
  const typed = /\w*$/.exec(text.slice(0, offset))![0];
  if (!typed || env.tableIndex.byName.size === 0) return result;
  const at = classifyContext(text, offset, env.lexical);
  if (at.lexical !== "code" || at.qualified || !["expression", "relation-tail", "keyword-continuation"].includes(at.position)) return result;
  const from = offset - typed.length;
  const masked = text.slice(0, from) + " ".repeat(typed.length) + text.slice(offset);
  const defined = new Set(cteDefinitions(text, env.lexical).map(({ name }) => name.toLowerCase()));
  let wrong: StatementRelation | undefined;
  let right: TableEntry | undefined;
  for (const relation of statementRelations(masked, env.lexical).relations) {
    if (relation.schema || defined.has(relation.table.toLowerCase()) || resolve(env, relation)) continue;
    const name = nearestName(relation.table, env.tableIndex.byName.keys());
    right = name === undefined ? undefined : preferDefault(env.tableIndex, env.tableIndex.byName.get(name) ?? []);
    wrong = relation;
    if (right) break;
  }
  // La que crea el propio script no esta mal escrita.
  if (!wrong || !right || createdTables(context.state.doc).some((name) => name.toLowerCase() === wrong.table.toLowerCase())) return result;

  const name = writtenName(env, right.name, right.schema);
  const bad = { from: wrong.from, to: wrong.from + (wrong.alias ? sqlTokens(text, env.lexical).find((token) => token.from === wrong.from)!.raw.length : wrong.written.length) };
  const shift = name.length - (bad.to - bad.from);
  const fixed = EditorState.create({ doc: text.slice(0, bad.from) + name + text.slice(bad.to), extensions: [dialect.language, sqlLexical.of(env.lexical)] });
  const other = await complete(new CompletionContext(fixed, offset + (bad.to <= from ? shift : 0), context.explicit));

  const base = context.pos - offset;
  const fix = { from: base + bad.from, to: base + bad.to, insert: name };
  const change: Piece[] = [{ text: wrong.table }, { text: " → ", role: "punctuation" }, { text: name, role: "table" }];
  const useful = (other?.options ?? []).flatMap((option: SqlCompletion): SqlCompletion[] => {
    const insert = option.type === "join" ? option.displayLabel : isColumn(option) ? option.insert : undefined;
    if (!insert) return [];
    const info = option.info;
    return [
      {
        ...option,
        boost: (option.boost ?? 0) + 45,
        info: () => {
          const preview = previewOf([change]);
          if (typeof info === "function") preview.append(...((info(option) as HTMLElement).childNodes));
          return preview;
        },
        apply: (view: EditorView, _completion: Completion, start: number, to: number) => {
          const changes = view.state.changes([fix, { from: start, to, insert }]);
          view.dispatch({ changes, selection: { anchor: changes.mapPos(start, -1) + insert.length }, userEvent: "input.complete" });
        },
      },
    ];
  });
  const [before, after = ""] = translate("editor.completion.fixTable", { table: "\u0000" }).split("\u0000");
  const correction: SqlCompletion = {
    // CodeMirror pone primero lo que coincide entero o con las mismas
    // mayusculas: sin nada util detras, que no le gane a WHERE.
    label: useful.length > 0 ? typed : `${typed.toUpperCase()} ${name}`,
    displayLabel: before + name + after,
    type: "table",
    detail: translate("editor.completion.missingTable", { table: wrong.table }),
    // Si lo que se escribe es otra cosa (WHERE), eso va primero.
    boost: useful.length > 0 ? 99 : -99,
    row: { left: [{ text: before }, { text: name, role: "table" }, { text: after }] },
    apply: (view) => {
      const changes = view.state.changes(fix);
      view.dispatch({ changes, selection: { anchor: changes.mapPos(view.state.selection.main.head, 1) }, userEvent: "input.complete" });
      startCompletion(view);
    },
  };
  const rest = (result?.options ?? []).filter((option) => option.type !== "join" && !isColumn(option));
  // Un solo origen para todo: lo que empieza en la palabra que se escribe.
  return { from: context.pos - typed.length, options: [correction, ...useful, ...(result && result.from === context.pos - typed.length ? rest : [])], getMatch: (option, matched) => (option === correction ? [] : (matched ?? [])) };
}
