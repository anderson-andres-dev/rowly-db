// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hideTooltipFor, scheduleTooltipFor, type TooltipParams } from "./tooltip";

const box = (node: HTMLElement, left: number, top: number, width: number, height: number) => {
  node.getBoundingClientRect = () =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
  return node;
};

function shown(anchor: HTMLElement, params: TooltipParams) {
  scheduleTooltipFor(anchor, params);
  vi.runAllTimers();
  const tip = document.querySelector<HTMLElement>(".app-tooltip");
  return tip?.classList.contains("visible") ? { left: parseInt(tip.style.left), top: parseInt(tip.style.top) } : null;
}

function menuAt(left: number) {
  const menu = box(document.createElement("div"), left, 100, 288, 300);
  menu.className = "ui-menu";
  const row = box(document.createElement("span"), left + 30, 200, 200, 20);
  menu.append(row);
  document.body.append(menu);
  return { menu, row };
}

describe("ubicación del tooltip", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperties(window, { innerWidth: { value: 900, configurable: true }, innerHeight: { value: 600, configurable: true } });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(220);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(26);
  });

  afterEach(() => {
    document.querySelectorAll(".ui-menu span, .ui-menu, button").forEach((node) => {
      hideTooltipFor(node as HTMLElement);
      node.remove();
    });
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("al costado del menú, del lado donde entra", () => {
    const wide = menuAt(20);
    expect(shown(wide.row, { label: "valor", placement: "beside" })).toEqual({ left: 314, top: 197 });
    hideTooltipFor(wide.row);
    wide.menu.remove();
    expect(shown(menuAt(604).row, { label: "valor", placement: "beside" })).toEqual({ left: 378, top: 197 });
  });

  it("no sale para repetir lo que ya se lee entero", () => {
    const button = box(document.body.appendChild(document.createElement("button")), 10, 10, 200, 20);
    button.textContent = "Ingresos de diciembre";
    expect(shown(button, "Ingresos de diciembre")).toBeNull();
    expect(shown(button, { label: "Ingresos de diciembre", note: "CORE TEST" })).not.toBeNull();
    hideTooltipFor(button);
    Object.defineProperty(button, "scrollWidth", { value: 300 });
    expect(shown(button, "Ingresos de diciembre")).not.toBeNull();
  });

  it("con un menú abierto, lo de afuera no muestra el suyo", () => {
    const outside = box(document.body.appendChild(document.createElement("button")), 10, 10, 20, 20);
    expect(shown(outside, "Ordenar")).not.toBeNull();
    hideTooltipFor(outside);
    const { menu } = menuAt(20);
    expect(shown(outside, "Ordenar")).toBeNull();
    menu.remove();
  });
});
