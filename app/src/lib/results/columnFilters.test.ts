import { describe, expect, it } from "vitest";
import {
  NO_FILTER,
  NULL_KEY,
  allBut,
  canFilterOnServer,
  columnValueCounts,
  confirmSearch,
  describeFilter,
  filterRequests,
  headState,
  onlyThese,
  passes,
  rowsHiddenByFilters,
  toggleHead,
  toggleValue,
  valueKey,
  withColumnFilter,
  type ColumnFilter,
} from "./columnFilters";

const ROWS = [
  ["Ana", "Biometrico_Data"],
  ["Ana", "Biometrico_Manta"],
  ["Luis", "Biometrico_Data"],
  ["Luis", null],
  ["Eva", ""],
  ["Eva", "Biometrico_10"],
  ["Eva", "Biometrico_2"],
];

describe("rowsHiddenByFilters", () => {
  it("oculta las filas con un valor desmarcado en su columna", () => {
    const filters = new Map([[1, allBut(["Biometrico_Data", NULL_KEY])]]);
    expect([...rowsHiddenByFilters(ROWS, filters)]).toEqual([0, 2, 3]);
  });

  it("varias columnas se combinan (se oculta si falla cualquiera)", () => {
    const filters = new Map([
      [0, allBut(["Ana"])],
      [1, allBut([""])],
    ]);
    expect([...rowsHiddenByFilters(ROWS, filters)]).toEqual([0, 1, 4]);
  });

  it("NULL y texto vacio son valores distintos", () => {
    expect([...rowsHiddenByFilters(ROWS, new Map([[1, allBut([valueKey(null)])]]))]).toEqual([3]);
    expect([...rowsHiddenByFilters(ROWS, new Map([[1, allBut([valueKey("")])]]))]).toEqual([4]);
  });

  it("sin filtros no oculta nada", () => {
    expect(rowsHiddenByFilters(ROWS, new Map()).size).toBe(0);
    expect(rowsHiddenByFilters(ROWS, new Map([[1, NO_FILTER]])).size).toBe(0);
  });
});

describe("solo estos valores", () => {
  it("deja fuera los que no se nombraron, aunque no se conozcan", () => {
    expect([...rowsHiddenByFilters(ROWS, new Map([[0, onlyThese(["Eva"])]]))]).toEqual([0, 1, 2, 3]);
    expect([...rowsHiddenByFilters(ROWS, new Map([[1, onlyThese([NULL_KEY])]]))]).toEqual([0, 1, 2, 4, 5, 6]);
    expect(rowsHiddenByFilters(ROWS, new Map([[0, onlyThese([])]])).size).toBe(ROWS.length);
  });

  it("se pide a la base como los unicos que pasan", () => {
    expect(filterRequests([{ name: "Estado", type: "VARCHAR" }], new Map([[0, onlyThese(["alta", NULL_KEY])]]))).toEqual([
      { name: "Estado", dataType: "VARCHAR", excluded: [], included: ["alta", null] },
    ]);
  });

  it("marcar todos deja de filtrar solo si no hay mas valores", () => {
    const values = columnValueCounts([["a"], ["b"]], 0, new Map());
    expect(toggleValue(onlyThese(["a"]), "b", values, true)).toBe(NO_FILTER);
    expect(toggleValue(onlyThese(["a"]), "b", values, false)).toEqual(onlyThese(["a", "b"]));
    expect(toggleValue(NO_FILTER, "a", values, true)).toEqual(allBut(["a"]));
  });

  it("se describe como en SQL", () => {
    expect(describeFilter("ciudad", onlyThese(["Cuenca"]))).toBe("ciudad = 'Cuenca'");
    expect(describeFilter("ciudad", allBut([NULL_KEY]))).toBe("ciudad IS NOT NULL");
    expect(describeFilter("ciudad", allBut(["a", "b", "c", "d", "e"]))).toBe("ciudad NOT IN ('a', 'b', 'c', 'd', …)");
  });
});

describe("columnValueCounts", () => {
  it("todos los valores distintos, NULL y vacio primero y orden natural", () => {
    expect(columnValueCounts(ROWS, 1, new Map()).map((item) => [item.value, item.count])).toEqual([
      [null, 1],
      ["", 1],
      ["Biometrico_2", 1],
      ["Biometrico_10", 1],
      ["Biometrico_Data", 2],
      ["Biometrico_Manta", 1],
    ]);
  });

  it("cuenta con los filtros de las otras columnas, no con el propio", () => {
    const filters = new Map([
      [0, allBut(["Luis", "Eva"])],
      [1, allBut(["Biometrico_Manta"])],
    ]);
    const counts = Object.fromEntries(columnValueCounts(ROWS, 1, filters).map((item) => [item.key, item.count]));
    // Solo quedan las filas de Ana (0 y 1); el filtro propio no cuenta.
    expect(counts).toEqual({ [NULL_KEY]: 0, "": 0, Biometrico_2: 0, Biometrico_10: 0, Biometrico_Data: 1, Biometrico_Manta: 1 });
  });

  it("respeta lo que ya oculta la busqueda", () => {
    const counts = columnValueCounts(ROWS, 0, new Map(), new Set([0, 1, 2]));
    expect(counts.map((item) => [item.value, item.count])).toEqual([
      ["Ana", 0],
      ["Eva", 3],
      ["Luis", 1],
    ]);
  });

  it("una fila corta (sin esa columna) cuenta como NULL", () => {
    expect(columnValueCounts([["x"]], 3, new Map())).toEqual([{ key: NULL_KEY, value: null, count: 1 }]);
  });

  it("aguanta muchas filas en una pasada", () => {
    const many = Array.from({ length: 100_000 }, (_, index) => [String(index % 50)]);
    const started = performance.now();
    const counts = columnValueCounts(many, 0, new Map([[0, allBut(["1"])]]));
    expect(counts).toHaveLength(50);
    expect(counts.every((item) => item.count === 2000)).toBe(true);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("withColumnFilter", () => {
  it("quitar todos los desmarcados borra el filtro de la columna", () => {
    const filters = withColumnFilter(new Map(), 2, allBut(["a"]));
    expect(filters.get(2)).toEqual(allBut(["a"]));
    expect(withColumnFilter(filters, 2, NO_FILTER).has(2)).toBe(false);
  });
});

describe("filtrar en la base", () => {
  const columns = [
    { name: "id", type: "INT" },
    { name: "Estado", type: "VARCHAR" },
  ];
  const page = { offset: 0, pageSize: 100, pageable: true };

  it("solo si la consulta se pagina ahi y ninguna columna repite su nombre", () => {
    expect(canFilterOnServer(columns, page)).toBe(true);
    expect(canFilterOnServer(columns, { ...page, pageable: false })).toBe(false);
    expect(canFilterOnServer(columns, null)).toBe(false);
    expect(canFilterOnServer([...columns, { name: "ESTADO", type: "TEXT" }], page)).toBe(false);
  });

  it("cada filtro por el nombre y el tipo de su columna, con el NULL como null", () => {
    const filters = new Map([
      [1, allBut(["baja", NULL_KEY])],
      [0, NO_FILTER],
      [7, allBut(["x"])],
    ]);
    expect(filterRequests(columns, filters)).toEqual([{ name: "Estado", dataType: "VARCHAR", excluded: ["baja", null] }]);
  });
});

describe("buscar en el menu de la columna", () => {
  const VALUES = columnValueCounts([["Loor Ana"], ["Loor Luis"], ["Vera"], [null]], 0, new Map());
  const found = VALUES.filter((item) => item.value?.includes("Loor"));
  const kept = (filter: ColumnFilter) => VALUES.filter((item) => passes(filter, item.key)).map((item) => item.value);

  it("Enter deja solo lo encontrado, aunque hubiera otro filtro", () => {
    expect(kept(confirmSearch(NO_FILTER, found, false))).toEqual(["Loor Ana", "Loor Luis"]);
    expect(kept(confirmSearch(allBut(["Loor Ana", "Loor Luis"]), found, false))).toEqual(["Loor Ana", "Loor Luis"]);
  });

  it("Enter respeta lo que se desmarco a mano en esa busqueda", () => {
    expect(kept(confirmSearch(allBut(["Loor Ana"]), found, true))).toEqual(["Loor Luis"]);
  });

  it("la casilla de arriba deja solo lo encontrado y otra vez muestra todo", () => {
    expect(headState(VALUES, NO_FILTER, found, true)).toBe("mixed");
    const only = toggleHead(VALUES, NO_FILTER, found, true);
    expect(kept(only)).toEqual(["Loor Ana", "Loor Luis"]);
    expect(headState(VALUES, only, found, true)).toBe("true");
    expect(toggleHead(VALUES, only, found, true)).toBe(NO_FILTER);
  });

  it("sin buscar marca o desmarca todo", () => {
    expect(headState(VALUES, NO_FILTER, VALUES, false)).toBe("true");
    const none = toggleHead(VALUES, NO_FILTER, VALUES, false);
    expect(kept(none)).toEqual([]);
    expect(headState(VALUES, none, VALUES, false)).toBe("false");
    expect(toggleHead(VALUES, allBut(["Vera"]), VALUES, false)).toBe(NO_FILTER);
  });
});
