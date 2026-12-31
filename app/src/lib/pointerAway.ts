// Lo que se abre con el puntero encima se cierra cuando el puntero se va de la
// app o la ventana pierde el foco: en esos casos el `pointerleave` de su dueño
// puede no llegar nunca y quedaria a la vista.
type Listener = () => void;

const listeners = new Set<Listener>();
let listening = false;

function away() {
  for (const listener of [...listeners]) listener();
}

export function onPointerAway(listener: Listener): () => void {
  if (!listening && typeof window !== "undefined") {
    listening = true;
    window.addEventListener("blur", away);
    document.documentElement.addEventListener("pointerleave", away);
  }
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
