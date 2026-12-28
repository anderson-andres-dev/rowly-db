// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { squeeze, tabEnter, tabExit, unfold } from "./motion";

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

function tab() {
  const row = document.createElement("div");
  row.style.columnGap = "6px";
  const node = document.createElement("div");
  node.style.cssText = "padding: 0 4px 0 12px; border: 1px solid transparent";
  node.getBoundingClientRect = () => new DOMRect(0, 0, 120, 32);
  row.append(node);
  document.body.append(row);
  return node;
}

it("cierra progresivamente el hueco completo, incluidos borde y separacion", () => {
  const node = tab();
  const exit = tabExit(node);
  const sample = document.createElement("div");
  const occupied = (t: number) => {
    sample.style.cssText = exit.css(t);
    return parseFloat(sample.style.width) + parseFloat(sample.style.marginRight) + 6;
  };
  expect(occupied(1)).toBe(126);
  expect(occupied(0.5)).toBeLessThan(occupied(1));
  expect(occupied(0.5)).toBeGreaterThan(occupied(0));
  expect(occupied(0)).toBe(0);
  expect(node.hasAttribute("data-tab-closing")).toBe(true);
  expect(sample.style.pointerEvents).toBe("none");
});

it("la pieza que se abre parte del ancho pedido y ocupa su lugar sin saltos", () => {
  Element.prototype.animate ??= vi.fn();
  const sample = document.createElement("div");
  const width = (css: string) => { sample.style.cssText = css; return parseFloat(sample.style.maxWidth) + parseFloat(sample.style.marginRight); };
  const field = squeeze(tab(), { from: 28, to: 400 });
  expect(field.duration).toBeGreaterThan(0);
  expect([width(field.css(0)), width(field.css(1))]).toEqual([28, 400]);
  const button = squeeze(tab());
  // Cerrada devuelve tambien la separacion de la fila (6px).
  expect([width(button.css(0)), width(button.css(1))]).toEqual([-6, 120]);
});

it("una lista larga se despliega de una vez", () => {
  Element.prototype.animate ??= vi.fn();
  const list = document.createElement("ul");
  document.body.append(list);
  list.append(document.createElement("li"));
  expect(unfold(list).duration).toBeGreaterThan(0);
  for (let i = 0; i < 100; i += 1) list.append(document.createElement("li"));
  expect(unfold(list).duration).toBe(0);
});

it("omite entrada y salida cuando se pide reducir movimiento", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const node = tab();
  expect(tabEnter(node).duration).toBe(0);
  expect(tabExit(node).duration).toBe(0);
  expect(squeeze(node).duration).toBe(0);
  expect(unfold(node).duration).toBe(0);
});
