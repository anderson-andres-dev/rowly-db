// Renombrar, duplicar, vaciar y eliminar desde el explorador. Que se ejecuta y
// que se pierde lo decide el backend; aqui, que se ofrece para cada objeto.
import { codeOf, type ExplorerNode } from "$lib/connections/explorerTree";
import { invoke, type BackendMessage } from "$lib/backend";
import type { SqlProfile } from "$lib/engines/types";
import type { Translate } from "$lib/i18n";
import type { ObjectRef, SchemaObjects } from "$lib/types";

export type TargetKind = ObjectRef["kind"] | "table";
// Un objeto del arbol: los que tienen codigo y las tablas.
export type ObjectTarget = Omit<ObjectRef, "kind"> & { kind: TargetKind };

export type ActionKind = "rename" | "duplicate" | "truncate" | "drop";
export type ObjectAction =
  | { action: "rename"; to: string }
  | { action: "duplicate"; to: string; rows: boolean }
  | { action: "truncate" }
  | { action: "drop" };

export interface ActionPlan {
  statements: string[];
  // null: el servidor no lo sabe.
  rows: number | null;
  precision: "exact" | "estimated" | "atLeast";
  // Lo que la usa: el servidor se niega.
  usedBy: string[];
  // Lo que dejaria de funcionar sin que el servidor avise.
  breaks: string[];
  // Las particiones que van con ella.
  includes: string[];
  grantsUnknown: boolean;
}

export type ActionOutcome =
  | { status: "applied"; warning: BackendMessage | null }
  | { status: "changed"; plan: ActionPlan }
  | { status: "failed"; message: BackendMessage; unsure: boolean };

export const reviewAction = (connection: number | null, object: ObjectTarget, action: ObjectAction) =>
  invoke<ActionPlan>("review_object_action", { connection, object, action });

// `statements`: las revisadas. Solo se llega aqui con la decision ya tomada.
export const applyAction = (connection: number | null, object: ObjectTarget, action: ObjectAction, statements: string[]) =>
  invoke<ActionOutcome>("apply_object_action", { connection, object, action, statements, confirmed: true });

// El objeto de una fila del arbol, si es de los que tienen acciones.
export function targetOfNode(node: ExplorerNode): ObjectTarget | null {
  if (node.relation && node.icon === "table") return { kind: "table", ...node.relation, arguments: "", table: "" };
  return codeOf(node);
}

export function actionsFor(kind: TargetKind, engine: SqlProfile | null): ActionKind[] {
  if (kind === "table") return ["rename", "duplicate", "truncate", "drop"];
  const relation = kind === "view" || kind === "materializedView";
  return relation || engine?.renamesRoutines ? ["rename", "drop"] : ["drop"];
}

export const sameTarget = (a: ObjectTarget, b: ObjectTarget) =>
  a.kind === b.kind && a.schema === b.schema && a.name === b.name && a.table === b.table && a.arguments === b.arguments;

// Tablas, vistas y secuencias comparten nombres; una rutina admite el mismo
// con otros parametros, y eso lo dice el servidor.
export function takenNames(objects: SchemaObjects | undefined, kind: TargetKind): Set<string> {
  if (!objects || kind === "procedure" || kind === "function" || kind === "trigger") return new Set();
  return new Set([...objects.tables.map((table) => table.name), ...objects.sequences.map((sequence) => sequence.name)]);
}

// clientes_copia, y si ya esta, clientes_copia2.
export function copyName(name: string, suffix: string, taken: ReadonlySet<string>): string {
  const base = `${name}_${suffix}`;
  for (let at = 1; ; at++) {
    const candidate = at === 1 ? base : `${base}${at}`;
    if (!taken.has(candidate)) return candidate;
  }
}

// «activos» y «totales»; con mas de tres, los primeros y cuantos faltan.
export function someNames(names: string[], text: Translate, language: string): string {
  const shown = names.slice(0, 3).map((name) => text("actions.quoted", { name }));
  return names.length > 3 ? `${shown.join(", ")} +${names.length - 3}` : new Intl.ListFormat(language, { type: "conjunction" }).format(shown);
}
