// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { pointerDrag } from "./pointerDrag";

function start() {
  const handle = document.createElement("div");
  document.body.append(handle);
  handle.setPointerCapture = () => {};
  const move = vi.fn();
  const end = vi.fn();
  handle.addEventListener("pointerdown", (event) => pointerDrag(event, { move, end }));
  handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, buttons: 1 }));
  const fire = (type: string, buttons = 1, pointerId = 1) =>
    handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, buttons }));
  return { handle, move, end, fire };
}

afterEach(() => {
  window.dispatchEvent(new Event("blur"));
  document.body.replaceChildren();
});

describe("pointerDrag", () => {
  it.each(["pointerup", "pointercancel", "lostpointercapture"])("termina con %s y deja de seguir al puntero", (type) => {
    const { move, end, fire } = start();
    fire("pointermove");
    fire(type, 0);
    fire("pointermove");
    expect(move).toHaveBeenCalledTimes(1);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("si se pierde el soltar, el primer movimiento sin boton lo termina sin mover nada", () => {
    const { move, end, fire } = start();
    fire("pointermove", 0);
    fire("pointermove");
    expect(move).not.toHaveBeenCalled();
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("termina cuando la ventana pierde el foco", () => {
    const { end } = start();
    window.dispatchEvent(new Event("blur"));
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("ignora otro puntero", () => {
    const { move, end, fire } = start();
    fire("pointermove", 1, 2);
    fire("pointerup", 0, 2);
    expect(move).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
  });
});
