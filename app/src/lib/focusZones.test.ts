// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { focusZone, focusZoneAction, installFocusZones, recoverFocus, stepPart } from "./focusZones";

let cleanups: (() => void)[] = [];

// happy-dom no calcula cajas: todo lo montado cuenta como visible.
beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  document.body.innerHTML = `
    <div id="explorer"><button id="table">clientes</button></div>
    <div id="editor">
      <div data-tile-id="a"><div role="tablist"><button id="tab-a">1</button></div><div role="grid" tabindex="0" id="grid-a"></div></div>
      <div data-tile-id="b"><div role="grid" tabindex="0" id="grid-b"></div></div>
    </div>
    <div id="results"><div role="toolbar"><button id="tool">x</button></div><div role="grid" tabindex="0" id="grid"></div></div>
    <div data-focus-part="agent"><div data-terminal><textarea id="agent"></textarea></div></div>`;
  cleanups = [installFocusZones(() => false)];
  for (const zone of ["explorer", "editor", "results"] as const) {
    const action = focusZoneAction(document.getElementById(zone)!, { zone });
    cleanups.push(action.destroy);
  }
});
afterEach(() => {
  cleanups.forEach((cleanup) => cleanup());
  vi.restoreAllMocks();
});

const focused = () => document.activeElement?.id;

it("F6 pasa por las zonas, los grupos del mosaico y el agente, y da la vuelta", async () => {
  document.getElementById("table")!.focus();
  const seen = [];
  for (let step = 0; step < 5; step++) {
    await stepPart(1);
    seen.push(focused());
  }
  expect(seen).toEqual(["grid-a", "grid-b", "tool", "agent", "table"]);
  await stepPart(-1);
  expect(focused()).toBe("agent");
});

it("a una zona se vuelve a su contenido, no al ultimo boton de sus barras", async () => {
  document.getElementById("grid")!.focus();
  document.getElementById("tool")!.focus();
  document.getElementById("table")!.focus();
  await focusZone("results");
  expect(focused()).toBe("grid");
});

it("si lo que tenia el foco se va, vuelve a la misma zona", () => {
  document.getElementById("grid")!.focus();
  document.getElementById("tool")!.focus();
  document.getElementById("tool")!.remove();
  (document.activeElement as HTMLElement | null)?.blur?.();
  recoverFocus();
  expect(focused()).toBe("grid");
});
