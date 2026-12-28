// El hueco de la barra de titulo donde viven las pestañas de consola: con un
// solo grupo en el editor suben alli; al dividirlo, cada grupo recupera su fila.
import { writable } from "svelte/store";

const slot = writable<HTMLElement | null>(null);

export function titleBarSlot(node: HTMLElement) {
  slot.set(node);
  return { destroy: () => slot.set(null) };
}

// Mueve el nodo a la barra de titulo mientras `enabled`. Debe ir sobre el unico
// hijo de un contenedor propio: Svelte recorre hermanos al desmontar un bloque.
export function inTitleBar(node: HTMLElement, enabled: boolean) {
  const home = node.parentElement!;
  let wanted = enabled;
  let target: HTMLElement | null = null;
  const place = () => {
    const next = wanted && target ? target : home;
    if (node.parentElement === next) return;
    next.appendChild(node);
    node.classList.toggle("in-title-bar", next !== home);
  };
  const stop = slot.subscribe((element) => {
    target = element;
    place();
  });
  return {
    update(next: boolean) {
      wanted = next;
      place();
    },
    destroy() {
      stop();
      node.remove();
    },
  };
}
