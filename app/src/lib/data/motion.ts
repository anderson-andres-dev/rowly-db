// Como se cuenta un cambio de la grilla: lo decide lo que cambio, nunca lo que
// el agente dice que hizo. Sin estado.
import type { Transition } from "./transition";

//   rows:    las filas que siguen viajan a su sitio (filtrar, ordenar)
//   columns: las columnas viajan (mover, agregar, quitar)
//   reload:  casi todo es otro; moverlo no diria nada
//   none:    todo sigue donde estaba
export type Motion = "rows" | "columns" | "reload" | "none";

// Menos continuidad que esta entre lo que se ve, y seguir filas con la vista
// ya no explica nada.
const CONTINUITY = 0.5;

const still = (from: readonly number[]) => from.every((was, index) => was === index);

export function motionOf(change: Transition, visibleRows: number): Motion {
  const columns = change.removedColumns.length > 0 || !still(change.colFrom);
  if (change.removedRows.length === 0 && still(change.rowFrom)) return columns ? "columns" : "none";
  const shown = change.rowFrom.slice(0, visibleRows);
  if (shown.length === 0) return "rows";
  if (shown.filter((was) => was >= 0).length < shown.length * CONTINUITY) return "reload";
  // Filas y columnas cambiando de orden a la vez no se siguen.
  return outOfOrder(change.colFrom).size > 0 ? "reload" : "rows";
}

// Lo que de verdad cambio de lugar: el resto solo se corrio para hacer sitio.
// Es lo que queda fuera de la secuencia creciente mas larga.
export function outOfOrder(from: readonly number[]): Set<number> {
  const kept = from.flatMap((was, index) => (was >= 0 ? [index] : []));
  const tails: number[] = [];
  const previous = new Map<number, number>();
  for (const index of kept) {
    let at = tails.findIndex((tail) => from[tail] >= from[index]);
    if (at < 0) at = tails.length;
    if (at > 0) previous.set(index, tails[at - 1]);
    tails[at] = index;
  }
  const moved = new Set(kept);
  for (let index = tails.at(-1); index !== undefined; index = previous.get(index)) moved.delete(index);
  return moved;
}
