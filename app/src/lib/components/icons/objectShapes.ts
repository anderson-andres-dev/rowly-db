import type { ExplorerIcon } from "$lib/connections/explorerTree";

// Los objetos de la base, dibujados para Rowly en una cuadricula de 16 con el
// trazo del resto de los iconos. `solid` es la pieza que los distingue y lleva
// un relleno suave. El autocompletado los repite como mascara en
// sqlEditorIcons.css; objectShapes.test.ts comprueba que sean los mismos.
export type ObjectKind = Exclude<ExplorerIcon, "pinned" | "columnPrimaryKey" | "primaryKey">;

export interface ObjectShape {
  line?: string;
  solid?: string;
}

const FRAME = "M3.25 2.75h9.5a1.5 1.5 0 0 1 1.5 1.5v7.5a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5v-7.5a1.5 1.5 0 0 1 1.5-1.5Z";
const CIRCLE = "M1.75 8a6.25 6.25 0 1 0 12.5 0a6.25 6.25 0 1 0-12.5 0Z";

export const OBJECT_SHAPES: Record<ObjectKind, ObjectShape> = {
  schema: { line: "M2.5 3.75a5.5 2 0 1 0 11 0a5.5 2 0 1 0-11 0ZM2.5 3.75v8.5c0 1.1 2.45 2 5.5 2s5.5-.9 5.5-2v-8.5M2.5 8c0 1.1 2.45 2 5.5 2s5.5-.9 5.5-2" },
  folder: { line: "M1.75 4.5A1.5 1.5 0 0 1 3.25 3h2.6l1.6 1.75h5.3a1.5 1.5 0 0 1 1.5 1.5v5.25a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5Z" },
  table: { line: `${FRAME}M1.75 6.25h12.5M1.75 9.75h12.5M6.25 6.25v7`, solid: "M1.75 6.25v-2a1.5 1.5 0 0 1 1.5-1.5h9.5a1.5 1.5 0 0 1 1.5 1.5v2Z" },
  view: { line: "M1.5 8S4 4 8 4 14.5 8 14.5 8 12 12 8 12 1.5 8 1.5 8Z", solid: "M6.25 8a1.75 1.75 0 1 0 3.5 0a1.75 1.75 0 1 0-3.5 0Z" },
  materializedView: { line: "M1.5 6.25S4 2.25 8 2.25 14.5 6.25 14.5 6.25 12 10.25 8 10.25 1.5 6.25 1.5 6.25ZM3.5 13.5h9", solid: "M6.25 6.25a1.75 1.75 0 1 0 3.5 0a1.75 1.75 0 1 0-3.5 0Z" },
  column: { line: FRAME, solid: "M6 2.75h4v10.5H6Z" },
  key: { line: "M8.1 8h6.15v2.6M11.4 8v2", solid: "M1.9 8a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0-6.2 0Z" },
  // Dos piezas enlazadas: se distingue de la llave tambien sin color.
  foreignKey: {
    line: "M2.75 2.25H6a1 1 0 0 1 1 1V5.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1V3.25a1 1 0 0 1 1-1ZM4.4 6.5v3a1.9 1.9 0 0 0 1.9 1.9H9",
    solid: "M10 9.25h3.25a1 1 0 0 1 1 1v2.25a1 1 0 0 1-1 1H10a1 1 0 0 1-1-1v-2.25a1 1 0 0 1 1-1Z",
  },
  index: {
    line: "M1.75 12.5a1.75 1.75 0 1 0 3.5 0a1.75 1.75 0 1 0-3.5 0ZM10.75 12.5a1.75 1.75 0 1 0 3.5 0a1.75 1.75 0 1 0-3.5 0ZM8 5.25V8M3.5 10.75V9.5A1.5 1.5 0 0 1 5 8h6a1.5 1.5 0 0 1 1.5 1.5v1.25",
    solid: "M6.25 3.5a1.75 1.75 0 1 0 3.5 0a1.75 1.75 0 1 0-3.5 0Z",
  },
  check: { line: `${CIRCLE}M5.25 8.2l1.9 1.9 3.6-4` },
  // Un evento que ejecuta codigo: el punto lleva al triangulo del procedimiento.
  trigger: { line: "M1.65 8a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0ZM4.85 8H8", solid: "M8 4.7v6.6a.5.5 0 0 0 .77.42l5.1-3.3a.5.5 0 0 0 0-.84l-5.1-3.3A.5.5 0 0 0 8 4.7Z" },
  procedure: { solid: "M4.5 3.1v9.8a.7.7 0 0 0 1.07.6l7.7-4.9a.7.7 0 0 0 0-1.2l-7.7-4.9a.7.7 0 0 0-1.07.6Z" },
  function: { line: "M11.6 2.9c-2.3-.6-3.3.5-3.6 2.4L7 10.8c-.3 1.8-1.3 2.9-3.4 2.3M5 6.9h5.6" },
  sequence: { line: "M1.75 13.25h4v-3.5h4v-3.5h4.5v-3.5" },
  event: { line: `${CIRCLE}M8 4.5V8l2.4 1.6` },
};
