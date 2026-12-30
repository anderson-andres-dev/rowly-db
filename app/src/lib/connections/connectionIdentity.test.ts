import { describe, expect, it } from "vitest";
import { readableTextColor } from "$lib/connections/connectionIdentity";

describe("readableTextColor", () => {
  it("elige texto claro sobre colores oscuros y oscuro sobre claros", () => {
    expect(readableTextColor("#3b82f6")).toBe("#ffffff");
    expect(readableTextColor("#000000")).toBe("#ffffff");
    expect(readableTextColor("#eab308")).toBe("#111827");
    expect(readableTextColor("#ffffff")).toBe("#111827");
  });
});
