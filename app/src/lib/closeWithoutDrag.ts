// Un clic en la zona de arrastre con algo flotante abierto solo lo cierra: si su
// mousedown llegara a Tauri, moveria la ventana en el mismo gesto.
export function closeWithoutDrag(event: PointerEvent): void {
  if (!(event.target instanceof Element) || !event.target.closest("[data-tauri-drag-region]")) return;
  const swallow = (mouse: MouseEvent) => {
    mouse.stopPropagation();
    mouse.preventDefault();
  };
  window.addEventListener("mousedown", swallow, { capture: true, once: true });
  window.addEventListener("pointerup", () => window.removeEventListener("mousedown", swallow, true), { capture: true, once: true });
}
