// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { onPointerAway } from "./pointerAway";

describe("onPointerAway", () => {
  it("avisa cuando el puntero sale de la app o la ventana pierde el foco", () => {
    const listener = vi.fn();
    const release = onPointerAway(listener);

    document.documentElement.dispatchEvent(new Event("pointerleave"));
    window.dispatchEvent(new Event("blur"));
    expect(listener).toHaveBeenCalledTimes(2);
    release();
  });

  it("deja de avisar al soltarlo", () => {
    const listener = vi.fn();
    onPointerAway(listener)();

    window.dispatchEvent(new Event("blur"));
    expect(listener).not.toHaveBeenCalled();
  });
});
