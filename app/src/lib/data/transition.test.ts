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
    });
  });

  it("si un join repite todo, una fila es lo que tienen en comun", () => {
    const before = page("ciudad activo", [["Quito", "1"], ["Loja", "1"], ["Loja", "1"]]);
    const after = page("ciudad activo total", [["Quito", "1", "5"], ["Quito", "1", "7"]]);
    expect(transition(before, after)).toMatchObject({ addedColumns: [2], addedRows: [], changedCells: [], removedRows: [1, 2] });
  });

  it("sin columnas en comun es otra cosa", () => {
    expect(transition(page("a", [["1"]]), page("b", [["1"]]))).toBeNull();
  });
});
