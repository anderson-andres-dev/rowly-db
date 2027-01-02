import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetAllShortcuts, setShortcutKeys } from "./stores/shortcuts";
import { commandDefinitions } from "./workspace/commands";

// Atajos con eventos de teclado reales sobre un window y un document
// minimos: Node no tiene DOM. Que una tecla quede "tragada" (preventDefault)
// es lo que dice si la tomo Rowly o sigue su camino (el texto, el grid, el
// shell).

interface KeyInit {
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  code?: string;
  repeat?: boolean;
  inTerminal?: boolean;
  altGraph?: boolean;
}

class FakeKey extends Event {
  key: string;
  code: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  altKey: boolean;
  metaKey = false;
  isComposing = false;
  getModifierState: (modifier: string) => boolean;
  constructor(type: string, key: string, init: KeyInit = {}) {
    super(type, { cancelable: true });
    this.key = key;
    this.ctrlKey = init.ctrl ?? false;
    this.shiftKey = init.shift ?? false;
    this.altKey = init.alt ?? false;
    this.code = init.code ?? "";
    this.repeat = init.repeat ?? false;
    this.getModifierState = (modifier) => modifier === "AltGraph" && !!init.altGraph;
    // El despachador mira si la tecla viene de la terminal por el destino.
    if (init.inTerminal) {
      Object.defineProperty(this, "target", { value: { closest: (selector: string) => selector === "[data-terminal]" } });
    }
  }
}

class FakeElement {
  constructor(readonly zone: string) {}
  closest(selector: string) {
    return selector === "[data-focus-zone]" ? { dataset: { focusZone: this.zone } } : null;
  }
}

function pointAt(type: "focusin" | "pointerdown", zone: string) {
  const event = new Event(type);
  Object.defineProperty(event, "target", { value: new FakeElement(zone) });
  (g.document as EventTarget).dispatchEvent(event);
}

function focus(zone: string) {
  Object.assign(g.document as EventTarget, { activeElement: new FakeElement(zone) });
  pointAt("focusin", zone);
}

const g = globalThis as unknown as Record<string, unknown>;
let cleanup: (() => void) | undefined;
let moves: string[];
let registerCommand: typeof import("./workspace/commands").registerCommand;

beforeEach(async () => {
  g.window = new EventTarget();
  g.document = new EventTarget();
  g.Element = FakeElement;
  const zones = await import("./focusZones");
  const { installKeybindings } = await import("./keybindings");
  ({ registerCommand } = await import("./workspace/commands"));
  const uninstallZones = zones.installFocusZones(() => false);
  const uninstallKeys = installKeybindings(() => false);
  // Por encima de los de focusZones (sin zonas registradas en Node): anota
  // la direccion.
  moves = [];
  const spies = ["left", "right", "up", "down"].map((direction) =>
    registerCommand(`focus-zone-${direction}`, "global", () => void moves.push(direction)),
  );
  cleanup = () => {
    spies.forEach((spy) => spy());
    uninstallKeys();
    uninstallZones();
  };
});

afterEach(() => {
  cleanup?.();
  resetAllShortcuts();
  delete g.window;
  delete g.document;
  delete g.Element;
});

function press(key: string, init: KeyInit = {}): boolean {
  const event = new FakeKey("keydown", key, init);
  (g.window as EventTarget).dispatchEvent(event);
  return event.defaultPrevented;
}

describe("navegacion entre zonas", () => {
  it("recorre los mosaicos y permite volver al editor desde la terminal", () => {
    const chord = { ctrl: true, shift: true, inTerminal: true };
    for (const key of ["F5", "F6", "F7", "F8"]) expect(press(key, chord)).toBe(true);
    expect(moves).toEqual(["left", "up", "down", "right"]);
    const done = registerCommand("focus-editor", "global", () => void moves.push("editor"));
    expect(press("J", chord)).toBe(true);
    expect(moves.at(-1)).toBe("editor");
    done();
  });

  it("Ctrl+Alt+Shift por si solo no activa una capa de navegacion", () => {
    expect(press("ArrowDown", { ctrl: true, shift: true, alt: true })).toBe(false);
    expect(press("ArrowDown", { ctrl: true, shift: true })).toBe(false);
    expect(moves).toEqual([]);
  });

  it("un clic elige zona aunque el foco se quede en la anterior", () => {
    const calls: string[] = [];
    const done = registerCommand("submit-result-changes", "results", () => void calls.push("results"));
    focus("explorer");
    pointAt("pointerdown", "results");
    expect(press("Enter", { ctrl: true })).toBe(true);
    expect(calls).toEqual(["results"]);
    done();
  });

  it("Ctrl+Enter sigue el foco real", () => {
    const calls: string[] = [];
    const done = [
      registerCommand("execute-query", "editor", () => void calls.push("editor")),
      registerCommand("submit-result-changes", "results", () => void calls.push("results")),
    ];
    focus("editor");
    expect(press("Enter", { ctrl: true })).toBe(true);
    focus("results");
    expect(press("Enter", { ctrl: true })).toBe(true);
    expect(calls).toEqual(["editor", "results"]);
    done.forEach((remove) => remove());
  });
});

describe("la terminal", () => {
  it("solo deja pasar los atajos del panel y sus sesiones", () => {
    const allowed = new Set([
      "focus-zone-left", "focus-zone-right", "focus-zone-up", "focus-zone-down", "focus-editor",
      "toggle-terminal", "next-tab", "previous-tab", "new-terminal-session", "close-terminal-session",
      "rename-query-console", "tile-console", "untile-console", "shortcut-sheet",
      ...Array.from({ length: 9 }, (_, n) => `go-to-tab-${n + 1}`),
    ]);
    const calls: string[] = [];
    const cleanups = commandDefinitions.map(({ id, zone }) =>
      registerCommand(id, zone, () => void calls.push(id)),
    );
    focus("results");
    for (const { id, defaultKeys, aliasKeys = [] } of commandDefinitions.filter(({ zone }) => zone !== "editor")) {
      for (const keys of [defaultKeys, ...aliasKeys]) {
        const parts = keys.split("+");
        const key = parts.pop()!;
        const before = calls.length;
        expect(press(key, {
          ctrl: parts.includes("Ctrl"), shift: parts.includes("Shift"), alt: parts.includes("Alt"), inTerminal: true,
        }), keys).toBe(allowed.has(id));
        expect(calls.slice(before)).toEqual(allowed.has(id) ? [id] : []);
      }
    }
    for (const [key, init] of [
      ["t", { ctrl: true }], ["Tab", { shift: true }], ["Escape", {}], ["j", { alt: true }],
      ["Enter", { shift: true }], ["Enter", { ctrl: true }], ["w", { ctrl: true }],
    ] as const) {
      expect(press(key, { ...init, inTerminal: true })).toBe(false);
    }
    cleanups.forEach((done) => done());
  });
});

describe("atajos personalizados", () => {
  it.each(["Ctrl+D", "Ctrl+H"])("un atajo global personalizado gana al valor o alias de la zona (%s)", (keys) => {
    const calls: string[] = [];
    const cleanup = [
      registerCommand("duplicate-line", "editor", () => void calls.push("duplicate-line")),
      registerCommand("replace", "editor", () => void calls.push("replace")),
      registerCommand("toggle-sidebar", "global", () => void calls.push("toggle-sidebar")),
    ];
    focus("editor");
    setShortcutKeys("toggle-sidebar", keys);
    expect(press(keys.at(-1)!, { ctrl: true })).toBe(true);
    expect(calls).toEqual(["toggle-sidebar"]);
    cleanup.forEach((done) => done());
  });

  it("un atajo personalizado respeta AltGr y la lista de la terminal", () => {
    const done = registerCommand("query-history", "global", () => { throw new Error("atajo inesperado"); });
    setShortcutKeys("query-history", "Ctrl+Alt+J");
    expect(press("j", { ctrl: true, alt: true, altGraph: true })).toBe(false);
    setShortcutKeys("query-history", "Ctrl+T");
    expect(press("t", { ctrl: true, inTerminal: true })).toBe(false);
    done();
  });
});

describe("alias de fabrica", () => {
  it("Ctrl+PageDown hace lo mismo que Ctrl+Tab", () => {
    const calls: string[] = [];
    const done = registerCommand("next-tab", "global", () => void calls.push("next-tab"));
    expect(press("PageDown", { ctrl: true })).toBe(true);
    expect(press("Tab", { ctrl: true })).toBe(true);
    expect(calls).toEqual(["next-tab", "next-tab"]);
    done();
  });
});

describe("zonas con piezas (consolas en mosaico)", () => {
  it("el navegador de la zona va primero; en el borde, la zona vecina", async () => {
    focus("editor");
    const { moveFocus, setZoneNavigator } = await import("./focusZones");
    const piece = {};
    const asked: string[] = [];
    let edge = false;
    const done = setZoneNavigator("editor", (direction) => {
      asked.push(direction);
      return edge ? null : (piece as unknown as HTMLElement);
    });
    // Sin foco en ninguna zona se parte del editor.
    moveFocus("left");
    expect(asked).toEqual(["left"]);
    edge = true;
    moveFocus("right");
    expect(asked).toEqual(["left", "right"]);
    done();
    moveFocus("left");
    expect(asked).toEqual(["left", "right"]);
  });
});

describe("lo que manda WebKitGTK (medido con el teclado real)", () => {
  it("Ctrl+Shift+Tab llega con key Unidentified: cuenta por su code", () => {
    const calls: string[] = [];
    const done = registerCommand("previous-tab", "global", () => void calls.push("previous-tab"));
    expect(press("Unidentified", { ctrl: true, shift: true, code: "Tab" })).toBe(true);
    expect(calls).toEqual(["previous-tab"]);
    done();
  });

  it("con Ctrl+Shift sostenidos, la repeticion de Tab sin modificadores sigue siendo el atajo", () => {
    const calls: string[] = [];
    const done = registerCommand("previous-tab", "global", () => void calls.push("previous-tab"));
    press("Control", { ctrl: true, code: "ControlLeft" });
    press("Shift", { ctrl: true, shift: true, code: "ShiftLeft" });
    expect(press("Tab", { code: "Tab", repeat: true })).toBe(true);
    expect(calls).toEqual(["previous-tab"]);
    // Soltar Shift llega como CapsLock, pero con su code.
    (g.window as EventTarget).dispatchEvent(Object.assign(new FakeKey("keyup", "CapsLock", { code: "ShiftLeft" })));
    (g.window as EventTarget).dispatchEvent(Object.assign(new FakeKey("keyup", "Control", { code: "ControlLeft" })));
    expect(press("Tab", { code: "Tab" })).toBe(false);
    done();
  });

  it("perder la ventana suelta los modificadores fisicos", () => {
    press("Control", { ctrl: true, code: "ControlLeft" });
    (g.window as EventTarget).dispatchEvent(new Event("blur"));
    expect(press("Tab", { code: "Tab" })).toBe(false);
  });
});
