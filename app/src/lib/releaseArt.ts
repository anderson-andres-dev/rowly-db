// El paisaje de una version sin imagen propia: cerros hechos de celdas de
// tabla, con una luna detras. Sale de la version, asi que cada una tiene el
// suyo y siempre es el mismo. Aqui solo se calcula; lo pinta ReleaseArt.svelte.

const CELL = 24;
export const BIRD = 76;

/** Apaisado para Ajustes, casi cuadrado para el aviso de actualizacion. */
export const ART_SIZES = {
  wide: { width: 1200, height: 408 },
  tall: { width: 528, height: 552 },
} as const;

export type ArtShape = keyof typeof ART_SIZES;

export type ArtTone = "far" | "mid" | "near" | "lit" | "spark" | "star";

export interface ReleaseArt {
  /** Un trazo por tono, con todas sus celdas. */
  paths: Record<ArtTone, string>;
  moon: { x: number; y: number; radius: number };
  bird: { x: number; y: number };
  /** Cual de los colores de grafico del tema acompaña al acento (1 a 5). */
  companion: number;
}

function seedOf(version: string): number {
  let seed = 2166136261;
  for (const char of version) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return seed >>> 0;
}

/** mulberry32: basta para decorar y da lo mismo en cualquier equipo. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function cellPath(column: number, row: number): string {
  const size = CELL - 3;
  return `M${column * CELL + 1.5} ${row * CELL + 1.5}m3 0h${size - 6}q3 0 3 3v${size - 6}q0 3-3 3h${6 - size}q-3 0-3-3v${6 - size}q0-3 3-3z`;
}

export function releaseArt(version: string, shape: ArtShape = "wide"): ReleaseArt {
  const { width, height } = ART_SIZES[shape];
  const random = randomFrom(seedOf(version));
  const columns = width / CELL;
  const rows = Math.floor(height / CELL);
  const paths: Record<ArtTone, string> = { far: "", mid: "", near: "", lit: "", spark: "", star: "" };

  // Cada capa, su perfil: dos ondas con fase propia.
  const ridge = (base: number, swing: number) => {
    const [a, b, c] = [random() * 6.3, random() * 6.3, 0.7 + random() * 0.6];
    return Array.from({ length: columns }, (_, column) => {
      const at = (column / columns) * 6.3;
      return Math.round(base + swing * (0.65 * Math.sin(at * c + a) + 0.35 * Math.sin(at * 2.7 + b)));
    });
  };
  const layers = [
    { tone: "far", heights: ridge(6.4, 2.2) },
    { tone: "mid", heights: ridge(4.2, 1.8) },
    { tone: "near", heights: ridge(2.2, 1.2) },
  ] as const;

  for (let column = 0; column < columns; column++) {
    for (let level = 0; level < rows; level++) {
      const row = rows - 1 - level;
      // La capa mas cercana que llega a esta altura tapa a las otras.
      const layer = [...layers].reverse().find(({ heights }) => level < heights[column]);
      if (!layer) {
        if (level > 7 && random() < 0.025) paths.star += cellPath(column, row);
        continue;
      }
      const chance = random();
      const tone = layer.tone === "far" ? "far" : chance < 0.035 ? "spark" : chance < 0.12 ? "lit" : layer.tone;
      paths[tone] += cellPath(column, row);
    }
  }

  // La luna a un lado y el pajaro al otro, dentro de lo que se ve aunque se
  // recorten los costados.
  const moonLeft = random() < 0.5;
  const sky = height - ART_SIZES.wide.height;
  const side = (left: boolean) => width * (left ? 0.24 + random() * 0.08 : 0.68 + random() * 0.06);
  return {
    paths,
    moon: { x: Math.round(side(moonLeft)), y: Math.round(sky + 205 + random() * 25), radius: Math.round(56 + random() * 16) },
    bird: { x: Math.round(side(!moonLeft) - BIRD / 2), y: Math.round(sky / 2 + 112 + random() * 22) },
    companion: 1 + Math.floor(random() * 5),
  };
}
