// El tono con que se pinta el color de una conexion. Se guarda el que se eligio;
// en pantalla conserva su matiz y toma la claridad y la intensidad del tema, asi
// que ninguno chilla ni se apaga junto a los demas.
import type { ColorScheme } from "$lib/theming/palettes";

export interface ConnectionTone {
  // Ficha con el logo blanco encima.
  tile: string;
  // Logo suelto, punto del menu y tinte de la barra.
  ink: string;
}

const TONES: Record<ColorScheme, Record<"tile" | "ink", { lightness: number; chroma: number }>> = {
  dark: { tile: { lightness: 0.57, chroma: 0.155 }, ink: { lightness: 0.78, chroma: 0.13 } },
  light: { tile: { lightness: 0.58, chroma: 0.155 }, ink: { lightness: 0.56, chroma: 0.145 } },
};

// Cuanto puede apartarse un color propio de la claridad comun: dos azules
// distintos se siguen distinguiendo.
const SPREAD = 0.05;

// Un amarillo oscuro se ve mostaza sucio: sube de claridad y se acerca al ambar.
const YELLOW = Math.PI / 2;
const YELLOW_REACH = Math.PI / 6;

function toOklch(hex: string): { lightness: number; chroma: number; hue: number } {
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const c = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { lightness: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, chroma: Math.hypot(a, c), hue: Math.atan2(c, a) };
}

function toLinear(lightness: number, chroma: number, hue: number): number[] {
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

// Un matiz que la pantalla no alcanza a esa claridad pierde intensidad, no matiz.
function toHex(lightness: number, chroma: number, hue: number): string {
  let reachable = chroma;
  while (reachable > 0 && toLinear(lightness, reachable, hue).some((value) => value < -0.0001 || value > 1.0001)) reachable -= 0.004;
  return `#${toLinear(lightness, Math.max(reachable, 0), hue)
    .map((value) => {
      const clipped = Math.min(1, Math.max(0, value));
      const encoded = clipped <= 0.0031308 ? 12.92 * clipped : 1.055 * clipped ** (1 / 2.4) - 0.055;
      return Math.round(encoded * 255).toString(16).padStart(2, "0");
    })
    .join("")}`;
}

function whiteContrast(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

export function connectionTone(color: string, scheme: ColorScheme): ConnectionTone {
  const own = toOklch(color);
  // Un gris no tiene matiz: el suyo es ruido.
  const yellow = Math.max(0, 1 - Math.abs(own.hue - YELLOW) / YELLOW_REACH) * Math.min(1, own.chroma / 0.1);
  const hue = own.hue - yellow * 0.3;
  // 0.7: la claridad media de los colores que se ofrecen.
  const offset = Math.min(SPREAD, Math.max(-SPREAD, (own.lightness - 0.7) / 4)) + yellow * 0.07;
  const paint = ({ lightness, chroma }: { lightness: number; chroma: number }) => toHex(lightness + offset, Math.min(own.chroma, chroma), hue);
  // Un amarillo claro baja hasta que se vea: el logo es blanco sobre la ficha, y
  // el fondo claro es casi blanco.
  const readable = (tone: { lightness: number; chroma: number }) => {
    let lightness = tone.lightness;
    while (whiteContrast(paint({ ...tone, lightness })) < 3.12) lightness -= 0.005;
    return paint({ ...tone, lightness });
  };
  const { tile, ink } = TONES[scheme];
  return { tile: readable(tile), ink: scheme === "light" ? readable(ink) : paint(ink) };
}
