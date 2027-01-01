// Varias columnas de una vez: Shift+Enter marca la elegida y deja la lista
// abierta; Enter escribe todas las marcadas, en el orden en que se marcaron.
// Las marcas duran lo que dura la lista.

import { completionStatus, currentCompletions, selectedCompletion } from "@codemirror/autocomplete";
import { Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, keymap, repositionTooltips, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { frameOf } from "$lib/editor/completionSpace";
import { previewOf, type SqlCompletion } from "$lib/editor/completionDisplay";

const setMarks = StateEffect.define<readonly string[]>();

// Como se escribe cada columna marcada (SqlCompletion.insert).
const marksField = StateField.define<readonly string[]>({
  create: () => [],
  update(marks, transaction) {
    for (const effect of transaction.effects) if (effect.is(setMarks)) return effect.value;
    return transaction.isUserEvent("input.complete") ? [] : marks;
  },
});

const insertOf = (option: SqlCompletion | null) => option?.insert;

function toggleMark(view: EditorView): boolean {
  if (completionStatus(view.state) !== "active") return false;
  const insert = insertOf(selectedCompletion(view.state));
  // Con la lista abierta, Shift+Enter nunca parte la linea.
  if (insert === undefined) return true;
  const marks = view.state.field(marksField);
  view.dispatch({ effects: setMarks.of(marks.includes(insert) ? marks.filter((mark) => mark !== insert) : [...marks, insert]) });
  return true;
}

// El alias o la tabla escritos antes del punto: `c.|`.
const QUALIFIER = /((?:[\w$]+|"[^"]+"|`[^`]+`|\[[^\]]+\])\s*\.\s*)?([\w$]*)$/;

// Los nombres, con el alias delante de cada uno si la lista salio tras `c.`.
function qualified(view: EditorView, marks: readonly string[]) {
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  const [, qualifier = "", word] = QUALIFIER.exec(line.text.slice(0, head - line.from))!;
  const rest = /^[\w$]*/.exec(line.text.slice(head - line.from))![0].length;
  const names = marks.map((mark) => qualifier.replace(/\s/g, "") + mark);
  return { from: head - word.length - qualifier.length, to: head + rest, names };
}

export function acceptMarked(view: EditorView): boolean {
  const marks = view.state.field(marksField, false);
  if (!marks?.length || completionStatus(view.state) !== "active") return false;
  const { from, to, names } = qualified(view, marks);
  const insert = names.join(", ");
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: "input.complete", scrollIntoView: true });
  return true;
}

const SUMMARY = "cm-completionMarks";
const NUMBER = "cm-completionMark";

// El numero de cada fila marcada y, abajo, lo que se va a escribir. CodeMirror
// pinta la lista y no la rehace al marcar: se anota sobre su DOM.
const painter = ViewPlugin.fromClass(
  class {
    update(update: ViewUpdate) {
      const marks = update.state.field(marksField);
      if (marks.length === 0 && update.startState.field(marksField).length === 0) return;
      if (marks.length > 0 && completionStatus(update.state) === null) {
        // Se cerro: no queda nada marcado. Fuera de esta actualizacion.
        const { view } = update;
        queueMicrotask(() => {
          if (view.dom.isConnected && completionStatus(view.state) === null) view.dispatch({ effects: setMarks.of([]) });
        });
        return;
      }
      update.view.requestMeasure({ key: this, read: () => null, write: (_measured, view) => this.paint(view) });
    }
    paint(view: EditorView) {
      const list = frameOf(view).querySelector(".cm-tooltip-autocomplete");
      if (!list) return;
      const marks = view.state.field(marksField);
      const options = currentCompletions(view.state);
      for (const row of list.querySelectorAll<HTMLElement>("li[role=option]")) {
        const insert = insertOf(options[Number(/\d+$/.exec(row.id)?.[0])]);
        const at = insert === undefined ? -1 : marks.indexOf(insert);
        let number = row.querySelector(`.${NUMBER}`);
        if (marks.length === 0) number?.remove();
        else {
          if (!number) {
            number = document.createElement("span");
            number.className = NUMBER;
            row.prepend(number);
          }
          number.textContent = at < 0 ? "" : String(at + 1);
        }
      }
      let summary = list.querySelector(`.${SUMMARY}`);
      if (marks.length === 0) summary?.remove();
      else {
        if (!summary) {
          summary = document.createElement("div");
          summary.className = SUMMARY;
          summary.setAttribute("role", "status");
          list.append(summary);
        }
        const { names } = qualified(view, marks);
        summary.replaceChildren(
          previewOf(names.map((name, index) => [{ text: name, role: "column" }, ...(index < names.length - 1 ? [{ text: ",", role: "punctuation" } as const] : [])])),
        );
      }
      repositionTooltips(view);
    }
  },
);

export const completionMarks: Extension = [
  marksField,
  painter,
  // Antes que el Enter de la lista, que tambien es lo primero.
  Prec.highest(keymap.of([{ key: "Enter", run: acceptMarked, shift: toggleMark }])),
];
