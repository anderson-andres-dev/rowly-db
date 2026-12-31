import type { SortKey } from "$lib/types";

// Clic en el encabezado de una columna: ascendente -> descendente -> sin
// orden. Sin Shift, esa columna pasa a ser el unico criterio; con Shift se
// agrega (o cicla) como criterio adicional y los demas se conservan en su
// orden de prioridad.
// Con `direction` (el menu de la columna) se pide un sentido, no el siguiente;
// repetirlo quita el orden.
export type SortDirection = "ascending" | "descending";

export function nextSort(current: readonly SortKey[], column: number, additive: boolean, direction?: SortDirection): SortKey[] {
  const existing = current.find((key) => key.column === column);
  const asked = direction && { column, descending: direction === "descending" };
  const cycled: SortKey | null = asked
    ? existing?.descending === asked.descending
      ? null
      : asked
    : !existing
    ? { column, descending: false }
    : existing.descending
      ? null
      : { column, descending: true };
  if (!additive) return cycled ? [cycled] : [];
  if (!existing) return cycled ? [...current, cycled] : [...current];
  return cycled
    ? current.map((key) => (key.column === column ? cycled : key))
    : current.filter((key) => key.column !== column);
}
