// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { menuKeys } from "./menuKeys";

function mount(checked: string | null = "b") {
  document.body.innerHTML = `<button id="opener">abrir</button>
    <div id="menu"><button id="a">a</button><button id="off" disabled>off</button><button id="b">b</button><input id="n" /></div>`;
  if (checked) document.getElementById(checked)!.setAttribute("aria-checked", "true");
  const opener = document.getElementById("opener")!;
  const onclose = vi.fn();
  const action = menuKeys(document.getElementById("menu")!, { opener, onclose });
  return { onclose, action };
}
const focused = () => document.activeElement?.id;
function press(key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  document.activeElement!.dispatchEvent(event);
  return event;
}

afterEach(() => (document.body.innerHTML = ""));

describe("menuKeys", () => {
  it("starts on the chosen one, or on the first", () => {
    mount();
    expect(focused()).toBe("b");
    mount(null);
    expect(focused()).toBe("a");
  });

  it("arrows go round and skip what is disabled", () => {
    mount("a");
    press("ArrowDown");
    expect(focused()).toBe("b");
    press("ArrowDown");
    press("ArrowDown");
    expect(focused()).toBe("a");
    press("ArrowUp");
    expect(focused()).toBe("n");
  });

  it("Home and End go to the ends, but belong to a field while typing", () => {
    mount();
    press("Home");
    expect(focused()).toBe("a");
    press("End");
    expect(focused()).toBe("n");
    expect(press("Home").defaultPrevented).toBe(false);
    expect(focused()).toBe("n");
  });

  it("Esc closes only the menu and Tab goes on from the opener", () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    const { onclose } = mount();
    expect(press("Escape").defaultPrevented).toBe(true);
    expect(onclose).toHaveBeenCalledTimes(1);
    expect(focused()).toBe("opener");
    expect(outer).not.toHaveBeenCalled();
    document.removeEventListener("keydown", outer);

    const tab = mount();
    expect(press("Tab").defaultPrevented).toBe(false);
    expect(tab.onclose).toHaveBeenCalledTimes(1);
    expect(focused()).toBe("opener");
  });
});
