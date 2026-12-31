import { describe, expect, it } from "vitest";
import type { QueryRow } from "$lib/types";
import { transition } from "./transition";

const page = (names: string, rows: QueryRow[]) => ({ columns: names.split(" ").map((name) => ({ name, type: "" })), rows });

describe("que cambio entre dos resultados", () => {
  it("sigue a cada fila por la columna que no se repite, aunque cambien de orden", () => {
    const before = page("id nombre edad", [["1", "Ana", "19"], ["2", "Luis", "34"], ["3", "Eva", "52"]]);
    const after = page("ID edad ciudad", [["3", "53", "Loja"], ["4", "20", "Quito"], ["2", "34", null]]);
    expect(transition(before, after)).toEqual({
      addedColumns: [2],
      addedRows: [1],
      changedCells: [{ row: 0, col: 1 }],
      removedColumns: [1],
      removedRows: [0],
      rowFrom: [2, -1, 1],
      colFrom: [0, 2, -1],
      renamedColumns: [],
      partial: false,
    });
  });

  it("si un join repite todo, una fila es lo que tienen en comun", () => {
    const before = page("ciudad activo", [["Quito", "1"], ["Loja", "1"], ["Loja", "1"]]);
    const after = page("ciudad activo total", [["Quito", "1", "5"], ["Quito", "1", "7"]]);
    expect(transition(before, after)).toMatchObject({ addedColumns: [2], addedRows: [], changedCells: [], removedRows: [1, 2] });
  });

  it("otro nombre con los mismos valores es la misma columna", () => {
    const before = page("id nombre", [["1", "Ana"], ["2", "Luis"]]);
    expect(transition(before, page("cliente id", [["Ana", "1"], ["Luis", "2"]]))).toMatchObject({ addedColumns: [], removedColumns: [], renamedColumns: [0], colFrom: [1, 0] });
    // Todo igual en las dos: puede ser casualidad.
    const flat = page("id saldo", [["1", "0"], ["2", "0"]]);
    expect(transition(flat, page("id deuda", [["1", "0"], ["2", "0"]]))).toMatchObject({ addedColumns: [1], removedColumns: [1], renamedColumns: [] });
  });

  it("sin columnas en comun es otra cosa", () => {
    expect(transition(page("a", [["1"]]), page("b", [["1"]]))).toBeNull();
  });

  it("dos paginas ya comparadas no se recorren otra vez, y otra anterior si", () => {
    const before = page("id n", [["1", "a"], ["2", "b"]]);
    const after = page("id n", [["2", "b"], ["1", "x"]]);
    const first = transition(before, after);
    expect(first).toMatchObject({ rowFrom: [1, 0], changedCells: [{ row: 1, col: 1 }] });
    expect(transition({ ...before }, { ...after })).toBe(first);
    expect(transition(before, { ...after, truncated: true })?.partial).toBe(true);
    expect(transition(page("id n", [["1", "x"]]), after)).toMatchObject({ addedRows: [0], changedCells: [] });
  });
});
