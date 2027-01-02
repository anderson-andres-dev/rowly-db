// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { installDialogMotion } from "./dialogMotion";

// El navegador cierra con el segundo Esc seguido sin dejar cancelarlo: la app
// tiene que tomar cada uno y preguntar siempre.
it("cada Esc llega como un cancel que el dialogo puede rechazar", () => {
  window.matchMedia ??= (() => ({ matches: false })) as unknown as typeof window.matchMedia;
  installDialogMotion();
  document.body.innerHTML = '<dialog open><input id="field" /><div id="menu" tabindex="0"></div></dialog>';
  const dialog = document.querySelector("dialog")!;
  let asked = 0;
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    asked += 1;
  });
  const esc = (id: string) => {
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.getElementById(id)!.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(esc("field")).toBe(true);
  expect(esc("field")).toBe(true);
  expect(asked).toBe(2);
  expect(dialog.open).toBe(true);

  // Lo que un menu abierto tomo no llega al dialogo.
  document.getElementById("menu")!.addEventListener("keydown", (event) => event.preventDefault());
  esc("menu");
  expect(asked).toBe(2);
});

it("Tab da la vuelta dentro del dialogo", () => {
  const boxes = vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  document.body.innerHTML = '<button id="out"></button><dialog open><input id="first" /><button id="skip" tabindex="-1"></button><button id="last"></button><button disabled></button></dialog>';
  const tab = (id: string, shiftKey = false) => {
    document.getElementById(id)!.focus();
    const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(event);
    return document.activeElement!.id;
  };
  expect(tab("last")).toBe("first");
  expect(tab("first", true)).toBe("last");
  expect(tab("first")).toBe("first");
  boxes.mockRestore();
});
