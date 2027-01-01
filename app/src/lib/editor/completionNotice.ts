// Por que no salen tablas: todavia se leen, o no se pudo. Una linea en el
// lugar de la lista mientras se escribe el nombre de una tabla; al llegar, la
// lista aparece sola.

import { startCompletion } from "@codemirror/autocomplete";
import { Facet, Prec, StateField, type EditorState, type Extension, type Transaction } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import { classifyContext } from "$lib/editor/context";
import { sqlLexical, statementTextAt } from "$lib/editor/statementIndex";
import { translate } from "$lib/i18n";

export interface CatalogStatus {
  state: "ready" | "loading" | "failed";
  retry?: () => void;
}

const READY: CatalogStatus = { state: "ready" };

export const catalogStatus = Facet.define<CatalogStatus, CatalogStatus>({ combine: (values) => values[0] ?? READY });

function element(tag: string, className: string, text = ""): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function notice(state: "loading" | "failed"): HTMLElement {
  const dom = element("div", "cm-completionNotice");
  dom.setAttribute("role", "status");
  dom.append(
    element("span", `cm-completionNotice-${state}`),
    element("span", "", translate(state === "loading" ? "editor.completion.loadingTables" : "editor.completion.tablesFailed")),
  );
  if (state === "failed") dom.append(element("kbd", "", translate("editor.completion.retryKey")), element("span", "", translate("editor.completion.retry")));
  return dom;
}

function tooltipAt(state: EditorState): Tooltip | null {
  const { state: status } = state.facet(catalogStatus);
  if (status === "ready") return null;
  const { text, offset } = statementTextAt(state, state.selection.main.head);
  const at = classifyContext(text, offset, state.facet(sqlLexical));
  if (at.lexical !== "code" || at.position !== "relation-target" || at.activeWord.text === "") return null;
  return { pos: state.selection.main.head - (offset - at.activeWord.from), create: () => ({ dom: notice(status) }) };
}

function next(value: Tooltip | null, transaction: Transaction): Tooltip | null {
  const { state, startState } = transaction;
  if (transaction.docChanged) return transaction.isUserEvent("input.type") || (value && transaction.isUserEvent("delete")) ? tooltipAt(state) : null;
  if (!value) return null;
  if (transaction.selection) return null;
  return state.facet(catalogStatus).state === startState.facet(catalogStatus).state ? value : tooltipAt(state);
}

const noticeField = StateField.define<Tooltip | null>({
  create: () => null,
  update: next,
  provide: (field) => showTooltip.from(field),
});

export const completionNotice: Extension = [
  noticeField,
  EditorView.updateListener.of(({ state, startState, view }) => {
    const waited = startState.field(noticeField) && !state.field(noticeField);
    if (waited && state.facet(catalogStatus).state === "ready" && startState.facet(catalogStatus).state !== "ready") startCompletion(view);
  }),
  Prec.highest(
    keymap.of([
      {
        key: "Ctrl-Space",
        run(view) {
          const { state, retry } = view.state.facet(catalogStatus);
          if (state !== "failed" || !retry || !(view.state.field(noticeField) ?? tooltipAt(view.state))) return false;
          retry();
          return true;
        },
      },
    ]),
  ),
];
