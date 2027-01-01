// Lo que cambia respecto de hoy, encima de la fuente real. Es un prototipo
// para la maqueta: la forma definitiva se escribe en app/src/lib/editor.
import { CompletionContext, startCompletion, type Completion, type CompletionResult, type CompletionSource } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { buildCompletionSource } from "$lib/editor/completionSource";
import { previewOf, type SqlCompletion } from "$lib/editor/completionDisplay";
import { catalogPosition } from "$lib/editor/catalogCompletions";
import { classifyContext } from "$lib/editor/context";
import { pieceText, type Piece } from "$lib/editor/joinConditions";
import { statementRelations } from "$lib/editor/relations";
import { catalog, dialect, engine, language, noCatalog, noRoutines, routineCompletions, tables } from "./catalog";

export const today: CompletionSource = buildCompletionSource({ dialect, engine, schema: catalog.schema, defaultSchema: catalog.defaultSchema, fkIndex: catalog.fkIndex, tableIndex: catalog.tableIndex, catalogCompletions: routineCompletions });

export const offline: CompletionSource = buildCompletionSource({ dialect, engine, schema: noCatalog.schema, defaultSchema: undefined, fkIndex: noCatalog.fkIndex, tableIndex: noCatalog.tableIndex, catalogCompletions: noRoutines });

const kw = (text: string): Piece => ({ text, role: "keyword" });
const tab = (text: string): Piece => ({ text, role: "table" });
const col = (text: string): Piece => ({ text, role: "column" });
const gap: Piece = { text: " " };
const list = (names: string[]): Piece[] => names.flatMap((name, i) => (i ? [{ text: ", ", role: "punctuation" } as Piece, col(name)] : [col(name)]));
const write = (view: EditorView, from: number, to: number, insert: string, more: { from: number; to?: number; insert: string }[] = [], caret = insert.length) => {
  const changes = view.state.changes([{ from, to, insert }, ...more]);
  view.dispatch({ changes, selection: { anchor: changes.mapPos(from, -1) + caret }, userEvent: "input.complete" });
};
const columnsOf = (name: string) => tables.find((t) => t.name.toLowerCase() === name.toLowerCase())?.columns ?? [];
const typeOf = (t: (typeof tables)[number], c: { name: string; isPrimaryKey: boolean }) => (c.isPrimaryKey ? "column-pk" : t.foreignKeys.some((fk) => fk.column === c.name) ? "column-fk" : "column");

// Distancia de edicion, con letras cambiadas de lugar como un solo error.
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1)
    for (let j = 1; j <= b.length; j += 1) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}
function nearest(name: string): string | undefined {
  const limit = name.length >= 8 ? 2 : 1;
  const found = tables.map((t) => ({ name: t.name, d: distance(name.toLowerCase(), t.name) })).filter((t) => t.d > 0 && t.d <= limit).sort((a, b) => a.d - b.d);
  return found.length === 1 || (found[0] && found[0].d < found[1].d) ? found[0].name : undefined;
}

// Las partes de la lista del SELECT, cortadas por las comas de fuera.
function selectItems(text: string): string[] {
  const body = /\bselect\s+(?:distinct\s+)?([\s\S]*?)\sfrom\b/i.exec(text)?.[1] ?? "";
  const items = [""];
  let depth = 0;
  for (const char of body) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) items.push("");
    else items[items.length - 1] += char;
  }
  return items.map((item) => item.trim()).filter(Boolean);
}
const AGGREGATE = /\b(count|sum|avg|min|max|group_concat)\s*\(/i;
const EXPRESSION_WORDS = new Set("AND AS ASC BETWEEN CASE CAST DESC DISTINCT ELSE END EXISTS FALSE FROM IN INTERVAL IS LIKE NOT NULL OR THEN TRUE WHEN GROUP HAVING LIMIT ORDER WHERE UNION".split(" "));

// Columnas marcadas con Shift+Enter, por editor.
export const marks = new WeakMap<EditorState["doc"], string[]>();
const isColumn = (option: Completion) => !!option.type?.startsWith("column");

export const proposed: CompletionSource = (context) => propose(context, today);
export const proposedOffline: CompletionSource = (context) => propose(context, offline);

async function propose(context: CompletionContext, base: CompletionSource): Promise<CompletionResult | null> {
  const { state, pos } = context;
  const doc = state.doc.toString();
  const start = doc.lastIndexOf(";", pos - 1) + 1;
  const stop = doc.indexOf(";", pos) < 0 ? doc.length : doc.indexOf(";", pos);
  const text = doc.slice(start, stop);
  const before = text.slice(0, pos - start);
  const typed = /\w*$/.exec(before)![0];
  const from = pos - typed.length;
  const wordEnd = pos + /^\w*/.exec(doc.slice(pos))![0].length;
  const at = classifyContext(text, pos - start, engine.lexical);

  // Los valores de un ENUM, entre comillas o antes de ellas.
  const value = /([\w]+)\s*(?:=|<>|!=|\bin\s*\((?:\s*'[^']*'\s*,)*)\s*('?)([^'\s]*)$/i.exec(before);
  if (value && (value[2] || (!value[3] && (context.explicit || /\s$/.test(before))))) {
    const found = statementRelations(text, engine.lexical).relations.flatMap((r) => columnsOf(r.table)).find((c) => c.name.toLowerCase() === value[1].toLowerCase() && /^enum/i.test(c.dataType));
    if (!found) return value[2] ? null : base(context);
    const open = pos - value[3].length - value[2].length;
    const close = doc[pos] === "'" ? pos + 1 : pos;
    return { from: pos - value[3].length, options: [...found.dataType.matchAll(/'([^']*)'/g)].map((m, i): SqlCompletion => ({
      label: m[1], type: "type", boost: -i, origin: found.name, row: { left: [{ text: `${value[2] ? "" : "'"}${m[1]}${value[2] ? "" : "'"}`, role: "string" }] },
      apply: (view) => write(view, open, close, `'${m[1]}'`),
    })) };
  }
  if (at.lexical !== "code") return null;
  // Tras AS va un nombre nuevo (en un CAST, un tipo).
  if (/\bas\s+\w*$/i.test(before) && !/\bcast\s*\([^()]*$/i.test(before)) return null;

  // `*`: la lista de columnas que representa.
  if (/\bselect\s+\*$/i.test(before) && context.explicit) {
    const names = statementRelations(text, engine.lexical).relations.flatMap((r) => columnsOf(r.table).map((c) => c.name));
    if (names.length === 0) return null;
    return { from: pos - 1, filter: false, options: [{ label: "*", type: "column", detail: `${names.length} columnas`, row: { left: [{ text: "Cambiar * por sus columnas" }] }, info: () => previewOf(names.map((n, i) => list([n]).concat(i < names.length - 1 ? [{ text: ",", role: "punctuation" }] : []))), apply: (view) => write(view, pos - 1, pos, names.join(", ")) } as SqlCompletion] };
  }

  // Las columnas de un INSERT, todas juntas.
  const insert = /\binsert\s+into\s+(\w+)\s*\(\s*$/i.exec(before);
  if (insert) {
    const all = columnsOf(insert[1]);
    if (all.length === 0) return null;
    const groups: [string, string[]][] = [["Todas menos la primary key", all.filter((c) => !c.isPrimaryKey).map((c) => c.name)], ["Todas las columnas", all.map((c) => c.name)]];
    return { from: pos, filter: false, options: groups.map(([label, names]): SqlCompletion => ({ label, type: "column", detail: `${names.length}`, row: { left: [{ text: label }] }, info: () => previewOf(names.map((n, i) => list([n]).concat(i < names.length - 1 ? [{ text: ",", role: "punctuation" }] : []))), apply: (view) => write(view, pos, pos, names.join(", ")) })) };
  }

  // Una tabla que no existe pero se parece a una que si: se pregunta a la
  // fuente real como si estuviera bien escrita.
  const written = statementRelations(text.slice(0, from - start) + " ".repeat(typed.length) + text.slice(pos - start), engine.lexical).relations;
  const ctes = [...text.matchAll(/(?:\bwith\s+(?:recursive\s+)?|\)\s*,\s*)(\w+)\s+as\s*\(/gi)].map((m) => m[1]);
  const wrong = written.find((r) => !r.schema && columnsOf(r.table).length === 0 && !ctes.includes(r.table) && nearest(r.table));
  if (wrong && typed) {
    const right = nearest(wrong.table)!;
    const bad = { from: start + wrong.from, to: start + wrong.from + wrong.table.length };
    const shift = bad.to <= from ? right.length - wrong.table.length : 0;
    const fixed = doc.slice(0, bad.from) + right + doc.slice(bad.to);
    const other = await today(new CompletionContext(EditorState.create({ doc: fixed, extensions: language }), pos + shift, context.explicit));
    const change: Piece[] = [{ text: wrong.table }, { text: " → ", role: "punctuation" }, tab(right)];
    const useful = (other?.options ?? []).filter((o) => o.type === "join" || (isColumn(o) && o.label.toLowerCase().startsWith(typed.toLowerCase())));
    const options = useful.map((o): SqlCompletion => {
      const insertion = o.type === "join" ? o.displayLabel! : o.label;
      const parts = o.type === "join" ? [change, ...splitJoin((o as SqlCompletion).row!.left, insertion)] : [change];
      return { ...o, info: () => previewOf(parts), apply: (view) => { const c = view.state.changes([{ from, to: wordEnd, insert: insertion }, { ...bad, insert: right }]); view.dispatch({ changes: c, selection: { anchor: c.mapPos(from, -1) + insertion.length }, userEvent: "input.complete" }); } };
    });
    return { from, filter: false, options: [
      { label: typed, type: "table", detail: `${wrong.table} no existe`, row: { left: [{ text: "Corregir a " }, tab(right)] }, apply: (view) => { const c = view.state.changes({ ...bad, insert: right }); view.dispatch({ changes: c, selection: { anchor: c.mapPos(pos, 1) }, userEvent: "input.complete" }); startCompletion(view); } } as SqlCompletion,
      ...options.sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0)).slice(0, 7),
    ] };
  }

  const result: CompletionResult | null = await base(context);
  let options: SqlCompletion[] = [...(result?.options ?? [])];
  const first = result?.from ?? from;
  const extra: SqlCompletion[] = [];

  // Columna sin FROM: con su tabla, que se escribe al elegirla.
  if (typed && at.position === "expression" && written.length === 0 && base === today && /\bselect\b/i.test(before) && !/\bfrom\b/i.test(text)) {
    for (const t of tables) for (const c of t.columns) {
      if (!c.name.toLowerCase().startsWith(typed.toLowerCase())) continue;
      const name = t.schema === "tienda" ? t.name : `${t.schema}.${t.name}`;
      extra.push({ label: c.name, displayLabel: `${c.name} FROM ${name}`, type: typeOf(t, c), boost: t.kind === "view" || t.schema !== "tienda" ? 5 : 10, row: { left: [col(c.name)], right: [kw("FROM"), gap, tab(name)] },
        apply: (view, _o, a, b) => { const end = doc.slice(0, stop).trimEnd().length; if (end <= b) { const all = `${c.name} FROM ${name}`; write(view, a, b, all, [], c.name.length); } else write(view, a, b, c.name, [{ from: end, insert: ` FROM ${name}` }]); } });
    }
  }
  // GROUP BY: de una vez lo que falta agrupar.
  if (/\bgroup\s+by\s+\w*$/i.test(before)) {
    const items = selectItems(text);
    const plain = items.filter((i) => !AGGREGATE.test(i)).map((i) => i.replace(/\s+as\s+\w+$/i, ""));
    if (plain.length > 0 && plain.length < items.length && (plain.length > 1 || !typed)) extra.push({ label: plain.join(", "), type: "column", boost: 60, detail: "las del SELECT", row: { left: list(plain) }, apply: (view, _o, a, b) => write(view, a, b, plain.join(", ")) });
    if (!typed) for (const name of plain) if (plain.length > 1) extra.push({ label: name, type: "column", row: { left: [col(name)] } });
  }
  // ORDER BY: los nombres puestos con AS.
  if (/\border\s+by\s+(?:[\w\s,.]*,\s*)?\w*$/i.test(before)) for (const item of selectItems(text)) {
    const [, expression, name] = /^([\s\S]+?)\s+as\s+(\w+)$/i.exec(item) ?? [];
    if (name) extra.push({ label: name, type: "column", boost: 40, detail: expression });
  }
  // Las CTE de la sentencia, como tablas.
  if (at.position === "relation-target") for (const name of ctes) if (typed) extra.push({ label: name, type: "table", boost: 30, detail: "WITH" });
  const cte = written.find((r) => ctes.includes(r.table));
  if (cte && typed && at.position === "expression") {
    const body = new RegExp(`\\b${cte.table}\\s+as\\s*\\(([\\s\\S]*?\\sfrom\\s)`, "i").exec(text)?.[1] ?? "";
    for (const item of selectItems(`${body} x`)) extra.push({ label: /(\w+)$/.exec(item)![1], type: "column", origin: cte.table, boost: 20 });
  }
  const seen = new Set(extra.map((o) => o.label));
  options = [...extra, ...options.filter((o) => !seen.has(o.label))];

  // UPDATE: las columnas de la tabla que se cambia.
  const updated = /^\s*update\s+(\w+)(?:\s+\w+)?\s+set\b/i.exec(before)?.[1];
  const place = catalogPosition(text, from - start, engine, at.position).position;
  const expression = at.position === "expression" || place === "expression" || !!updated;
  if (updated && typed) for (const t of tables) if (t.name === updated) for (const c of t.columns) extra.push({ label: c.name, type: typeOf(t, c), origin: t.name, detail: c.dataType });
  if (updated) options = [...extra, ...options.filter((o) => !isColumn(o))];

  // Palabras clave, tipos y funciones del motor: solo si empiezan por lo
  // escrito y caben ahi. Un nombre, si lo contiene o por sus iniciales.
  const lower = typed.toLowerCase();
  const names = at.qualified || !typed || context.explicit;
  options = options.filter((o) => {
    const label = o.label.toLowerCase();
    if (place === "relation" && !["table", "view", "materializedView", "schema", "join", "constant"].includes(o.type ?? "")) return false;
    if (o.type === "keyword" || o.type === "type" || o.type === "variable") return label.startsWith(lower) && (!expression || EXPRESSION_WORDS.has(o.label.toUpperCase())) && !(written.length === 0 && /^(WHERE|GROUP|ORDER|HAVING|LIMIT)$/i.test(o.label));
    if (o.type === "function") return label.startsWith(lower);
    return names || o.type === "join" || label.includes(lower) || label.split(/[_.]/).map((part) => part[0]).join("").startsWith(lower);
  });
  // NULL, TRUE y similares son palabras: sin el icono que les pone CodeMirror.
  options = options.map((o) => (o.type === "variable" ? { ...o, type: "keyword" } : o));
  // Las columnas, antes que las funciones y en el orden de su tabla; las de
  // la primera tabla escrita, primero.
  const order = new Map(written.flatMap((r, i) => columnsOf(r.table).flatMap((c, j): [string, string][] => { const key = `${i}${String(j).padStart(3, "0")}`; return [[`${r.alias ?? r.table}.${c.name}`, key], [`${r.table}:${c.name}`, key]]; })));
  options = options.map((o) => {
    // Tras la tabla del JOIN, lo que falta es su condicion.
    if (o.type === "join" && at.position === "relation-tail" && !o.label.startsWith("JOIN")) return { ...o, boost: (o.boost ?? 0) + 7 };
    if (o.label === "SELECT") return { ...o, boost: 20 };
    if (!isColumn(o) || o.label.includes(",")) return o;
    return { ...o, boost: (o.boost ?? 0) + 8, sortText: order.get(o.label) ?? order.get(`${o.origin}:${o.label}`) ?? o.label, detail: o.detail?.replace(/^enum.*/i, "enum") };
  });
  // Entre dos foreign keys, la fila dice la columna de la tabla nueva primero.
  options = options.map((o) => {
    const on = o.type === "join" && o.row?.right && /(\w+) ON (\w+)\.(\w+) = (\w+)\.(\w+)$/.exec(o.displayLabel ?? "");
    if (!on || on[3] === on[5]) return o;
    const [mine, other] = on[2] === on[1] ? [on[3], on[5]] : [on[5], on[3]];
    return { ...o, row: { ...o.row!, right: [kw("ON"), gap, col(mine), { text: " = ", role: "punctuation" }, col(other)] } };
  });
  // La palabra ya esta entera: no hay nada que completar.
  if (typed && !context.explicit && options.some((o) => o.label.toLowerCase() === typed.toLowerCase() && o.type !== "join")) return null;
  // Un JOIN sin claves que seguir lo dice.
  const last = written.at(-1);
  if (typed && last && options.some((o) => o.label === "JOIN") && !options.some((o) => o.type === "join")) options = options.map((o) => (o.label === "JOIN" ? { ...o, detail: `${last.table} no tiene foreign keys` } : o));

  const marked = marks.get(state.doc) ?? [];
  options = options.map((o) => {
    const next = { ...o };
    if (isColumn(o) && marked.length) next.info = () => previewOf([list(marked)]);
    // Se reemplaza la palabra entera, tambien lo que queda tras el cursor.
    if (wordEnd > pos) { const apply = o.apply; next.apply = typeof apply === "function" ? (view, option, a) => apply(view, option, a, wordEnd) : (view, _o, a) => write(view, a, wordEnd, o.label); }
    return next;
  });
  return options.length ? { from: first, options, getMatch: result?.getMatch } : null;
}

// El JOIN y su ON, cada uno en su parte: se corta antes del ON.
function splitJoin(head: Piece[], full: string): Piece[][] {
  const rest = full.slice(pieceText(head).length).trim();
  const pieces = rest.split(/(\W+)/).filter(Boolean).map((text, i, all): Piece => (/^(ON|USING|AND)$/.test(text) ? kw(text) : /^\W+$/.test(text) ? { text, role: "punctuation" } : all[i + 1]?.startsWith(".") ? { text, role: "qualifier" } : col(text)));
  return rest ? [head, pieces] : [head];
}
