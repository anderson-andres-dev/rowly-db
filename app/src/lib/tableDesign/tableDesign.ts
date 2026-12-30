import { invoke, backendText, type BackendMessage } from "$lib/backend";
import { toWire, type TableDraft, type WireDraft } from "./draft";

// La unica puerta al diseñador del backend: las reglas de cada motor y el SQL
// viven alli (crates/engine, table_design).

export interface DesignRules {
  types: string[];
  autoNumber: string;
  actions: string[];
  collations: string[];
  storageEngines: string[];
  // Las columnas que ya existen se pueden mover.
  reorder: boolean;
  // Si no, un fallo a mitad deja aplicado lo anterior.
  transactional: boolean;
}

export interface ReferenceKey {
  schema: string;
  table: string;
  columns: { name: string; dataType: string }[];
}

export interface ColumnOptions {
  autoNumber: boolean;
  unsigned: boolean;
  collate: boolean;
  onUpdateTimestamp: boolean;
  primaryKey: boolean;
  index: boolean;
  expressions: string[];
  // Posiciones en `keys`.
  references: number[];
}

export interface DesignProblem {
  message: string;
  column: number | null;
  foreignKey: number | null;
  index: number | null;
}

export interface Design {
  rules: DesignRules;
  keys: ReferenceKey[];
  columns: ColumnOptions[];
  problems: DesignProblem[];
  statements: string[];
}

type WireDesign = Omit<Design, "problems"> & { problems: (Omit<DesignProblem, "message"> & { message: BackendMessage })[] };

// La tabla que se va a modificar.
export const loadTable = (connection: number | null, schema: string, table: string) =>
  invoke<WireDraft>("load_table_design", { connection, schema, table });

export async function designTable(connection: number | null, draft: TableDraft, original: WireDraft | null): Promise<Design> {
  const design = await invoke<WireDesign>("design_table", { connection, draft: toWire(draft), original });
  return { ...design, problems: design.problems.map((problem) => ({ ...problem, message: backendText(problem.message) })) };
}

export interface ApplyError {
  statementIndex: number | null;
  message: string;
  code: string | null;
}

// Crea la tabla o aplica sus cambios. `confirmed`: el usuario los confirmo en
// la revision.
export async function applyTable(connection: number | null, draft: TableDraft, original: WireDraft | null, confirmed: boolean): Promise<void> {
  await invoke("apply_table_design", { connection, draft: toWire(draft), original, confirmed });
}
