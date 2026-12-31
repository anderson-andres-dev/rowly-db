import { describe, expect, it } from "vitest";
import { CHUNK_ROWS, GROUP_COLS, chunkHasRows, chunkWindow, groupCount, groupWindow, initialColumnWidth, insertedWindow, rowAtVisual, shownRowAt } from "./gridWindow";

function prefix(rowCount: number, hidden: Set<number>): Int32Array {
  const out = new Int32Array(rowCount + 1);
  for (let row = 0; row < rowCount; row++) out[row + 1] = out[row] + (hidden.has(row) ? 1 : 0);
  return out;
}

describe("rowAtVisual", () => {
  it("sin filas ocultas es la identidad", () => {
    expect(rowAtVisual(0, 10, null)).toBe(0);
    expect(rowAtVisual(7, 10, null)).toBe(7);
    expect(rowAtVisual(20, 10, null)).toBe(10);
  });

  it("salta las filas ocultas", () => {
    // Ocultas 1, 2 y 5: visuales 0→0, 1→3, 2→4, 3→6.
    const hidden = prefix(8, new Set([1, 2, 5]));
    expect(rowAtVisual(0, 8, hidden)).toBe(0);
    expect(rowAtVisual(1, 8, hidden)).toBe(1);
    expect([3, 4, 6].map((row) => row - hidden[row])).toEqual([1, 2, 3]);
    expect(rowAtVisual(3, 8, hidden)).toBe(5);
    expect(rowAtVisual(5, 8, hidden)).toBe(8);
  });
});

describe("chunkWindow", () => {
  const base = { rowHeight: 28, hiddenBefore: null, margin: 0, keep: 0 };

  it("sin filas no hay nada que montar", () => {
    expect(chunkWindow({ ...base, top: 0, height: 400, rowCount: 0 })).toBeNull();
  });

  it("arriba del todo: solo el primer tramo es visible", () => {
    const window = chunkWindow({ ...base, top: 0, height: (CHUNK_ROWS - 2) * 28, rowCount: 500 })!;
    expect(window.visible).toEqual({ from: 0, to: 0 });
  });

  it("lo visible cruza el borde entre dos tramos", () => {
    const top = (CHUNK_ROWS - 2) * 28;
    const window = chunkWindow({ ...base, top, height: 4 * 28, rowCount: 500 })!;
    expect(window.visible).toEqual({ from: 0, to: 1 });
  });

  it("el margen y la conservacion crecen hacia ambos lados, sin pasarse", () => {
    const window = chunkWindow({ ...base, top: 5000, height: 400, rowCount: 500, margin: 800, keep: 1600 })!;
    expect(window.wanted.from).toBeLessThanOrEqual(window.visible.from);
    expect(window.wanted.to).toBeGreaterThanOrEqual(window.visible.to);
    expect(window.kept.from).toBeLessThanOrEqual(window.wanted.from);
    expect(window.kept.to).toBeGreaterThanOrEqual(window.wanted.to);
    expect(window.kept.to).toBeLessThanOrEqual(Math.floor(499 / CHUNK_ROWS));
    expect(window.kept.from).toBeGreaterThanOrEqual(0);
  });

  it("abajo del todo (o mas alla) queda en el ultimo tramo", () => {
    const window = chunkWindow({ ...base, top: 999_999, height: 400, rowCount: 500 })!;
    const last = Math.floor(499 / CHUNK_ROWS);
    expect(window.visible).toEqual({ from: last, to: last });
  });

  it("con filas ocultas, la posicion en pantalla es la visual", () => {
    // Las primeras 100 filas ocultas: arriba del todo se ve el tramo de la 100.
    const hidden = prefix(500, new Set(Array.from({ length: 100 }, (_, row) => row)));
    const window = chunkWindow({ ...base, hiddenBefore: hidden, top: 0, height: 400, rowCount: 500 })!;
    expect(window.visible.from).toBe(Math.floor(100 / CHUNK_ROWS));
  });

  it("todas las filas ocultas: nada que montar", () => {
    const hidden = prefix(50, new Set(Array.from({ length: 50 }, (_, row) => row)));
    expect(chunkWindow({ ...base, hiddenBefore: hidden, top: 0, height: 400, rowCount: 50 })).toBeNull();
  });
});

describe("groupWindow", () => {
  // 100 columnas de 100px: grupos de GROUP_COLS columnas.
  const widths = Array.from({ length: 100 }, () => 100);
  const lefts = widths.map((_, index) => index * 100);
  const base = { lefts, widths, margin: 0, keep: 0 };

  it("sin columnas no hay grupos", () => {
    expect(groupWindow({ ...base, lefts: [], widths: [], left: 0, width: 800 })).toBeNull();
  });

  it("pocas columnas: un solo grupo", () => {
    expect(groupCount(GROUP_COLS)).toBe(1);
    const window = groupWindow({ lefts: lefts.slice(0, GROUP_COLS), widths: widths.slice(0, GROUP_COLS), margin: 5000, keep: 9000, left: 0, width: 800 })!;
    expect(window).toEqual({ visible: { from: 0, to: 0 }, wanted: { from: 0, to: 0 }, kept: { from: 0, to: 0 } });
  });

  it("lo visible dentro de un grupo y cruzando el borde", () => {
    const inside = (GROUP_COLS - 2) * 100;
    expect(groupWindow({ ...base, left: 0, width: inside })!.visible).toEqual({ from: 0, to: 0 });
    const edge = GROUP_COLS * 100 - 100;
    expect(groupWindow({ ...base, left: edge, width: 200 })!.visible).toEqual({ from: 0, to: 1 });
  });

  it("el margen suma grupos vecinos sin pasarse", () => {
    const window = groupWindow({ ...base, left: GROUP_COLS * 100 + 50, width: 100, margin: 100, keep: 99_999 })!;
    expect(window.visible).toEqual({ from: 1, to: 1 });
    expect(window.wanted).toEqual({ from: 0, to: 1 });
    expect(window.kept).toEqual({ from: 0, to: groupCount(100) - 1 });
  });

  it("scroll mas alla del final queda en el ultimo grupo", () => {
    const last = groupCount(100) - 1;
    expect(groupWindow({ ...base, left: 999_999, width: 800 })!.visible).toEqual({ from: last, to: last });
  });
});

describe("initialColumnWidth", () => {
  it("el mayor entre encabezado y contenido, con minimo y tope", () => {
    expect(initialColumnWidth(90, 120, 40)).toBe(120);
    expect(initialColumnWidth(10, 0, 40)).toBe(40);
    expect(initialColumnWidth(60, 728, 40)).toBe(280);
    expect(initialColumnWidth(650, 40, 40)).toBe(280);
  });
});

it("con un filtro disperso solo se montan los tramos con alguna fila", () => {
  const rowCount = 2000;
  const hiddenBefore = new Int32Array(rowCount + 1);
  for (let row = 0; row < rowCount; row++) hiddenBefore[row + 1] = hiddenBefore[row] + (row === 0 || row === rowCount - 1 ? 0 : 1);
  const chunks = Array.from({ length: Math.ceil(rowCount / CHUNK_ROWS) }, (_, chunk) => chunk).filter((chunk) => chunkHasRows(chunk, rowCount, hiddenBefore));
  expect(chunks).toEqual([0, Math.floor((rowCount - 1) / CHUNK_ROWS)]);
  expect(chunkHasRows(3, rowCount, null)).toBe(true);
});

it("la fila de un lugar en pantalla nunca es una oculta", () => {
  const hidden = prefix(20, new Set([0, 1, 2, 3, 4, 5, 6, 7]));
  expect([0, 1, 11, 12, -1].map((visual) => shownRowAt(visual, 20, hidden))).toEqual([8, 9, 19, null, null]);
  expect(shownRowAt(0, 2, prefix(2, new Set([0, 1])))).toBeNull();
  expect(shownRowAt(3, 20, null)).toBe(3);
});

it("de miles de filas nuevas monta las que rodean la vista, y siempre alguna", () => {
  const at = (top: number, count = 5000) => insertedWindow({ top, height: 280, rowHeight: 28, count });
  expect(at(0, 100)).toEqual({ from: 0, to: 100 });
  expect(at(-90_000)).toEqual({ from: 0, to: 8 });
  for (const top of [0, 13, 28_000, 139_720]) {
    const { from, to } = at(top);
    expect(from % 8).toBe(0);
    expect(from * 28).toBeLessThanOrEqual(top);
    expect(to * 28).toBeGreaterThanOrEqual(Math.min(5000 * 28, top + 280));
    expect(to - from).toBeLessThan(60);
  }
  expect(at(9e9)).toEqual({ from: 4992, to: 5000 });
});
