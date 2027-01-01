// Donde cabe la lista de sugerencias: nunca mas ancha que la consola, mas
// corta si la consola es baja, y por encima de lo que haya debajo. Con Ctrl
// sostenido se aparta para leer lo que tapa. Los estilos, en
// sqlEditorIcons.css ([data-narrow], [data-short] y [data-peek]).

import { completionStatus } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import { EditorView, tooltips, ViewPlugin, type ViewUpdate } from "@codemirror/view";

// Por debajo, solo el nombre: el tipo o las columnas de la derecha no caben.
const NARROW = 520;
// Por debajo, cuatro filas en vez de ocho.
const SHORT = 300;
// Lo que se sostiene Ctrl para que no sea el de un atajo.
const PEEK_DELAY_MS = 250;
// Aire bajo el cursor al desplazar. CodeMirror esconde la lista si el cursor
// queda en ese margen: en una consola baja tiene que encoger con ella.
const CURSOR_BOTTOM_MARGIN = 200;

export const cursorMargin = (height: number) => Math.min(CURSOR_BOTTOM_MARGIN, Math.round(height / 3));

// Lo que rodea al editor (.sql-editor): los estilos miran sus atributos.
export const frameOf = (view: EditorView): HTMLElement => view.dom.parentElement ?? view.dom;

const room = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      this.measure(view);
    }
    update(update: ViewUpdate) {
      if (update.geometryChanged) this.measure(update.view);
    }
    measure(view: EditorView) {
      view.requestMeasure({
        key: this,
        read: () => ({ width: view.dom.clientWidth, height: view.dom.clientHeight }),
        write: ({ width, height }) => {
          if (width === 0) return;
          const frame = frameOf(view);
          frame.style.setProperty("--editor-width", `${width}px`);
          frame.toggleAttribute("data-narrow", width < NARROW);
          frame.toggleAttribute("data-short", height < SHORT);
        },
      });
    }
  },
);

const peek = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | undefined;
    constructor(private readonly view: EditorView) {}
    hold() {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => frameOf(this.view).toggleAttribute("data-peek", completionStatus(this.view.state) === "active"), PEEK_DELAY_MS);
    }
    release() {
      clearTimeout(this.timer);
      frameOf(this.view).removeAttribute("data-peek");
    }
    destroy() {
      this.release();
    }
  },
  {
    eventObservers: {
      keydown(event) {
        if (event.key !== "Control") this.release();
        else if (!event.repeat) this.hold();
      },
      keyup() {
        this.release();
      },
      blur() {
        this.release();
      },
    },
  },
);

// Una capa fijada a la esquina de la ventana, dentro de `frame`: lo que se ubica
// en ella no lo recortan los mosaicos. La posicion fija de CodeMirror no sirve:
// al volver a medir, en WebKit la cambia por absoluta y la consola la corta.
function layerIn(frame: HTMLElement): HTMLElement {
  const layer = frame.ownerDocument.createElement("div");
  layer.className = "cm-tooltipLayer";
  // Sobre los margenes y paneles del editor (hasta 300).
  layer.style.cssText = "position:fixed;z-index:500;top:0;left:0;width:100vw;height:0";
  return frame.appendChild(layer);
}

// `frame`: el elemento donde se monta el editor.
export const completionSpace = (frame: HTMLElement): Extension => [
  // A lo ancho, la consola; a lo alto, la ventana.
  tooltips({
    position: "absolute",
    parent: layerIn(frame),
    tooltipSpace: (view) => {
      const { left, right } = view.dom.getBoundingClientRect();
      const { clientWidth, clientHeight } = view.dom.ownerDocument.documentElement;
      return { left: Math.max(0, left), right: Math.min(clientWidth, right), top: 0, bottom: clientHeight };
    },
  }),
  room,
  peek,
];
