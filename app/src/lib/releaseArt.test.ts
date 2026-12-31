import { describe, expect, it } from "vitest";
import { ART_SIZES, BIRD, releaseArt, type ArtShape } from "./releaseArt";

const VERSIONS = ["0.1.0", "0.2.4", "0.4.1", "0.4.2", "0.5.0", "1.0.0"];

describe("arte de una version sin imagen", () => {
  it("la misma version da siempre el mismo dibujo, y otra, uno distinto", () => {
    expect(releaseArt("0.4.2")).toEqual(releaseArt("0.4.2"));
    expect(new Set(VERSIONS.map((version) => JSON.stringify(releaseArt(version)))).size).toBe(VERSIONS.length);
  });

  const drawings = VERSIONS.flatMap((version) => (["wide", "tall"] as ArtShape[]).map((shape) => [version, shape] as const));

  it.each(drawings)("%s %s: tiene cerros, y luna y pajaro caben sin encimarse", (version, shape) => {
    const { width } = ART_SIZES[shape];
    const { paths, moon, bird, companion } = releaseArt(version, shape);
    for (const tone of ["far", "mid", "near", "lit"] as const) expect(paths[tone], tone).not.toBe("");
    expect(moon.y - moon.radius).toBeGreaterThan(0);
    expect(moon.x - moon.radius).toBeGreaterThan(0);
    expect(moon.x + moon.radius).toBeLessThan(width);
    expect(Math.abs(moon.x - (bird.x + BIRD / 2))).toBeGreaterThan(moon.radius + BIRD / 2);
    expect(bird.x).toBeGreaterThan(0);
    expect(bird.x + BIRD).toBeLessThan(width);
    expect(companion).toBeGreaterThanOrEqual(1);
    expect(companion).toBeLessThanOrEqual(5);
  });
});
