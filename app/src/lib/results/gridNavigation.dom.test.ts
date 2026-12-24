// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { focusBeyond } from "./gridNavigation";

describe("salir de la grilla con Tab", () => {
  let grid: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `
      <button id="far">a</button><button id="before">b</button><button disabled>c</button>
      <div id="grid" tabindex="-1"><button>orden</button><table><tr><td tabindex="0">1</td><td tabindex="0">2</td></tr></table></div>
      <button tabindex="-1">d</button><div inert><button>e</button></div><button id="after">f</button><button>g</button>`;
    grid = document.querySelector<HTMLElement>("#grid")!;
    grid.querySelector("td")!.focus();
  });

  it("adelante, al primer control que sigue; atras, al ultimo anterior", () => {
    expect(focusBeyond(grid, 1)).toBe(true);
    expect(document.activeElement?.id).toBe("after");
    expect(focusBeyond(grid, -1)).toBe(true);
    expect(document.activeElement?.id).toBe("before");
  });

  it("sin nada despues no mueve el foco", () => {
    while (grid.nextElementSibling) grid.nextElementSibling.remove();
    expect(focusBeyond(grid, 1)).toBe(false);
    expect(document.activeElement).toBe(grid.querySelector("td"));
  });
});
