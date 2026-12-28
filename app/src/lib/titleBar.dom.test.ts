// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { inTitleBar, titleBarSlot } from "./titleBar";

const setup = () => {
  const bar = document.body.appendChild(document.createElement("div"));
  const home = document.body.appendChild(document.createElement("div"));
  const node = home.appendChild(document.createElement("div"));
  return { bar, home, node };
};

describe("inTitleBar", () => {
  it("sube a la barra mientras esta habilitado y vuelve al deshabilitar", () => {
    const { bar, home, node } = setup();
    const slot = titleBarSlot(bar);
    const action = inTitleBar(node, true);
    expect(node.parentElement).toBe(bar);
    action.update(false);
    expect(node.parentElement).toBe(home);
    action.destroy();
    slot.destroy();
  });

  it("espera al hueco, y no deja el nodo suelto al desmontar", () => {
    const { bar, home, node } = setup();
    const action = inTitleBar(node, true);
    expect(node.parentElement).toBe(home);
    const slot = titleBarSlot(bar);
    expect(node.parentElement).toBe(bar);
    action.destroy();
    expect(bar.childElementCount).toBe(0);
    slot.destroy();
  });
});
