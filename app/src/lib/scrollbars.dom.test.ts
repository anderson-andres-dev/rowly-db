// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installScrollbars, thumbGeometry } from "./scrollbars";

let uninstall: () => void;

function panel(className = "") {
  const parent = document.createElement("div");
  const scroller = document.createElement("div");
  scroller.className = className;
  scroller.style.overflowX = "auto";
  scroller.style.overflowY = "auto";
  for (const [name, value] of Object.entries({ clientHeight: 200, scrollHeight: 1000, clientWidth: 300, scrollWidth: 300 })) {
    Object.defineProperty(scroller, name, { value });
  }
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200);
  parent.append(scroller);
  document.body.append(parent);
  return { parent, scroller, layer: () => parent.querySelector(".scroll-layer") };
}

const over = (target: Element) => target.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, buttons: 0 }));
const move = (x: number, y: number) => document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: y }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  uninstall = installScrollbars();
});

afterEach(() => {
  uninstall();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("thumbGeometry", () => {
  it("is proportional, reaches both ends and never gets too small to grab", () => {
    expect(thumbGeometry(100, 400, 0, 200)).toEqual({ size: 50, offset: 0 });
    expect(thumbGeometry(100, 400, 300, 200)).toEqual({ size: 50, offset: 150 });
    expect(thumbGeometry(100, 100_000, 0, 200)?.size).toBe(28);
  });

  it("does not exist without overflow", () => {
    expect(thumbGeometry(100, 100, 0, 200)).toBeNull();
  });
});

describe("scrollbars", () => {
  it("shows in the panel under the pointer and leaves nothing behind", () => {
    const { scroller, layer } = panel();
    over(scroller);
    expect(layer()?.classList.contains("shown")).toBe(false);
    vi.advanceTimersByTime(100);
    expect(layer()?.classList.contains("shown")).toBe(true);
    over(document.body);
    vi.advanceTimersByTime(600);
    expect(layer()).toBeNull();
  });

  it("does not light up when the pointer only crosses the panel", () => {
    const { scroller, layer } = panel();
    over(scroller);
    vi.advanceTimersByTime(40);
    over(document.body);
    vi.advanceTimersByTime(200);
    expect(layer()?.classList.contains("shown")).toBe(false);
  });

  it("widens only when the pointer stays by the edge", () => {
    const { scroller, layer } = panel();
    const wide = () => layer()!.querySelector(".vertical")!.classList.contains("wide");
    over(scroller);
    move(295, 50);
    vi.advanceTimersByTime(50);
    move(100, 50);
    vi.advanceTimersByTime(400);
    expect(wide()).toBe(false);
    move(295, 50);
    vi.advanceTimersByTime(150);
    expect(wide()).toBe(true);
  });

  it("keeps quiet when something scrolls by itself, and answers to the keyboard", () => {
    const { scroller, layer } = panel();
    scroller.dispatchEvent(new Event("scroll"));
    expect(layer()).toBeNull();
    scroller.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
    scroller.dispatchEvent(new Event("scroll"));
    expect(layer()?.classList.contains("shown")).toBe(true);
    vi.advanceTimersByTime(1500);
    expect(layer()).toBeNull();
  });

  it("leaves tab strips alone", () => {
    const { scroller, layer } = panel("result-tabs-scroll");
    over(scroller);
    expect(layer()).toBeNull();
  });
});
