import type { Component } from "svelte";
import { CalendarClock, Columns3, Hash, Key, Type } from "@lucide/svelte";
import type { ColumnKind } from "./columnKind";

// El icono de una columna en el encabezado y en sus menus: una clave antes que
// su tipo.
const BY_KIND: Record<ColumnKind, Component<any>> = { number: Hash, date: CalendarClock, text: Type, other: Columns3 };

export function columnIcon(kind: ColumnKind, isKey: boolean): Component<any> {
  return isKey ? Key : BY_KIND[kind];
}
