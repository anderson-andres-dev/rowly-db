import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import {
  EMPTY_EDITS,
  addRow,
  buildChanges,
  clearedCell,
  deleteRows,
  fillCells,
  pendingCount,
  resolveCell,
  revert,
  withoutRow,
  rowsGone,
  setCellValue,
  typedCell,
  type EditableColumn,
  type ResultEditInfo,
} from "./resultEditing";

const info: ResultEditInfo = {
  target: { schema: "core", table: "incidents" },
  keyColumns: ["id"],
  columns: [
    { name: "id", dataType: "int", nullable: false, isPrimaryKey: true, defaultValue: null, generated: true },
    { name: "seve", dataType: "varchar(20)", nullable: true, isPrimaryKey: false, defaultValue: "'low'", generated: false },
    null,
  ],
};
// La misma tabla con un id que SQL no deja escribir (identity ALWAYS).
const lockedInfo: ResultEditInfo = { ...info, columns: [{ ...info.columns[0]!, locked: "identity" }, info.columns[1], null] };
const rows = [
  ["6", "critical", "x"],
  ["7", "critical", "y"],
  ["24", "critical", "z"],
];

describe("resultEditing", () => {
  it("volver al valor original quita el cambio pendiente", () => {
    let edits = setCellValue(EMPTY_EDITS, rows, 2, 1, { kind: "text", value: "error" });
    expect(pendingCount(edits)).toBe(1);
    edits = setCellValue(edits, rows, 2, 1, { kind: "text", value: "critical" });
    expect(pendingCount(edits)).toBe(0);
  });

  it("arma deletes, updates e inserts con la clave original", () => {
    let edits = setCellValue(EMPTY_EDITS, rows, 2, 1, { kind: "text", value: "error" });
    edits = deleteRows(edits, rows.length, [{ minRow: 1, maxRow: 1, minCol: 0, maxCol: 2 }]);
    edits = addRow(edits, info);
    edits = setCellValue(edits, rows, 3, 1, { kind: "text", value: "high" });

    expect(buildChanges(edits, info, rows)).toEqual({
      deletes: [{ key: [{ column: "id", value: { kind: "text", value: "7" } }], was: [{ column: "seve", value: { kind: "text", value: "critical" } }] }],
      updates: [
        {
          key: [{ column: "id", value: { kind: "text", value: "24" } }],
          set: [{ column: "seve", value: { kind: "text", value: "error" } }],
          was: [{ column: "seve", value: { kind: "text", value: "critical" } }],
        },
      ],
      inserts: [[{ column: "seve", value: { kind: "text", value: "high" } }]],
    });
  });

  it("quita los cambios de una fila y deja los demas", () => {
    let edits = setCellValue(EMPTY_EDITS, rows, 0, 1, { kind: "text", value: "otra" });
    edits = setCellValue(edits, rows, 2, 1, { kind: "text", value: "error" });
    edits = deleteRows(edits, rows.length, [{ minRow: 1, maxRow: 1, minCol: 0, maxCol: 2 }]);
    edits = addRow(addRow(edits, info), info);
    const kept = edits.inserted[1];
    edits = [rows.length, 2, 1].reduce((current, row) => withoutRow(current, rows.length, row), edits);
    expect([...edits.updates.keys()]).toEqual([0]);
    expect(edits.deleted.size).toBe(0);
    expect(edits.inserted).toEqual([kept]);
  });

  it("cuenta las filas guardadas que ya no estan, aunque cambiara su clave", () => {
    const text = (value: string) => ({ kind: "text", value }) as const;
    const update = (id: string, column: string, value: string) => ({ key: [{ column: "id", value: text(id) }], set: [{ column, value: text(value) }], was: [] });
    expect(rowsGone([update("6", "seve", "a"), update("99", "seve", "b")], info, rows)).toBe(1);
    expect(rowsGone([update("5", "id", "6")], info, rows)).toBe(0);
  });

  it("eliminar una fila nueva la quita y revertir deshace el rango", () => {
    let edits = addRow(EMPTY_EDITS, info);
    edits = deleteRows(edits, rows.length, [{ minRow: 3, maxRow: 3, minCol: 0, maxCol: 0 }]);
    expect(edits.inserted).toHaveLength(0);

    edits = setCellValue(edits, rows, 0, 1, { kind: "null" });
    edits = deleteRows(edits, rows.length, [{ minRow: 2, maxRow: 2, minCol: 0, maxCol: 0 }]);
    edits = revert(edits, rows.length, { minRow: 2, maxRow: 2, minCol: 0, maxCol: 2 });
    expect(edits.deleted.size).toBe(0);
    expect(pendingCount(edits)).toBe(1);
    expect(pendingCount(revert(edits, rows.length, null))).toBe(0);
  });
});

describe("fillCells: escribir con varias celdas seleccionadas", () => {
  const value = { kind: "text" as const, value: "high" };

  it("pone el mismo valor en todas las celdas de todos los rangos", () => {
    const edits = fillCells(EMPTY_EDITS, info, rows, [
      { minRow: 0, maxRow: 1, minCol: 1, maxCol: 1 },
      { minRow: 2, maxRow: 2, minCol: 1, maxCol: 1 },
    ], value);
    expect([0, 1, 2].map((row) => edits.updates.get(row)?.get(1))).toEqual([value, value, value]);
  });

  it("con rangos solapados solo salen las filas nuevas elegidas", () => {
    const added = [0, 1, 2, 3].reduce((current) => addRow(current, info), EMPTY_EDITS);
    const range = (minRow: number, maxRow: number) => ({ minRow: rows.length + minRow, maxRow: rows.length + maxRow, minCol: 0, maxCol: 1 });
    // La segunda esta en los dos rangos; la ultima, en ninguno.
    const edits = deleteRows(added, rows.length, [range(0, 1), range(1, 2)]);
    expect(edits.inserted).toHaveLength(1);
    expect(edits.inserted[0]).toBe(added.inserted[3]);
  });

  it("eliminar un rango no marca las filas ocultas por el filtro", () => {
    const edits = deleteRows(EMPTY_EDITS, 4, [{ minRow: 0, maxRow: 2, minCol: 0, maxCol: 1 }], new Set([1]));
    expect([...edits.deleted]).toEqual([0, 2]);
  });

  it("salta las columnas de solo lectura o generadas y las filas a eliminar", () => {
    const deleted = deleteRows(EMPTY_EDITS, rows.length, [{ minRow: 1, maxRow: 1, minCol: 0, maxCol: 2 }]);
    const edits = fillCells(deleted, lockedInfo, rows, [{ minRow: 0, maxRow: 2, minCol: 0, maxCol: 2 }], value);
    // id (bloqueada) y la tercera columna no se tocan; la fila 1 tampoco.
    expect([...edits.updates.keys()].sort()).toEqual([0, 2]);
    expect([...edits.updates.get(0)!.keys()]).toEqual([1]);
    expect(edits.deleted.has(1)).toBe(true);
  });

  it("volver al valor original no deja un cambio pendiente", () => {
    const edits = fillCells(EMPTY_EDITS, info, rows, [{ minRow: 0, maxRow: 2, minCol: 1, maxCol: 1 }], {
      kind: "text",
      value: "critical",
    });
    expect(pendingCount(edits)).toBe(0);
  });

  it("salta las filas ocultas por Filtrar filas (como al copiar)", () => {
    const edits = fillCells(EMPTY_EDITS, info, rows, [{ minRow: 0, maxRow: 2, minCol: 1, maxCol: 1 }], value, new Set([1]));
    expect([...edits.updates.keys()].sort()).toEqual([0, 2]);
  });

  it("un autoincremental se escribe en una fila guardada y en la nueva lo llena el servidor", () => {
    const withRow = addRow(EMPTY_EDITS, info);
    const edits = fillCells(withRow, info, rows, [{ minRow: 2, maxRow: 3, minCol: 0, maxCol: 0 }], value);
    expect(edits.updates.get(2)?.get(0)).toEqual(value);
    expect(edits.inserted[0][0]).toEqual({ kind: "default" });
  });

  it("tambien en filas nuevas", () => {
    const withRow = addRow(EMPTY_EDITS, info);
    const edits = fillCells(withRow, info, rows, [{ minRow: 2, maxRow: 3, minCol: 1, maxCol: 1 }], value);
    expect(edits.updates.get(2)?.get(1)).toEqual(value);
    expect(edits.inserted[0][1]).toEqual(value);
  });
});

// #104: NULL desde el teclado (Supr, escribir NULL) sin el boton de la esquina.
describe("NULL desde el teclado", () => {
  const nullable: EditableColumn = { name: "note", dataType: "text", nullable: true, isPrimaryKey: false, defaultValue: null, generated: false };
  const required: EditableColumn = { ...nullable, name: "title", nullable: false };
  const withDefault: EditableColumn = { ...nullable, name: "seve", defaultValue: "'low'" };

  it("NULL escrito en una columna que admite NULL es NULL, sin importar mayusculas", () => {
    for (const text of ["NULL", "null", "Null"]) expect(resolveCell(typedCell(text), nullable, false)).toEqual({ kind: "null" });
  });

  it("'NULL' entre comillas es el texto NULL, y lo demas queda como se escribio", () => {
    expect(resolveCell(typedCell("'NULL'"), nullable, false)).toEqual({ kind: "text", value: "NULL" });
    expect(resolveCell(typedCell("nullish"), nullable, false)).toEqual({ kind: "text", value: "nullish" });
    expect(resolveCell(typedCell(" NULL"), nullable, false)).toEqual({ kind: "text", value: " NULL" });
    expect(resolveCell(typedCell(""), nullable, false)).toEqual({ kind: "text", value: "" });
  });

  it("en una columna NOT NULL lo escrito es texto, comillas incluidas", () => {
    expect(resolveCell(typedCell("NULL"), required, false)).toEqual({ kind: "text", value: "NULL" });
    expect(resolveCell(typedCell("'NULL'"), required, true)).toEqual({ kind: "text", value: "'NULL'" });
  });

  it("Supr: NULL, o DEFAULT solo en una fila nueva con valor por defecto", () => {
    expect(resolveCell(clearedCell(), nullable, true)).toEqual({ kind: "null" });
    expect(resolveCell(clearedCell(), withDefault, true)).toEqual({ kind: "default" });
    expect(resolveCell(clearedCell(), withDefault, false)).toEqual({ kind: "null" });
  });

  it("con varias celdas, la regla se resuelve por columna y por fila nueva", () => {
    const withRow = addRow(EMPTY_EDITS, info);
    const edits = fillCells(withRow, lockedInfo, rows, [{ minRow: 0, maxRow: 3, minCol: 0, maxCol: 2 }], clearedCell());
    // id esta bloqueada y la tercera columna no es editable: no se tocan.
    expect(edits.updates.get(0)).toEqual(new Map([[1, { kind: "null" }]]));
    expect(edits.inserted[0]).toEqual([{ kind: "default" }, { kind: "default" }, { kind: "null" }]);
    const typed = fillCells(EMPTY_EDITS, info, rows, [{ minRow: 0, maxRow: 0, minCol: 1, maxCol: 1 }], typedCell("NULL"));
    expect(typed.updates.get(0)?.get(1)).toEqual({ kind: "null" });
  });
});
