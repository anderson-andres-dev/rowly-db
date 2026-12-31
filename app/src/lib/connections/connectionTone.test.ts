import { describe, expect, it } from "vitest";
import { CONNECTION_COLORS } from "$lib/connectionColors";
import { connectionDrivers } from "$lib/connections";
import { connectionTone } from "$lib/connections/connectionTone";
import { palettes, type ColorScheme } from "$lib/theming/palettes";

const SCHEMES: ColorScheme[] = ["dark", "light"];
const COLORS = [...CONNECTION_COLORS.map((color) => color.value), ...connectionDrivers.map((driver) => driver.tint), "#ffff00", "#ffdd88", "#ffffff", "#000000", "#00ff00", "#0000ff"];

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: string, other: string): number {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

describe("connectionTone", () => {
  it.each(SCHEMES)("%s: el logo blanco se ve en la ficha de cualquier color, y la ficha sobre el fondo", (scheme) => {
    for (const color of COLORS) {
      const { tile, ink } = connectionTone(color, scheme);
      const { surfaceContent } = palettes.rowly[scheme]!.shell;
      expect(contrast("#ffffff", tile), `${color} ficha`).toBeGreaterThanOrEqual(3);
      expect(contrast(tile, surfaceContent), `${color} fondo`).toBeGreaterThanOrEqual(3);
      expect(contrast(ink, surfaceContent), `${color} suelto`).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(SCHEMES)("%s: los que se ofrecen siguen siendo distintos", (scheme) => {
    expect(new Set(CONNECTION_COLORS.map((color) => connectionTone(color.value, scheme).tile)).size).toBe(CONNECTION_COLORS.length);
  });

  it("dos azules propios se siguen distinguiendo", () => {
    expect(connectionTone("#1e3a8a", "dark").tile).not.toBe(connectionTone("#93c5fd", "dark").tile);
  });

  it("un gris no gana color", () => {
    const { tile } = connectionTone("#808080", "dark");
    const [r, g, b] = [1, 3, 5].map((offset) => parseInt(tile.slice(offset, offset + 2), 16));
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(2);
  });
});
