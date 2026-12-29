import { StateEffect, StateField, type EditorState, type Extension, type Range, type Transaction } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { executionMarkerField, setExecutionMarker } from "$lib/editor/executionMarker";
import { statementContaining, statementNear, statementsIn } from "$lib/editor/statementIndex";
import { translate } from "$lib/i18n";

// Las sentencias que la cuadricula cambio al filtrar u ordenar: cada una con
// su texto original, para volver a el. El rango sigue a la sentencia si se
// escribe en otra parte; si se edita a mano deja de ser de la cuadricula y el
// original se olvida.
export interface Rewrite {
  from: number;
  to: number;
  // Lo que escribio el usuario.
  original: string;
  // La consulta sobre la que filtra la cuadricula.
  base: string;
}

const setRewrite = StateEffect.define<Rewrite>();
const forgetRewrite = StateEffect.define<{ from: number; to: number }>();

const overlaps = (a: { from: number; to: number }, b: { from: number; to: number }) => a.from < b.to && b.from < a.to;

function edited(transaction: Transaction, { from, to }: Rewrite): boolean {
  let touched = false;
  transaction.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    const appends = fromA === to && inserted.toString().trim() !== "" && inserted.sliceString(0, 1) !== ";";
    if ((fromA < to && toA > from) || appends) touched = true;
  });
  return touched;
}

export const rewritesField = StateField.define<readonly Rewrite[]>({
  create: () => [],
  update(rewrites, transaction) {
    if (transaction.docChanged && rewrites.length > 0) {
      rewrites = rewrites
        .filter((item) => !edited(transaction, item))
        .map((item) => ({ ...item, from: transaction.changes.mapPos(item.from, 1), to: transaction.changes.mapPos(item.to, -1) }));
    }
    for (const effect of transaction.effects) {
      if (!effect.is(setRewrite) && !effect.is(forgetRewrite)) continue;
      rewrites = rewrites.filter((item) => !overlaps(item, effect.value));
      if (effect.is(setRewrite)) rewrites = [...rewrites, effect.value];
    }
    return rewrites;
  },
});

// La sentencia sin su `;`: es lo que ejecuta la app y lo que se reemplaza.
export const bareStatement = (sql: string) => sql.trim().replace(/\s*;$/, "");

// Un documento enorme no se recorre entero por un filtro.
const SEARCHED_LENGTH = 1024 * 1024;

function find(state: EditorState, base: string): { from: number; to: number } | null {
  const known = state.field(rewritesField).find((item) => item.base === base);
  if (known) return known;
  const matches = (range: { from: number; to: number } | null) => {
    if (!range) return null;
    const text = state.sliceDoc(range.from, range.to);
    if (bareStatement(text) !== base) return null;
    const from = range.from + (text.length - text.trimStart().length);
    return { from, to: from + base.length };
  };
  const near = matches(state.field(executionMarkerField)) ?? matches(statementNear(state, state.selection.main.head));
  if (near || state.doc.length > SEARCHED_LENGTH) return near;
  for (const statement of statementsIn(state, 0, state.doc.length)) {
    const found = matches(statement);
    if (found) return found;
  }
  return null;
}

// Pone `text` donde esta la sentencia que ejecuto `base`. Con `next`, la
// cuadricula pasa a salir de esa otra consulta. false si la sentencia ya no
// esta (se edito, o se ejecuto con parametros).
export function writeStatement(view: EditorView, change: { base: string; text: string; next?: string; executionTimeMs?: number }): boolean {
  const { state } = view;
  const [base, text] = [bareStatement(change.base), bareStatement(change.text)];
  const next = change.next === undefined ? base : bareStatement(change.next);
  const range = find(state, base);
  if (!range) return false;
  const { from, to } = range;
  const known = state.field(rewritesField).find((item) => overlaps(item, range));
  const original = known?.original ?? state.sliceDoc(from, to);
  const at = { from, to: from + text.length };
  const marker = state.field(executionMarkerField);
  view.dispatch({
    changes: state.sliceDoc(from, to) === text ? undefined : { from, to, insert: text },
    effects: [
      text === original ? forgetRewrite.of(at) : setRewrite.of({ ...at, original, base: next }),
      ...(marker && !marker.parts && overlaps(marker, range) && change.executionTimeMs !== undefined
        ? [setExecutionMarker.of({ ...at, status: "success", executionTimeMs: change.executionTimeMs })]
        : []),
    ],
    userEvent: "input.rewrite",
  });
  return true;
}

// La reescrita en la que esta el cursor.
export function rewriteAt(state: EditorState, pos: number): Rewrite | null {
  // Sin reescrituras no hay que buscar la sentencia, que en un archivo enorme
  // obliga a leerlo hasta el cursor.
  if (state.field(rewritesField).length === 0) return null;
  const statement = statementContaining(state, pos);
  return (statement && state.field(rewritesField).find((item) => overlaps(item, statement))) ?? null;
}

// Las lineas que no estaban en el original.
export function changedLines(original: string, text: string): number[] {
  const line = (value: string) => value.trim().replace(/;$/, "");
  const before = original.split("\n").map(line);
  return text.split("\n").flatMap((value, index) => {
    const at = before.indexOf(line(value));
    if (at === -1) return [index];
    before.splice(at, 1);
    return [];
  });
}

const RESET_ICON =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';

class ResetWidget extends WidgetType {
  readonly label = translate("editor.reset");

  constructor(readonly reset: (view: EditorView) => void) {
    super();
  }

  eq(other: ResetWidget) {
    return other.label === this.label;
  }

  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-resetStatement";
    button.innerHTML = RESET_ICON;
    button.append(this.label);
    // Sin mover el cursor: el boton solo esta mientras la sentencia es la activa.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => this.reset(view));
    return button;
  }

  ignoreEvent() {
    return true;
  }
}

const changed = Decoration.line({ class: "cm-rewrittenLine" });

function decorationsOf(view: EditorView, reset: (view: EditorView) => void): DecorationSet {
  const { state } = view;
  const marks: Range<Decoration>[] = [];
  const active = rewriteAt(state, state.selection.main.head);
  for (const item of state.field(rewritesField)) {
    const first = state.doc.lineAt(item.from);
    for (const index of changedLines(item.original, state.sliceDoc(item.from, item.to))) {
      marks.push(changed.range(state.doc.line(first.number + index).from));
    }
    if (item === active) marks.push(Decoration.widget({ widget: new ResetWidget(reset), side: 2 }).range(first.to));
  }
  return Decoration.set(marks, true);
}

const theme = EditorView.baseTheme({
  ".cm-activeStatement": { position: "relative" },
  ".cm-rewrittenLine": {
    backgroundColor: "color-mix(in srgb, var(--accent) 11%, transparent)",
    boxShadow: "inset 2px 0 var(--accent)",
  },
  ".cm-resetStatement": {
    position: "absolute",
    top: "0",
    left: "calc(100% + 8px)",
    display: "inline-flex",
    height: "100%",
    alignItems: "center",
    gap: "5px",
    padding: "0 8px",
    border: "0",
    borderRadius: "6px",
    background: "var(--surface-elevated)",
    color: "var(--text-primary)",
    fontFamily: "var(--font-family)",
    fontSize: "0.75rem",
    whiteSpace: "nowrap",
    cursor: "pointer",
  },
  ".cm-resetStatement:hover": { background: "color-mix(in srgb, var(--accent) 18%, var(--surface-elevated))" },
});

export function statementRewrite(reset: (view: EditorView) => void): Extension {
  return [
    rewritesField,
    theme,
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;

        constructor(view: EditorView) {
          this.decorations = decorationsOf(view, reset);
        }

        update(update: ViewUpdate) {
          if (update.docChanged || update.selectionSet || update.startState.field(rewritesField) !== update.state.field(rewritesField)) {
            this.decorations = decorationsOf(update.view, reset);
          }
        }
      },
      { decorations: (plugin) => plugin.decorations },
    ),
  ];
}
