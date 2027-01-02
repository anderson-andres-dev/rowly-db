// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from "vitest";
import { installMenuKey } from "./menuKey";

let cleanup: () => void;
let opened: string[];

beforeEach(() => {
  document.body.innerHTML = '<button id="row">core</button><input id="field" /><div data-terminal><textarea id="shell"></textarea></div>';
  opened = [];
  document.addEventListener("contextmenu", record);
  cleanup = installMenuKey();
});
afterEach(() => {
  cleanup();
  document.removeEventListener("contextmenu", record);
});

const record = (event: Event) => void opened.push((event.target as HTMLElement).id);

function press(id: string, key: string, init: KeyboardEventInit = {}) {
  document.getElementById(id)!.focus();
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  document.activeElement!.dispatchEvent(event);
  return event.defaultPrevented;
}

it("Menu y Shift+F10 abren el menu de lo que tiene el foco", () => {
  expect(press("row", "ContextMenu")).toBe(true);
  expect(press("row", "F10", { shiftKey: true })).toBe(true);
  expect(opened).toEqual(["row", "row"]);
});

it("F10 solo, los campos y la terminal quedan como estaban", () => {
  expect(press("row", "F10")).toBe(false);
  expect(press("field", "ContextMenu")).toBe(false);
  expect(press("shell", "F10", { shiftKey: true })).toBe(false);
  expect(opened).toEqual([]);
});

it("mantenerla apretada no abre varios", () => {
  press("row", "ContextMenu");
  expect(press("row", "ContextMenu", { repeat: true })).toBe(true);
  expect(opened).toEqual(["row"]);
});
