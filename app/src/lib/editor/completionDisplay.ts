import type { Completion } from "@codemirror/autocomplete";
import type { Piece } from "$lib/editor/joinConditions";
import { SYNTAX_CLASSES } from "$lib/theming/syntaxStyles";

// Como se ve cada sugerencia: el icono, el nombre, de donde sale al lado y el
// tipo a la derecha (colores e iconos en sqlEditorIcons.css).

// Un nombre de varias partes, cada una con su color: `d.venta_id`, o un JOIN
// (con que tabla y, a la derecha, por que columnas).
export interface PaintedRow {
  left: Piece[];
  right?: Piece[];
}

// De donde sale: el esquema de una tabla, la tabla de una columna.
export interface SqlCompletion extends Completion {
  origin?: string;
  row?: PaintedRow;
  // Una columna: como se escribe. Solo estas se pueden marcar
  // (editor/completionMarks.ts).
  insert?: string;
  // Los valores de una columna ENUM, como van entre comillas.
  values?: string[];
}

// Lo que no es un objeto de la base no lleva icono, solo su hueco.
const CLASSES: Record<string, string> = {
  keyword: "cm-completionKeyword",
  function: "cm-completionCall",
  procedure: "cm-completionCall",
};

// `matched`: pares desde, hasta de lo que coincide con lo escrito.
function paint(pieces: readonly Piece[], matched: readonly number[] = []): HTMLElement {
  const line = document.createElement("span");
  let from = 0;
  for (const { text, role } of pieces) {
    const piece = line.appendChild(document.createElement("span"));
    if (role) piece.className = SYNTAX_CLASSES[role];
    let done = 0;
    for (let i = 0; i < matched.length; i += 2) {
      const start = Math.max(matched[i] - from, done);
      const end = Math.min(matched[i + 1] - from, text.length);
      if (end <= start) continue;
      piece.append(text.slice(done, start));
      const mark = piece.appendChild(document.createElement("span"));
      mark.className = "cm-completionMatchedText";
      mark.textContent = text.slice(start, end);
      done = end;
    }
    piece.append(text.slice(done));
    from += text.length;
  }
  return line;
}

// El SQL entero de la opcion elegida, en una linea; cada parte se mantiene
// junta si hay que partirla.
export function previewOf(parts: readonly Piece[][]): HTMLElement {
  const preview = document.createElement("div");
  preview.className = "cm-completionPreview";
  preview.append(...parts.map((part) => paint(part)));
  return preview;
}

export const completionDisplay = {
  optionClass: (completion: SqlCompletion) => [CLASSES[completion.type ?? ""], completion.row && "cm-completionPainted"].filter(Boolean).join(" "),
  addToOptions: [
    {
      // En el lugar del nombre (50). CodeMirror pasa lo que coincide como
      // cuarto argumento, igual que a su propio nombre.
      position: 50,
      render(completion: SqlCompletion, _state: unknown, _view: unknown, matched: readonly number[] = []) {
        if (!completion.row) return null;
        const { left, right } = completion.row;
        const row = document.createElement("span");
        row.className = "cm-completionRow";
        // La fila pide el ancho del SQL entero, que se lee abajo en una linea.
        if (right) row.style.width = `${(completion.displayLabel ?? "").length + 1}ch`;
        row.append(paint(left, matched));
        if (right) row.append(paint(right));
        return row;
      },
    },
    {
      // Entre el nombre (50) y el detalle (80).
      position: 60,
      render(completion: SqlCompletion) {
        if (!completion.origin) return null;
        const origin = document.createElement("span");
        origin.className = "cm-completionOrigin";
        origin.textContent = completion.origin;
        return origin;
      },
    },
  ],
};
