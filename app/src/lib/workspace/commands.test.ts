import { describe, expect, it } from "vitest";
import { commandDefinitions, commandsCollide, registerCommand, registerCommands, runCommand, runFirstCommand } from "./commands";

describe("registro de comandos", () => {
  it("resuelve primero el handler de la zona activa y despues el global", () => {
    const calls: string[] = [];
    const cleanup = registerCommands("editor", { "t-find": () => void calls.push("editor") });
    const cleanupGlobal = registerCommand("t-find", "global", () => void calls.push("global"));
    expect(runCommand("t-find", "editor")).toBe(true);
    expect(runCommand("t-find", "results")).toBe(true);
    expect(calls).toEqual(["editor", "global"]);
    cleanup();
    cleanupGlobal();
    expect(runCommand("t-find", "editor")).toBe(false);
  });

  it("un handler que devuelve false no toma la tecla y se prueba el siguiente", () => {
    const cleanups = [
      registerCommand("t-run", "editor", () => false),
      registerCommand("t-apply", "results", () => true),
    ];
    expect(runFirstCommand(["t-run", "t-apply"], "editor")).toBeNull();
    expect(runFirstCommand(["t-run", "t-apply"], "results")).toBe("t-apply");
    cleanups.forEach((cleanup) => cleanup());
  });

  it("en la pila prueba del ultimo registrado al primero", () => {
    const calls: string[] = [];
    const first = registerCommand("t-stack", "global", () => void calls.push("primero"));
    const second = registerCommand("t-stack", "global", () => {
      calls.push("segundo");
      return false;
    });
    runCommand("t-stack", null);
    expect(calls).toEqual(["segundo", "primero"]);
    second();
    first();
  });

  it("dos atajos chocan en la misma zona o si uno es global", () => {
    expect(commandsCollide("editor", "results")).toBe(false);
    expect(commandsCollide("editor", "editor")).toBe(true);
    expect(commandsCollide("global", "results")).toBe(true);
  });

  it("las teclas de fabrica, alias incluidos, no chocan entre si", () => {
    const keysOf = (definition: (typeof commandDefinitions)[number]) => [definition.defaultKeys, ...(definition.aliasKeys ?? [])];
    for (const a of commandDefinitions) {
      for (const b of commandDefinitions) {
        if (a.id === b.id || !keysOf(a).some((keys) => keysOf(b).includes(keys))) continue;
        expect(commandsCollide(a.zone, b.zone), `${a.id} / ${b.id}`).toBe(false);
      }
    }
  });

  it("las teclas de fabrica funcionan sin AltGr ni atajos reservados", () => {
    const reserved = new Set(["Alt+Tab", "Alt+Shift+Tab", "Alt+F4", "Alt+F7", "Alt+F8"]);
    for (const { id, defaultKeys, aliasKeys = [] } of commandDefinitions) {
      for (const keys of [defaultKeys, ...aliasKeys]) {
        if (id === "toggle-terminal" && keys === "Ctrl+`" && keys !== defaultKeys) continue;
        expect(keys, id).not.toMatch(/[\[\]{}\\@#`´^]|Meta|Super|\s/);
        expect(keys, id).not.toMatch(/^Ctrl\+Alt\+(?:[A-Z]$|(?:Shift\+)?Arrow)/);
        expect(reserved.has(keys), keys).toBe(false);
      }
    }
  });
});
