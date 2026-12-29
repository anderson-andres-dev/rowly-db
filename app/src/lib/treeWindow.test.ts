import { describe, expect, it } from "vitest";
import { CHUNK_ITEMS, chunkAt, isPainted, itemAt, treeChunks, chunksBetween } from "./treeWindow";

const items = Array.from({ length: CHUNK_ITEMS * 4 + 10 }, (_, index) => index);

describe("treeChunks", () => {
  it("reparte la lista entera, en orden y sin repetir", () => {
    const chunks = treeChunks(items, () => 1);
    expect(chunks.flatMap((chunk) => chunk.items)).toEqual(items);
    expect(chunks.map((chunk) => chunk.start)).toEqual([0, 1, 2, 3, 4].map((n) => n * CHUNK_ITEMS));
  });

  it("lo desplegado ocupa sitio en su tramo y corre los siguientes", () => {
    const chunks = treeChunks(items, (item) => (item === 3 ? 21 : 1));
    expect(chunks[0].rows).toBe(CHUNK_ITEMS + 20);
    expect(chunks[1].before).toBe(CHUNK_ITEMS + 20);
    expect(chunks.at(-1)!.before + chunks.at(-1)!.rows).toBe(items.length + 20);
  });
});

describe("chunkAt", () => {
  const chunks = treeChunks(items, (item) => (item === 0 ? 11 : 1));

  it("encuentra el tramo de una fila, contando lo desplegado", () => {
    expect(chunkAt(chunks, CHUNK_ITEMS + 9)).toBe(0);
    expect(chunkAt(chunks, CHUNK_ITEMS + 10)).toBe(1);
  });

  it("antes del principio y despues del final se queda en los extremos", () => {
    expect(chunkAt(chunks, -500)).toBe(0);
    expect(chunkAt(chunks, 1e9)).toBe(chunks.length - 1);
  });
});

describe("isPainted", () => {
  const painted = (view: { from: number; to: number }, focused: number | null) =>
    Array.from({ length: 20 }, (_, index) => index).filter((index) => isPainted(index, 20, view, focused));

  it("lo visible y los extremos, a donde saltan Inicio y Fin", () => {
    expect(painted({ from: 5, to: 6 }, null)).toEqual([0, 5, 6, 19]);
  });

  it("con el foco lejos de la vista, su tramo y los vecinos siguen: las flechas parten de ahi", () => {
    expect(painted({ from: 5, to: 6 }, 12)).toEqual([0, 5, 6, 11, 12, 13, 19]);
  });
});

it("itemAt encuentra el elemento de una fila, tambien dentro de uno desplegado", () => {
  const rows = (item: number) => (item === 21 ? 5 : 1);
  const chunks = treeChunks(items, rows);
  expect([20, 21, 25, 26].map((row) => itemAt(chunks[1], rows, row))).toEqual([20, 21, 21, 22]);
  expect(itemAt(undefined, rows, 0)).toBeUndefined();
});

it("una lista fuera de la vista no pinta nada hasta que hacen falta sus extremos", () => {
  const chunks = treeChunks(Array.from({ length: 100 }, (_, index) => index), () => 1);
  expect(chunksBetween(chunks, -50, -10)).toEqual({ from: 0, to: -1 });
  expect(chunksBetween(chunks, 100, 140)).toEqual({ from: 0, to: -1 });
  expect(chunksBetween(chunks, -10, 25)).toEqual({ from: 0, to: 1 });
  expect(chunksBetween(chunks, 95, 140)).toEqual({ from: 4, to: 4 });
  const painted = (edges: boolean) => chunks.map((_, index) => isPainted(index, chunks.length, { from: 0, to: -1 }, null, edges));
  expect(painted(false)).toEqual([false, false, false, false, false]);
  expect(painted(true)).toEqual([true, false, false, false, true]);
});
