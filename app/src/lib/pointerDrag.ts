// Un arrastre que empieza en `pointerdown`. Termina al soltar y tambien cuando
// el soltar se pierde (captura perdida, ventana sin foco, un movimiento ya sin
// boton): si no, lo arrastrado sigue al puntero sin ningun clic.
export function pointerDrag(start: PointerEvent, handlers: { move: (event: PointerEvent) => void; end?: () => void }): void {
  const target = start.currentTarget as HTMLElement;
  const id = start.pointerId;
  target.setPointerCapture(id);

  function onMove(event: PointerEvent) {
    if (event.pointerId !== id) return;
    if (event.buttons === 0) finish();
    else handlers.move(event);
  }
  function onEnd(event: PointerEvent) {
    if (event.pointerId === id) finish();
  }
  function finish() {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onEnd, true);
    window.removeEventListener("pointercancel", onEnd, true);
    target.removeEventListener("lostpointercapture", onEnd);
    window.removeEventListener("blur", finish);
    handlers.end?.();
  }

  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onEnd, true);
  window.addEventListener("pointercancel", onEnd, true);
  target.addEventListener("lostpointercapture", onEnd);
  window.addEventListener("blur", finish);
}
