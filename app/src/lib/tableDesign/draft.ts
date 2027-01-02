import type { ColumnOptions, ReferenceKey } from "./tableDesign";

// El borrador de una tabla y lo que se hace con el. Sin reglas de ningun
// motor: que admite cada columna llega del backend (ColumnOptions). Las
// relaciones y los indexes guardan el id de la columna, no su nombre, para
// que renombrarla no los rompa.

export type DefaultKind = "none" | "null" | "literal" | "expression";

export interface DraftColumn {
  id: number;
  name: string;
  dataType: string;
  notNull: boolean;
  primaryKey: boolean;
  autoNumber: boolean;
  unsigned: boolean;
  default: { kind: DefaultKind; value: string };
  comment: string;
  collation: string;
  onUpdateTimestamp: boolean;
  // Como se llama en el servidor; vacio en una nueva.
  origin: string;
  defaultSql: string;
  // El formulario no sabe volver a escribirla: solo se quita.
  locked: boolean;
}

export interface DraftForeignKey {
  columns: (number | null)[];
  refSchema: string;
  refTable: string;
  refColumns: string[];
  onDelete: string;
  onUpdate: string;
  name: string;
  origin: string;
  locked: boolean;
}

export interface DraftIndex {
  name: string;
  columns: number[];
  unique: boolean;
  origin: string;
  locked: boolean;
  constraint: boolean;
}

export interface TableDraft {
  schema: string;
  name: string;
  comment: string;
  storageEngine: string;
  collation: string;
  columns: DraftColumn[];
  foreignKeys: DraftForeignKey[];
  indexes: DraftIndex[];
  origin: string;
  primaryKeyName: string;
  nextId: number;
}

function column(id: number, patch: Partial<DraftColumn> = {}): DraftColumn {
  return {
    id,
    name: "",
    dataType: "varchar(100)",
    notNull: false,
    primaryKey: false,
    autoNumber: false,
    unsigned: false,
    default: { kind: "none", value: "" },
    comment: "",
    collation: "",
    onUpdateTimestamp: false,
    origin: "",
    defaultSql: "",
    locked: false,
    ...patch,
  };
}

// Una tabla nueva empieza con su clave.
export function newDraft(schema: string): TableDraft {
  return {
    schema,
    name: "",
    comment: "",
    storageEngine: "",
    collation: "",
    columns: [column(1, { name: "id", dataType: "bigint", primaryKey: true, notNull: true, autoNumber: true })],
    foreignKeys: [],
    indexes: [],
    origin: "",
    primaryKeyName: "",
    nextId: 2,
  };
}

export const columnById = (draft: TableDraft, id: number | null) => draft.columns.find((item) => item.id === id);

export function addColumn(draft: TableDraft): number {
  const id = draft.nextId++;
  draft.columns.push(column(id));
  return id;
}

// Lo que dependia de la columna se va con ella.
export function removeColumn(draft: TableDraft, id: number): void {
  draft.columns = draft.columns.filter((item) => item.id !== id);
  draft.foreignKeys = draft.foreignKeys.filter((key) => !key.columns.includes(id));
  // Se va el index que se queda sin columnas por esta (no el de expresion,
  // que nunca las tuvo).
  draft.indexes = draft.indexes
    .filter((index) => !(index.columns.length === 1 && index.columns[0] === id))
    .map((index) => ({ ...index, columns: index.columns.filter((item) => item !== id) }));
}

export function moveColumn(draft: TableDraft, id: number, delta: number): void {
  const from = draft.columns.findIndex((item) => item.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= draft.columns.length) return;
  draft.columns.splice(to, 0, ...draft.columns.splice(from, 1));
}

export function setNotNull(item: DraftColumn, on: boolean): void {
  item.notNull = on;
  if (on && item.default.kind === "null") item.default = { kind: "none", value: "" };
}

// Autoincremental: NOT NULL y sin DEFAULT.
export function setAutoNumber(item: DraftColumn, on: boolean): void {
  item.autoNumber = on;
  if (!on) return;
  setNotNull(item, true);
  item.default = { kind: "none", value: "" };
}

export function setPrimaryKey(item: DraftColumn, on: boolean): void {
  item.primaryKey = on;
  if (on) setNotNull(item, true);
}

// Al cambiar de tipo, suelta lo que el nuevo no admite. Devuelve si cambio. Una
// columna que conserva el tipo del servidor no se toca.
export function fitColumns(draft: TableDraft, options: readonly ColumnOptions[], original?: WireDraft): boolean {
  let changed = false;
  draft.columns.forEach((item, at) => {
    const allowed = options[at];
    if (!allowed || original?.columns.some((old) => old.origin === item.origin && old.dataType === item.dataType)) return;
    for (const flag of ["autoNumber", "unsigned", "onUpdateTimestamp"] as const) {
      if (item[flag] && !allowed[flag]) {
        item[flag] = false;
        changed = true;
      }
    }
    if (item.collation && !allowed.collate) {
      item.collation = "";
      changed = true;
    }
  });
  return changed;
}

// La columna copia el tipo que referencia.
function adopt(item: DraftColumn, dataType: string): void {
  item.unsigned = /\sunsigned$/i.test(dataType);
  item.dataType = dataType.replace(/\sunsigned$/i, "");
}

// Las parejas de una foreign key: la clave completa. La columna de partida va
// con la primera de su mismo nombre (o la primera); las demas se buscan por
// nombre.
export function relate(draft: TableDraft, key: ReferenceKey, from: number | null, actions: readonly string[]): DraftForeignKey {
  const start = columnById(draft, from);
  const mine = key.columns.find((item) => item.name === start?.name) ?? key.columns[0];
  const columns = key.columns.map((target) => {
    if (target === mine && start) {
      adopt(start, target.dataType);
      return start.id;
    }
    return draft.columns.find((item) => item.name === target.name && item.id !== from)?.id ?? null;
  });
  return {
    columns,
    refSchema: key.schema,
    refTable: key.table,
    refColumns: key.columns.map((item) => item.name),
    name: "",
    origin: "",
    locked: false,
    onDelete: actions[0] ?? "",
    onUpdate: actions[0] ?? "",
  };
}

export const emptyForeignKey = (from: number | null, actions: readonly string[]): DraftForeignKey => ({
  columns: [from],
  refSchema: "",
  refTable: "",
  refColumns: [""],
  name: "",
  origin: "",
  locked: false,
  onDelete: actions[0] ?? "",
  onUpdate: actions[0] ?? "",
});

export const newIndex = (): DraftIndex => ({ name: "", columns: [], unique: false, origin: "", locked: false, constraint: false });

export const foreignKeyName = (draft: TableDraft, key: DraftForeignKey) =>
  key.name ||
  `fk_${draft.name || "tabla"}_${key.columns.map((id) => columnById(draft, id)?.name ?? "").join("_")}`;

// Marcar o desmarcar una columna de un index; el orden es el de marcado. El
// primer nombre se propone solo.
export function toggleIndexColumn(draft: TableDraft, index: DraftIndex, id: number): void {
  index.columns = index.columns.includes(id) ? index.columns.filter((item) => item !== id) : [...index.columns, id];
  if (!index.name && index.columns.length) index.name = `ix_${draft.name || "tabla"}_${columnById(draft, index.columns[0])?.name ?? ""}`;
}

// Como lo lee el backend: nombres en vez de ids.
export function toWire(draft: TableDraft) {
  const name = (id: number | null) => columnById(draft, id)?.name ?? "";
  const { nextId: _, ...table } = draft;
  return {
    ...table,
    columns: draft.columns.map(({ id: _id, default: value, ...item }) => ({
      ...item,
      default: value.kind === "literal" || value.kind === "expression" ? value : { kind: value.kind },
    })),
    foreignKeys: draft.foreignKeys.map((key) => ({ ...key, columns: key.columns.map(name) })),
    indexes: draft.indexes.map((index) => ({ ...index, columns: index.columns.map(name) })),
  };
}

export type WireDraft = ReturnType<typeof toWire>;

// La tabla del servidor, lista para editar.
export function fromWire(table: WireDraft): TableDraft {
  const columns = table.columns.map((item, at) => ({
    ...item,
    id: at + 1,
    default: { kind: item.default.kind, value: "value" in item.default ? item.default.value : "" },
  }));
  const id = (name: string) => columns.find((item) => item.name === name)?.id;
  return {
    ...table,
    columns,
    foreignKeys: table.foreignKeys.map((key) => ({ ...key, columns: key.columns.map((name) => id(name) ?? null) })),
    indexes: table.indexes.map((index) => ({ ...index, columns: index.columns.map(id).filter((item) => item !== undefined) })),
    nextId: columns.length + 1,
  };
}

// Devuelve una columna quitada a su sitio, con las keys e indexes que la
// usaban y ya tienen todas sus columnas.
export function recoverColumn(draft: TableDraft, original: TableDraft, id: number): void {
  const found = columnById(original, id);
  if (!found || columnById(draft, id)) return;
  const before = original.columns.slice(0, original.columns.indexOf(found)).filter((item) => columnById(draft, item.id)).length;
  draft.columns.splice(before, 0, structuredClone(found));
  const whole = (columns: (number | null)[]) => columns.includes(id) && columns.every((item) => columnById(draft, item));
  draft.foreignKeys.push(...original.foreignKeys.filter((key) => whole(key.columns) && !draft.foreignKeys.some((other) => other.origin === key.origin)).map((key) => structuredClone(key)));
  for (const index of original.indexes.filter((item) => whole(item.columns))) {
    const at = draft.indexes.findIndex((other) => other.origin === index.origin);
    if (at >= 0) draft.indexes[at] = structuredClone(index);
    else draft.indexes.push(structuredClone(index));
  }
}

export interface Change {
  tone: "add" | "edit" | "del";
  // Con las palabras del SQL: no se traducen.
  text: string;
}

// Las columnas que se quedaron pero cambiaron de sitio entre si.
function movedColumns(original: WireDraft, now: WireDraft): Set<string> {
  const kept = now.columns.map((item) => item.origin).filter((origin) => origin && original.columns.some((old) => old.origin === origin));
  const before = original.columns.map((item) => item.origin).filter((origin) => kept.includes(origin));
  // La serie comun mas larga es la que no se movio.
  const length = kept.map(() => new Array<number>(before.length + 1).fill(0));
  const at = (i: number, j: number) => (i < kept.length ? length[i][j] : 0);
  for (let i = kept.length - 1; i >= 0; i--) {
    for (let j = before.length - 1; j >= 0; j--) length[i][j] = kept[i] === before[j] ? 1 + at(i + 1, j + 1) : Math.max(at(i + 1, j), length[i][j + 1]);
  }
  const moved = new Set<string>(kept);
  for (let i = 0, j = 0; i < kept.length && j < before.length; ) {
    if (kept[i] === before[j]) {
      moved.delete(kept[i]);
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return moved;
}

// Que cambia entre la tabla del servidor (ninguna si es nueva) y el borrador.
export function changes(original: WireDraft | null, now: WireDraft): Change[] {
  const out: Change[] = [];
  const add = (text: string) => out.push({ tone: "add", text });
  const edit = (text: string) => out.push({ tone: "edit", text });
  const del = (text: string) => out.push({ tone: "del", text });
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (original) {
    if (original.name !== now.name) edit(`RENAME TO ${now.name}`);
    if (original.comment !== now.comment) edit("COMMENT");
    if (now.storageEngine && original.storageEngine !== now.storageEngine) edit(`ENGINE ${now.storageEngine}`);
    if (now.collation && original.collation !== now.collation) edit(`COLLATE ${now.collation}`);
  }
  const moved = original ? movedColumns(original, now) : new Set<string>();
  for (const item of now.columns) {
    const old = original?.columns.find((other) => item.origin && other.origin === item.origin);
    if (!old) {
      add(`${item.name} ${item.dataType}`);
      continue;
    }
    const what = [
      old.name !== item.name && `RENAME ${old.name} TO ${item.name}`,
      (old.dataType !== item.dataType || old.unsigned !== item.unsigned) && `${item.dataType}${item.unsigned ? " unsigned" : ""}`,
      old.notNull !== item.notNull && (item.notNull ? "NOT NULL" : "NULL"),
      old.primaryKey !== item.primaryKey && (item.primaryKey ? "PRIMARY KEY" : "DROP PRIMARY KEY"),
      old.autoNumber !== item.autoNumber && (item.autoNumber ? "AUTO" : "DROP AUTO"),
      !same(old.default, item.default) && "DEFAULT",
      old.comment !== item.comment && "COMMENT",
      old.collation !== item.collation && "COLLATE",
      old.onUpdateTimestamp !== item.onUpdateTimestamp && "ON UPDATE",
      moved.has(item.origin) && "MOVE",
    ].filter(Boolean);
    if (what.length) edit(`${item.name}: ${what.join(", ")}`);
  }
  for (const old of original?.columns ?? []) {
    if (!now.columns.some((item) => item.origin === old.origin)) del(`DROP COLUMN ${old.name}`);
  }
  // Las columnas de un index por su nombre en el servidor: renombrar una no lo cambia.
  const origins = (table: WireDraft | null, names: string[]) => names.map((name) => table?.columns.find((item) => item.name === name)?.origin || `+${name}`);
  for (const [kind, list, before] of [
    ["FOREIGN KEY", now.foreignKeys, original?.foreignKeys ?? []],
    ["INDEX", now.indexes, original?.indexes ?? []],
  ] as const) {
    for (const item of list) {
      const old = before.find((other) => item.origin && other.origin === item.origin);
      const label = item.name || (kind === "INDEX" ? "" : `fk_${now.name}_${item.columns.join("_")}`);
      if (!old) add(`${kind} ${label} (${item.columns.join(", ")})`);
      else if (!same({ ...old, columns: origins(original, old.columns) }, { ...item, columns: origins(now, item.columns) })) edit(`${kind} ${label}`);
    }
    for (const old of before) {
      if (!list.some((item) => item.origin === old.origin)) del(`DROP ${kind} ${old.name}`);
    }
  }
  return out;
}

// Lo que se pregunta antes de aplicar: lo que se quita, las columnas cuyos datos
// se convierten a otro tipo y los nombres que alguien mas puede estar usando.
export function risks(original: WireDraft | null, now: WireDraft): { removes: boolean; converted: string[]; renamed: string[] } {
  if (!original) return { removes: false, converted: [], renamed: [] };
  const kept = now.columns.flatMap((item) => {
    const old = original.columns.find((other) => item.origin && other.origin === item.origin);
    return old ? [{ old, item }] : [];
  });
  return {
    removes: changes(original, now).some(({ tone }) => tone === "del"),
    converted: kept.filter(({ old, item }) => old.dataType !== item.dataType || old.unsigned !== item.unsigned).map(({ item }) => item.name),
    renamed: [...(original.name === now.name ? [] : [original.name]), ...kept.filter(({ old, item }) => old.name !== item.name).map(({ old }) => old.name)],
  };
}

// Deshacer y rehacer: copias del borrador. `record` se llama cuando los
// cambios se asientan, asi escribir un nombre es un solo paso.
export class History {
  #past: string[] = [];
  #future: string[] = [];
  #now: string;

  constructor(draft: TableDraft) {
    this.#now = JSON.stringify(draft);
  }

  get canUndo() {
    return this.#past.length > 0;
  }

  get canRedo() {
    return this.#future.length > 0;
  }

  record(draft: TableDraft): void {
    const next = JSON.stringify(draft);
    if (next === this.#now) return;
    // El contador de ids solo sube: no es un cambio que deshacer.
    const edited = (json: string) => JSON.stringify({ ...JSON.parse(json), nextId: 0 });
    if (edited(next) === edited(this.#now)) {
      this.#now = next;
      return;
    }
    this.#past = [...this.#past.slice(-99), this.#now];
    this.#future = [];
    this.#now = next;
  }

  undo(draft: TableDraft): TableDraft | null {
    this.record(draft);
    return this.#travel(this.#past, this.#future);
  }

  redo(draft: TableDraft): TableDraft | null {
    this.record(draft);
    return this.#travel(this.#future, this.#past);
  }

  #travel(from: string[], to: string[]): TableDraft | null {
    const next = from.pop();
    if (next === undefined) return null;
    to.push(this.#now);
    this.#now = next;
    return JSON.parse(next) as TableDraft;
  }
}
