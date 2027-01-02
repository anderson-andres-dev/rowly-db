// La tecla Menu y Shift+F10 abren, en toda la app, el mismo menu que el clic
// derecho sobre lo que tiene el foco. El WebView solo las traduce en algunos
// elementos, asi que lo hace la app: un unico evento `contextmenu`, bajo el
// elemento o bajo el cursor del texto.

const OWN = "input, textarea, select, [data-terminal], [role='menu']";

const isMenuKey = (event: KeyboardEvent) =>
  event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey);

function placeOf(target: Element): { x: number; y: number } {
  if (target.matches("[contenteditable='true']")) {
    const selection = window.getSelection();
    const caret = selection?.rangeCount ? selection.getRangeAt(0).getClientRects()[0] : undefined;
    if (caret) return { x: caret.left, y: caret.bottom };
  }
  const box = target.getBoundingClientRect();
  return { x: box.left + Math.min(24, box.width / 2), y: box.bottom - 1 };
}

export function installMenuKey(): () => void {
  // El que el sistema manda por la misma tecla, al bajarla o al soltarla,
  // cerraria el menu recien abierto.
  let handled = false;
  let release: ReturnType<typeof setTimeout> | undefined;

  // En burbuja: la cuadricula tiene el suyo por celda.
  function onKeydown(event: KeyboardEvent) {
    if (!isMenuKey(event) || event.defaultPrevented) return;
    const target = document.activeElement;
    if (!target || target === document.body || target.closest(OWN)) return;
    event.preventDefault();
    if (event.repeat) return;
    handled = true;
    clearTimeout(release);
    const { x, y } = placeOf(target);
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }

  function onKeyup(event: KeyboardEvent) {
    if (!handled || (event.key !== "ContextMenu" && event.key !== "F10")) return;
    release = setTimeout(() => (handled = false), 50);
  }

  function onNative(event: Event) {
    if (!handled || !event.isTrusted) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  // Con el raton no hay tecla de por medio.
  const onPointer = () => (handled = false);

  window.addEventListener("keydown", onKeydown);
  window.addEventListener("keyup", onKeyup, true);
  window.addEventListener("contextmenu", onNative, true);
  window.addEventListener("pointerdown", onPointer, true);
  return () => {
    clearTimeout(release);
    window.removeEventListener("keydown", onKeydown);
    window.removeEventListener("keyup", onKeyup, true);
    window.removeEventListener("contextmenu", onNative, true);
    window.removeEventListener("pointerdown", onPointer, true);
  };
}
