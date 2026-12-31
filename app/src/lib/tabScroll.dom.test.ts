// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tabScroll } from "./tabScroll";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("oculta el fragmento de la pestaña anterior al mostrar la activa en un mosaico estrecho", () => {
  const row = document.createElement("div");
  const previous = document.createElement("div");
  const active = document.createElement("div");
  active.className = "active";
  row.append(previous, active);
  document.body.append(row);
  row.style.scrollPaddingInlineStart = "6px";
  row.style.scrollPaddingInlineEnd = "0px";
  Object.defineProperty(row, "clientWidth", { value: 120 });
  Object.defineProperty(row, "scrollWidth", { value: 180 });
  row.scrollLeft = 65;
  row.getBoundingClientRect = () => new DOMRect(0, 0, 120, 32);
  previous.getBoundingClientRect = () => new DOMRect(-65 - (row.scrollLeft - 65), 0, 80, 32);
  active.getBoundingClientRect = () => new DOMRect(21 - (row.scrollLeft - 65), 0, 80, 32);

  const action = tabScroll(row, 0);
  vi.advanceTimersByTime(20);

  expect(row.scrollLeft).toBe(80);
  expect(previous.getBoundingClientRect().right).toBe(0);
  expect(active.getBoundingClientRect().left).toBe(6);
  action.destroy();
});

function strip() {
  const bar = document.createElement("div");
  bar.className = "tab-strip";
  const row = document.createElement("div");
  const add = document.createElement("button");
  bar.append(row, add);
  document.body.append(bar);
  Object.defineProperty(row, "clientWidth", { value: 100 });
  Object.defineProperty(row, "scrollWidth", { value: 400 });
  return { row, add, action: tabScroll(row, 0) };
}

it("la rueda la mueve desde cualquier punto de la fila y se queda en el final", () => {
  const { row, add, action } = strip();
  vi.advanceTimersByTime(20);
  add.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true }));
  vi.advanceTimersByTime(1000);
  expect(Math.round(row.scrollLeft)).toBe(120);
  add.dispatchEvent(new WheelEvent("wheel", { deltaY: 900, bubbles: true, cancelable: true }));
  vi.advanceTimersByTime(1500);
  expect(Math.round(row.scrollLeft)).toBe(300);
  action.destroy();
});

it("no toca la rueda de un menu abierto desde la fila", () => {
  const { row, add, action } = strip();
  add.className = "ui-menu";
  const event = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
  add.dispatchEvent(event);
  vi.advanceTimersByTime(500);
  expect(event.defaultPrevented).toBe(false);
  expect(row.scrollLeft).toBe(0);
  action.destroy();
});
