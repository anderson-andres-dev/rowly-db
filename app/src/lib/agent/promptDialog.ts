// Lo comun de los dialogos que abre el agente: aparecen sin que el usuario los
// pida, mientras escribe en la terminal.
import { blocksHeldEnter } from "$lib/dialogKeys";

const SETTLE_MS = 500;

// Las teclas que ya venian de camino no contestan: durante un momento, Enter,
// Espacio y Escape no hacen nada.
export function ignoresTyping(dialog: HTMLElement) {
  const opened = performance.now();
  function onkeydown(event: KeyboardEvent) {
    const answers = event.key === "Enter" || event.key === " " || event.key === "Escape";
    if (blocksHeldEnter(event) || (answers && performance.now() - opened < SETTLE_MS)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  dialog.addEventListener("keydown", onkeydown, true);
  return { destroy: () => dialog.removeEventListener("keydown", onkeydown, true) };
}

// El agente dejo de esperar (cancelo, vencio o se cerro).
export function closeOnAbort(dialog: HTMLDialogElement, signal: AbortSignal): () => void {
  const close = () => dialog.close();
  if (signal.aborted) close();
  signal.addEventListener("abort", close);
  return () => signal.removeEventListener("abort", close);
}
