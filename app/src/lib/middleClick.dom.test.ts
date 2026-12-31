// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { installMiddleClickGuard } from "./middleClick";

const release = (button: number) => {
  const field = document.createElement("textarea");
  document.body.append(field);
  field.addEventListener("mouseup", (event) => event.stopPropagation());
  const event = new MouseEvent("mouseup", { button, bubbles: true, cancelable: true });
  field.dispatchEvent(event);
  return event.defaultPrevented;
};

afterEach(() => document.body.replaceChildren());

describe("installMiddleClickGuard", () => {
  it("cancela el boton central aunque el destino corte el evento, y solo ese", () => {
    const remove = installMiddleClickGuard();
    expect([release(0), release(1), release(2)]).toEqual([false, true, false]);
    remove();
    expect(release(1)).toBe(false);
  });
});
