import { describe, expect, it } from "vitest";
import { appMenus, entryTarget, type MenuEntry } from "./appMenu";
import { commandAvailable, commandDefinitions, registerCommand } from "./commands";

const entries = appMenus.flatMap((menu) => menu.entries);
const entry = (command: string) => entries.find((candidate) => candidate.command === command) as MenuEntry;

describe("barra de menus", () => {
  // Los que no tienen tecla y registran +layout.svelte y +page.svelte.
  const KEYLESS = ["new-connection", "new-space", "open-recent", "new-window", "open-sql-folder", "close-connection", "quit", "open-updates", "report-problem"];

  it("cada entrada ejecuta un comando del registro o uno sin tecla conocido", () => {
    const known = new Set([...commandDefinitions.map((definition) => definition.id), ...KEYLESS]);
    for (const { command, focused } of entries) {
      for (const id of [command, ...Object.values(focused ?? {})]) expect(known.has(id), id).toBe(true);
    }
  });

  it("los comandos del editor se ejecutan en el editor, no donde estaba el foco", () => {
    for (const { command, zone } of entries) {
      if (commandDefinitions.find((definition) => definition.id === command)?.zone === "editor") expect(zone, command).toBe("editor");
    }
    expect(entryTarget(entry("execute-query"), "results")).toEqual({ command: "execute-query", zone: "editor" });
  });

  it("Guardar guarda la consola: nunca aplica los cambios del resultado", () => {
    expect(entryTarget(entry("save-query-console"), "results")).toEqual({ command: "save-query-console", zone: null });
  });

  it("Deshacer sigue al foco: el resultado o el editor", () => {
    expect(entryTarget(entry("undo"), "results")).toEqual({ command: "revert-result-changes", zone: "results" });
    expect(entryTarget(entry("undo"), "explorer")).toEqual({ command: "undo", zone: "editor" });
    expect(entryTarget(entry("undo"), null)).toEqual({ command: "undo", zone: "editor" });
  });

  it("una entrada solo esta disponible mientras alguien atiende su comando", () => {
    expect(commandAvailable("undo", "editor")).toBe(false);
    const cleanup = registerCommand("undo", "editor", () => true);
    expect(commandAvailable("undo", "editor")).toBe(true);
    expect(commandAvailable("undo", null)).toBe(false);
    cleanup();
    expect(commandAvailable("undo", "editor")).toBe(false);
  });
});
