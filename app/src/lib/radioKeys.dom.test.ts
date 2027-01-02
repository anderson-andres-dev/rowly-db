// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { radioKeys } from "./radioKeys";

it("una sola parada de Tab, y las flechas mueven y eligen", () => {
  document.body.innerHTML = `<div role="radiogroup">
    <button role="radio" aria-checked="false">a</button><button role="radio" aria-checked="true">b</button><button role="radio" aria-checked="false">c</button></div>`;
  const group = document.querySelector<HTMLElement>("div")!;
  const all = [...group.querySelectorAll<HTMLElement>("button")];
  const chosen: string[] = [];
  for (const option of all) option.addEventListener("click", () => chosen.push(option.textContent!));
  const action = radioKeys(group);
  expect(all.map((option) => option.tabIndex)).toEqual([-1, 0, -1]);
  const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  all[1].focus();
  press("ArrowRight");
  press("ArrowRight");
  expect(document.activeElement).toBe(all[0]);
  expect(chosen).toEqual(["c", "a"]);
  action.destroy();
});
