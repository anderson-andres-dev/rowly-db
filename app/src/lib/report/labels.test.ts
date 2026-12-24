import { describe, expect, it } from "vitest";
import { translate } from "$lib/i18n";
import { formatNumber, variation } from "./labels";

const t = ((key: string, params?: Record<string, string>) => `${key.split(".")[1]} ${Object.values(params ?? {}).join(" ")}`) as typeof translate;
const against = (value: number, before: number, unit?: string) => variation(value, before, unit, "2026-11", t, "es");

describe("la cifra contra el mes anterior", () => {
  it("en porcentaje; menos de uno lleva su decimal y sin cambio lo dice", () => {
    expect(against(97, 100)).toEqual({ text: "versus ▼ 3\u00a0% oct", tone: "down" });
    expect(against(100.4, 100)).toEqual({ text: "versus ▲ 0,4\u00a0% oct", tone: "up" });
    expect(against(100.01, 100)).toEqual({ text: "sameAs oct", tone: "same" });
  });

  it("un porcentaje se compara en puntos, y sin mes anterior no se compara", () => {
    expect(against(82.2, 83.4, "%")).toEqual({ text: "versus ▼ points 1,2 oct", tone: "down" });
    expect(against(5, 0)).toBe(null);
  });
});

it("las cifras de una lista llevan los mismos decimales", () => {
  expect([1801, 978.5].map((value) => formatNumber(value, "es", [1801, 978.5]))).toEqual(["1.801", "979"]);
  expect([545, 540.5].map((value) => formatNumber(value, "es", [545, 540.5]))).toEqual(["545,0", "540,5"]);
});
