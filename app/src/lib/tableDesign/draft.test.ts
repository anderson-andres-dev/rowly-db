import { describe, expect, it } from "vitest";
import { History, changes, fromWire, recoverColumn, addColumn, newIndex, fitColumns, newDraft, relate, removeColumn, risks, setAutoNumber, toggleIndexColumn, toWire } from "./draft";

const zones = { schema: "core", table: "zonas", columns: [{ name: "zona_codi", dataType: "int unsigned" }] };

function named() {
  const draft = newDraft("core");
  draft.name = "rutas";
  const id = addColumn(draft);
  draft.columns[1].name = "zona";
  return { draft, id };
}

describe("borrador de una tabla", () => {
  it("al relacionarse, la columna copia el tipo referenciado", () => {
    const { draft, id } = named();
    draft.foreignKeys.push(relate(draft, zones, id, ["RESTRICT"]));
    expect(draft.columns[1]).toMatchObject({ dataType: "int", unsigned: true });
    expect(toWire(draft).foreignKeys[0]).toMatchObject({ columns: ["zona"], refColumns: ["zona_codi"], onDelete: "RESTRICT" });
  });

  it("renombrar una columna no rompe su foreign key ni su index", () => {
    const { draft, id } = named();
    draft.foreignKeys.push(relate(draft, zones, id, ["RESTRICT"]));
    draft.indexes.push(newIndex());
    toggleIndexColumn(draft, draft.indexes[0], id);
    draft.columns[1].name = "zona_id";
    expect(toWire(draft).foreignKeys[0].columns).toEqual(["zona_id"]);
    expect(toWire(draft).indexes[0]).toMatchObject({ name: "ix_rutas_zona", columns: ["zona_id"], unique: false });
  });

  it("quitar una columna se lleva lo que dependia de ella", () => {
    const { draft, id } = named();
    draft.foreignKeys.push(relate(draft, zones, id, ["RESTRICT"]));
    draft.indexes.push({ ...newIndex(), name: "ix", columns: [id] });
    removeColumn(draft, id);
    expect(draft.foreignKeys).toEqual([]);
    expect(draft.indexes).toEqual([]);
  });

  it("un DEFAULT sin valor no viaja con `value`", () => {
    const draft = newDraft("core");
    expect(toWire(draft).columns[0].default).toEqual({ kind: "none" });
  });

  it("autoincremental quita el DEFAULT y el tipo nuevo suelta lo que no admite", () => {
    const { draft } = named();
    draft.columns[1].default = { kind: "literal", value: "1" };
    setAutoNumber(draft.columns[1], true);
    expect(draft.columns[1]).toMatchObject({ notNull: true, default: { kind: "none" } });
    const none = { autoNumber: false, unsigned: false, collate: false, onUpdateTimestamp: false, primaryKey: true, index: true, expressions: [], references: [] };
    expect(fitColumns(draft, [{ ...none, autoNumber: true }, none])).toBe(true);
    expect(draft.columns[1].autoNumber).toBe(false);
  });

  it("deshacer y rehacer recorren los cambios asentados", () => {
    const draft = newDraft("core");
    const history = new History(draft);
    draft.name = "rutas";
    history.record(draft);
    const back = history.undo(draft)!;
    expect(back.name).toBe("");
    expect(history.redo(back)!.name).toBe("rutas");
    expect(history.canRedo).toBe(false);
  });

  const server = () => {
    const { draft, id } = named();
    draft.origin = "rutas";
    draft.columns.forEach((item) => (item.origin = item.name));
    draft.indexes.push({ ...newIndex(), origin: "ix", name: "ix", columns: [id] });
    draft.indexes.push({ ...newIndex(), origin: "ix_expr", name: "ix_expr", locked: true });
    return { wire: toWire(draft), id };
  };

  it("la tabla leida vuelve igual si no se toca", () => {
    const { wire } = server();
    expect(toWire(fromWire(wire))).toEqual(wire);
    expect(changes(wire, toWire(fromWire(wire)))).toEqual([]);
  });

  it("quitar y recuperar una columna deja la tabla como estaba", () => {
    const { wire, id } = server();
    const initial = fromWire(wire);
    const draft = fromWire(wire);
    removeColumn(draft, id);
    // El index de expresion no tiene columnas: no se va con ninguna.
    expect(draft.indexes.map((index) => index.name)).toEqual(["ix_expr"]);
    expect(changes(wire, toWire(draft)).map((change) => change.text)).toEqual(["DROP COLUMN zona", "DROP INDEX ix"]);
    recoverColumn(draft, initial, id);
    expect(changes(wire, toWire(draft))).toEqual([]);
  });

  it("los cambios nombran lo que se hace, y renombrar no toca los indexes", () => {
    const { wire } = server();
    const draft = fromWire(wire);
    draft.columns[1].name = "zona_id";
    draft.columns[1].notNull = true;
    draft.columns.reverse();
    const texts = changes(wire, toWire(draft)).map((change) => change.text);
    expect(texts.some((text) => text.includes("RENAME zona TO zona_id, NOT NULL"))).toBe(true);
    expect(texts.some((text) => text.startsWith("INDEX"))).toBe(false);
    draft.indexes[0].columns = [draft.columns[1].id];
    expect(changes(wire, toWire(draft)).map((change) => change.text)).toContain("INDEX ix");
  });

  it("se pregunta por lo que se quita, se convierte o se renombra, y por nada mas", () => {
    const { wire, id } = server();
    const after = (edit: (draft: ReturnType<typeof fromWire>) => void) => {
      const draft = fromWire(wire);
      edit(draft);
      return risks(wire, toWire(draft));
    };
    const none = { removes: false, converted: [], renamed: [] };
    expect(after((draft) => void addColumn(draft))).toEqual(none);
    expect(after((draft) => void (draft.columns[1].comment = "x"))).toEqual(none);
    expect(risks(null, wire)).toEqual(none);
    expect(after((draft) => removeColumn(draft, id)).removes).toBe(true);
    expect(after((draft) => void (draft.columns[1].dataType = "text")).converted).toEqual(["zona"]);
    expect(after((draft) => void (draft.columns[1].name = "area")).renamed).toEqual(["zona"]);
    expect(after((draft) => void (draft.name = "otra")).renamed).toEqual([wire.name]);
  });

  it("deshacer no se come el rehacer por el contador de ids", () => {
    const draft = newDraft("s");
    const history = new History(draft);
    addColumn(draft);
    history.record(draft);
    const back = history.undo(draft)!;
    back.nextId = draft.nextId;
    history.record(back);
    expect(history.canRedo).toBe(true);
  });
});
