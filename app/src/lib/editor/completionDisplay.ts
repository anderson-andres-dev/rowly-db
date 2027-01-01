import type { Completion } from "@codemirror/autocomplete";

// Como se ve cada sugerencia: el icono, el nombre, de donde sale al lado y el
// tipo a la derecha (colores e iconos en sqlEditorIcons.css).

// De donde sale: el esquema de una tabla, la tabla de una columna.
export interface SqlCompletion extends Completion {
  origin?: string;
}

// Lo que no es un objeto de la base no lleva icono, solo su hueco.
const CLASSES: Record<string, string> = {
  keyword: "cm-completionKeyword",
  function: "cm-completionCall",
  procedure: "cm-completionCall",
};

export const completionDisplay = {
  optionClass: (completion: Completion) => CLASSES[completion.type ?? ""] ?? "",
  addToOptions: [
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
