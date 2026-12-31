// Al cerrarse un dialogo modal el navegador devuelve el foco al editor sin su
// seleccion (WebKit deja el cursor al principio). Se suelta antes de abrirlo y
// se repone desde CodeMirror, que la conserva.

import { EditorView } from "@codemirror/view";

export function holdEditorFocus(): () => void {
  const active = document.activeElement?.closest<HTMLElement>(".cm-editor");
  const view = active ? EditorView.findFromDOM(active) : null;
  view?.contentDOM.blur();
  return () => view?.focus();
}
