// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { edgeFade, scrollFade } from "./scrollFade";

// Como el navegador: observar avisa de la primera medida.
vi.stubGlobal(
  "ResizeObserver",
  class {
    constructor(private notify: () => void) {}
    observe() {
      this.notify();
    }
    disconnect() {}
  },
);

function box(size: { clientHeight: number; scrollHeight: number; clientWidth?: number; scrollWidth?: number }) {
  const parent = document.createElement("div");
  const node = document.createElement("div");
  parent.append(node);
  for (const [key, value] of Object.entries({ clientWidth: 100, scrollWidth: 100, ...size })) Object.defineProperty(node, key, { value });
  return { parent, node, scroll: (top: number) => ((node.scrollTop = top), node.dispatchEvent(new Event("scroll"))) };
}

it("solo se desvanece el lado donde queda contenido", () => {
  const { node, scroll } = box({ clientHeight: 100, scrollHeight: 300 });
  scrollFade(node);
  const sides = () => [...node.classList].filter((name) => name.startsWith("fade-"));
  expect(sides()).toEqual(["fade-bottom"]);
  scroll(50);
  expect(sides().sort()).toEqual(["fade-bottom", "fade-top"]);
  scroll(200);
  expect(sides()).toEqual(["fade-top"]);
});

it("los velos no se ven sin desborde y se van con la superficie", () => {
  const { parent, node } = box({ clientHeight: 100, scrollHeight: 100, scrollWidth: 400 });
  const fades = edgeFade(node, ["bottom", "right"]);
  expect([...parent.querySelectorAll(".edge-fade.shown")].map((veil) => veil.className)).toEqual(["edge-fade right shown"]);
  fades.destroy();
  expect(parent.children.length).toBe(1);
});
