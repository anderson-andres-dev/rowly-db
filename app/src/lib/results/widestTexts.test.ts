import { describe, expect, it } from "vitest";
import { displayedText, widestTexts } from "./widestTexts";

const measure = (character: string) => 4 + ((character.codePointAt(0)! * 7) % 9);

// Lo mismo, caracter a caracter y sin atajos.
function plain(rows: (string | null)[][], column: number): number[] {
  return rows
    .map((row) => row[column])
    .filter((value): value is string => !!value)
    .map((value) => [...displayedText(value)].reduce((sum, character) => sum + measure(character), 0))
    .sort((a, b) => b - a)
    .slice(0, 3);
}

const TEXTS = ["", null, "abc", "Año 2026", "a  b", "a\tb\nc", " x", "\u00a0\u00a0y", "\u00a0z", "日本語", "👩‍💻 hola", "e\u0301", "0123456789", "\u0085", "fin\r\n", "ÿÿÿ", "Ω"];

describe("widestTexts", () => {
  it("elige los mismos que sumando cada caracter, con cualquier texto", () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647);
    const rows = Array.from({ length: 400 }, () =>
      Array.from({ length: 6 }, () => {
        const parts = Array.from({ length: (random() % 3) + 1 }, () => TEXTS[random() % TEXTS.length]);
        return parts.includes(null) ? null : parts.join("");
      }),
    );
    const { widest, hasNull } = widestTexts(rows, 6, measure);
    for (let column = 0; column < 6; column++) {
      expect(widest[column].map(({ estimate }) => estimate).sort((a, b) => b - a)).toEqual(plain(rows, column));
      expect(widest[column].every(({ text }) => text === displayedText(text))).toBe(true);
      expect(hasNull[column]).toBe(true);
    }
  });

  it("una fila mas corta que las columnas cuenta como NULL", () => {
    expect(widestTexts([["a"]], 2, measure)).toEqual({ widest: [[{ estimate: measure("a"), text: "a" }], []], hasNull: [false, true] });
  });
});
