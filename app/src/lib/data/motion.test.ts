import { describe, expect, it } from "vitest";
import type { QueryRow } from "$lib/types";
import { motionOf, outOfOrder } from "./motion";
import { transition } from "./transition";

const page = (names: string, ids: number[]) => ({
  columns: names.split(" ").map((name) => ({ name, type: "" })),
  rows: ids.map((id): QueryRow => names.split(" ").map((name) => `${name}${id}`)),
});
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => from + index);
const motion = (before: ReturnType<typeof page>, after: ReturnType<typeof page>, visible = 10) => motionOf(transition(before, after)!, visible);

describe("como se cuenta un cambio de la grilla", () => {
  const all = page("id nombre edad", range(0, 40));

  it("filtrar u ordenar: las filas que siguen viajan", () => {
    expect(motion(all, page("id nombre edad", range(0, 40).filter((id) => id % 3 === 0)))).toBe("rows");
    expect(motion(all, page("id nombre edad", range(0, 40).reverse()), 40)).toBe("rows");
    // Un filtro sin resultados tambien se ve vaciarse.
    expect(motion(all, page("id nombre edad", []))).toBe("rows");
  });

  it("mover, agregar o quitar columnas: viajan las columnas", () => {
    expect(motion(all, page("edad id nombre", range(0, 40)))).toBe("columns");
    expect(motion(all, page("id ciudad nombre edad", range(0, 40)))).toBe("columns");
    expect(motion(all, page("id edad", range(0, 40)))).toBe("columns");
  });

  it("al ordenar, solo se siguen si la mayoria ya se veia", () => {
    expect(motion(page("id", range(0, 100)), page("id", range(0, 100).reverse()))).toBe("reload");
    expect(motion(page("id", range(0, 8)), page("id", range(0, 8).reverse()))).toBe("rows");
  });

  it("si casi todo lo que se ve es otro, no se sigue nada", () => {
    expect(motion(all, page("id nombre edad", [0, ...range(100, 140)]))).toBe("reload");
  });

  it("filtrar y mover columnas a la vez se cuenta en dos tiempos", () => {
    expect(motion(all, page("edad id nombre", range(5, 40)))).toBe("both");
  });

  it("una fila agregada al final no mueve a las demas", () => {
    expect(motion(page("id nombre", range(0, 5)), page("id nombre", range(0, 6)))).toBe("none");
  });

  it("lo mismo otra vez no se mueve", () => {
    expect(motion(all, all)).toBe("none");
  });

  it("solo se señala lo que cambio de lugar, no lo que se corrio", () => {
    expect([...outOfOrder([3, 0, 1, 2])]).toEqual([0]);
    expect([...outOfOrder([1, 2, 3, 0])]).toEqual([3]);
    expect([...outOfOrder([0, -1, 1, 2])]).toEqual([]);
  });
});
