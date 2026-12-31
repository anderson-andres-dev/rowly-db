// Lo comun de los dialogos que abre el agente: aparecen sin que el usuario los
// pida, mientras escribe en la terminal.
import { blocksHeldEnter } from "$lib/dialogKeys";

const SETTLE_MS = 600;

// Quien estaba escribiendo sigue un momento sin mirar: Enter, Espacio y Escape
// no contestan hasta que haya una pausa.
export function ignoresTyping(dialog: HTMLElement) {
  let typed = performance.now();
  function onkeydown(event: KeyboardEvent) {
    const answers = event.key === "Enter" || event.key === " " || event.key === "Escape";
    if (blocksHeldEnter(event) || (answers && performance.now() - typed < SETTLE_MS)) {
      typed = performance.now();
      event.preventDefault();
      event.stopPropagation();
    }
    if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) typed = performance.now();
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
