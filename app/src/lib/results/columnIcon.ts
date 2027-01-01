import type { Component } from "svelte";
import { CalendarClock, Columns3, Hash, Type } from "@lucide/svelte";
import ForeignKeyIcon from "$lib/components/icons/ForeignKeyIcon.svelte";
import KeyIcon from "$lib/components/icons/KeyIcon.svelte";
import type { ColumnKind } from "./columnKind";

// El icono de una columna en el encabezado y en sus menus: una clave antes que
// su tipo.
const BY_KIND: Record<ColumnKind, Component<any>> = { number: Hash, date: CalendarClock, text: Type, other: Columns3 };

export function columnIcon(kind: ColumnKind, key: { isPrimaryKey: boolean; isForeignKey: boolean } | null | undefined): Component<any> {
  if (key?.isPrimaryKey) return KeyIcon;
  return key?.isForeignKey ? ForeignKeyIcon : BY_KIND[kind];
}
