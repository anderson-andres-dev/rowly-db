import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import { tick } from "svelte";
import { get } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentActions, type AgentWorkspace } from "./actions";
import { COMMAND_POLICIES, SETTINGS, unclassifiedCommands, type AppWindow } from "./appActions";
import { localePreference } from "$lib/i18n";
import { editorSettings } from "$lib/stores/editorSettings";
import type { QueryConsole } from "$lib/stores/queryConsoles";
import { closeSettings, openSettings, settingsPanel } from "$lib/stores/settingsPanel";
import { sidebarCollapsed } from "$lib/stores/sidebarLayout";
import { themeChoice } from "$lib/theming/theme";
import type { DatabaseExplorer } from "$lib/types";
import { commandDefinitions, registerCommand, type CommandZone } from "$lib/workspace/commands";

const explorer = { context: { engineId: "postgres", generation: 1, server: {} }, schemas: [] } as unknown as DatabaseExplorer;
const tab = (id: string, extra = {}) => ({ id, title: id, profileId: "p", sql: "", table: null, ...extra }) as unknown as QueryConsole;

const cleanups: (() => void)[] = [];
function handler(id: string, zone: CommandZone = "global", result: boolean | void = true) {
  const spy = vi.fn(() => result);
  cleanups.push(registerCommand(id, zone, spy));
  return spy;
}

afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));
beforeEach(() => {
  closeSettings();
  sidebarCollapsed.set(false);
});

function workspace(overrides: Partial<AgentWorkspace> = {}, view: Partial<AppWindow> = {}) {
  const restore = vi.fn();
  const app: AppWindow = {
    modal: () => false,
    terminalOpen: () => true,
    historyOpen: () => false,
    hideTerminal: vi.fn(),
    newTerminal: vi.fn(),
    focusEditor: vi.fn(() => true),
    keepFocus: vi.fn(() => restore),
    splitEditor: vi.fn(() => true),
    exportResults: vi.fn(() => true),
    savedReports: async () => [{ id: "r1", title: "Ventas" }] as never,
    openReport: vi.fn(),
    exportReport: vi.fn(() => true),
    resultTab: vi.fn(() => true),
    refreshExplorer: vi.fn(() => true),
    openPicker: vi.fn(() => true),
    checkUpdates: vi.fn(),
    ...view,
  };
  const run = createAgentActions({
    explorer: () => explorer,
    profile: () => null,
    tabs: () => [tab("c1"), tab("f1", { filePath: "/home/ana/privado.sql" })],
    activeTab: () => "c1",
    title: (item: QueryConsole) => item.title,
    sql: () => "",
    surfaces: { lexical: () => STANDARD_LEXICAL, find: vi.fn() },
    app,
    ...overrides,
  } as unknown as AgentWorkspace);
  return {
    app,
    restore,
    run: (name: string, args: unknown = {}) => run(name, args, new AbortController().signal, "claude") as Promise<any>,
  };
}

const action = (run: ReturnType<typeof workspace>["run"], id: string) => run("run_app_action", { id });

describe("clasificacion", () => {
  it("cada comando del registro tiene la suya y no sobra ninguna", () => {
    expect(unclassifiedCommands()).toEqual([]);
    expect(Object.keys(COMMAND_POLICIES).sort()).toEqual(commandDefinitions.map((command) => command.id).sort());
  });

  it("ningun userOnly llega a ejecutar su handler, en ninguna zona", async () => {
    const ids = Object.keys(COMMAND_POLICIES).filter((id) => COMMAND_POLICIES[id].kind === "userOnly");
    expect(ids).toEqual(expect.arrayContaining(["execute-query", "execute-script", "submit-result-changes", "delete-result-rows", "close-terminal-session"]));
    const spies = ids.flatMap((id) => (["global", "editor", "results"] as const).map((zone) => handler(id, zone)));
    const { run } = workspace();
    for (const id of ids) await expect(action(run, id)).rejects.toMatchObject({ code: "user_only" });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    await expect(action(run, "execute-query")).rejects.toMatchObject({ message: expect.stringMatching(/run_query.*Ctrl\+Enter/) });
  });

  it("guardar un archivo es del usuario; una consola sin archivo abre el dialogo", async () => {
    const save = handler("save-query-console");
    const file = workspace({ activeTab: () => "f1" });
    await expect(action(file.run, "save-query-console")).rejects.toMatchObject({ code: "user_only" });
    expect(save).not.toHaveBeenCalled();
    expect(await action(workspace().run, "save-query-console")).toEqual({ status: "waiting_for_user" });
  });
});

describe("run_app_action", () => {
  it("hace las directas y avisa las que decide el usuario", async () => {
    handler("shortcut-sheet");
    handler("open-sql-file");
    handler("close-query-console");
    const { run } = workspace();
    expect(await action(run, "shortcut-sheet")).toEqual({ status: "done" });
    expect(await action(run, "open-sql-file")).toEqual({ status: "waiting_for_user" });
    // Sin nada que perder, cerrar no pregunta.
    expect(await action(run, "close-query-console")).toEqual({ status: "done" });
    let asked = false;
    handler("close-query-console").mockImplementation(() => void (asked = true));
    expect(await action(workspace({}, { modal: () => asked }).run, "close-query-console")).toEqual({ status: "waiting_for_user" });
  });

  it("un comando de editor enfoca el editor desde la terminal y devuelve el teclado", async () => {
    const format = handler("format-sql", "editor");
    const { run, app, restore } = workspace();
    await action(run, "format-sql");
    expect(app.focusEditor).toHaveBeenCalled();
    expect(format).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalled();
  });

  it("ejecuta en la zona del comando, y una vista no se lleva el teclado", async () => {
    const find = handler("find", "editor");
    const next = handler("next-tab");
    const results = handler("next-tab", "results");
    const { run, restore } = workspace();
    await action(run, "find");
    expect(restore).not.toHaveBeenCalled();
    await action(run, "next-tab");
    expect(find).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledOnce();
    expect(results).not.toHaveBeenCalled();
    expect(restore).toHaveBeenCalled();
  });

  it("una sesion nueva de la terminal no depende de donde este el foco", async () => {
    const { run, app } = workspace();
    await action(run, "new-terminal-session");
    expect(app.newTerminal).toHaveBeenCalledOnce();
  });

  it("errores: desconocida, no disponible y con un dialogo abierto", async () => {
    await expect(action(workspace().run, "toggle-sidebarr")).rejects.toMatchObject({
      code: "unknown_action",
      details: { closest: expect.arrayContaining(["toggle-sidebar"]) },
    });
    await expect(action(workspace({ explorer: () => null }).run, "toggle-sidebar")).rejects.toMatchObject({
      code: "not_available",
      message: "No database connection.",
    });
    handler("next-result-page", "global", false);
    await expect(action(workspace().run, "next-result-page")).rejects.toMatchObject({ code: "not_available" });
    const spy = handler("shortcut-sheet");
    await expect(action(workspace({}, { modal: () => true }).run, "shortcut-sheet")).rejects.toMatchObject({ code: "dialog_open" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("Ajustes abierto no bloquea: se cierra y la accion corre", async () => {
    const spy = handler("shortcut-sheet");
    openSettings();
    expect(await action(workspace().run, "shortcut-sheet")).toEqual({ status: "done" });
    expect(get(settingsPanel).open).toBe(false);
    expect(spy).toHaveBeenCalledOnce();
  });

  it("una directa que termina en un dialogo espera al usuario", async () => {
    let open = false;
    handler("next-result-page").mockImplementation(() => void (open = true));
    expect(await action(workspace({}, { modal: () => open }).run, "next-result-page")).toEqual({ status: "waiting_for_user" });
  });

  it("partir el editor deja el teclado en la terminal aunque el grupo nuevo se enfoque despues", async () => {
    let focus = "terminal";
    const { run } = workspace({}, {
      keepFocus: () => {
        const held = focus;
        return () => (focus = held);
      },
      // Como pickTile: enfoca la pestaña nueva tras un tick.
      splitEditor: () => {
        void tick().then(() => (focus = "editor"));
        return true;
      },
    });
    await action(run, "split-editor-right");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(focus).toBe("terminal");
  });

  it("resultados, esquemas, reportes y actualizaciones usan el control de su dueño", async () => {
    const { run, app } = workspace();
    await action(run, "go-to-result-tab-3");
    expect(app.resultTab).toHaveBeenCalledWith({ index: 2 });
    expect(await action(run, "choose-schemas")).toEqual({ status: "waiting_for_user" });
    expect(app.openPicker).toHaveBeenCalledWith("schemas");
    expect(await action(run, "export-report")).toEqual({ status: "waiting_for_user" });
    expect(app.exportReport).toHaveBeenCalledWith("html");
    await action(run, "refresh-explorer");
    await action(run, "check-updates");
    expect(app.refreshExplorer).toHaveBeenCalledOnce();
    expect(app.checkUpdates).toHaveBeenCalledOnce();
    await expect(action(workspace({}, { exportReport: () => false }).run, "print-report")).rejects.toMatchObject({ code: "not_available" });
    expect(await run("open_settings", { setting: "default-page-size" })).toMatchObject({ status: "opened", section: "general" });
  });

  it("lo que no tiene tecla: explorador, reportes guardados y exportar", async () => {
    const { run, app } = workspace();
    await action(run, "hide-explorer");
    expect(get(sidebarCollapsed)).toBe(true);
    await action(run, "show-explorer");
    expect(get(sidebarCollapsed)).toBe(false);
    await action(run, "open-report:r1");
    expect(app.openReport).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }));
    await expect(action(run, "open-report:zz")).rejects.toMatchObject({ code: "unknown_action" });
    expect(await action(run, "export-results")).toEqual({ status: "waiting_for_user" });
  });
});

describe("list_app_actions", () => {
  it("dice que aplica, y no cuenta rutas ni permisos", async () => {
    const listed = await workspace().run("list_app_actions");
    const byId = Object.fromEntries(listed.actions.map((item: { id: string }) => [item.id, item]));
    expect(byId["format-sql"]).toMatchObject({ available: true, keys: "Ctrl+Shift+I" });
    expect(byId["cancel-query"]).toMatchObject({ available: false, why: "No query is running." });
    expect(byId["execute-query"]).toMatchObject({ userOnly: true, available: false });
    expect(byId["open-report:r1"].does).toContain("Ventas");
    expect(byId["go-to-tab-2"]).toBeUndefined();
    expect(listed.settings.map((item: { id: string }) => item.id)).toEqual(Object.keys(SETTINGS));
    expect(JSON.stringify(listed)).not.toContain("privado");
    expect(JSON.stringify(listed.settings)).not.toMatch(/password|permission/i);
  });
});

describe("ajustes", () => {
  it("cambia con el setter del dueño y devuelve el anterior", async () => {
    const { run } = workspace();
    const previous = get(editorSettings).indentSize;
    expect(await run("change_setting", { id: "indent-size", value: 8 })).toEqual({ status: "changed", id: "indent-size", value: 8, previous });
    expect(get(editorSettings).indentSize).toBe(8);
    await run("change_setting", { id: "language", value: "de" });
    expect(get(localePreference)).toBe("de");
    await run("change_setting", { id: "uppercase-keywords", value: false });
    expect(get(editorSettings).autoUppercaseKeywords).toBe(false);
  });

  it("valida estricto y no cambia nada", async () => {
    const { run } = workspace();
    const before = get(editorSettings);
    for (const [id, value] of [["indent-size", "8"], ["indent-size", 3], ["format-line-width", 10], ["format-line-width", 80.5], ["uppercase-keywords", "false"], ["language", "it"], ["theme", "Dracula "]]) {
      await expect(run("change_setting", { id, value }), `${id}=${value}`).rejects.toMatchObject({ code: "invalid_value" });
    }
    expect(get(editorSettings)).toEqual(before);
    await expect(run("change_setting", { id: "send-rows", value: true })).rejects.toMatchObject({ code: "unknown_setting" });
    await expect(workspace({}, { modal: () => true }).run("change_setting", { id: "indent-size", value: 2 })).rejects.toMatchObject({ code: "dialog_open" });
  });

  it("avisa que un tema solo oscuro no se aclara", async () => {
    const { run } = workspace();
    themeChoice.set({ family: "dracula", scheme: "dark" });
    expect((await run("change_setting", { id: "color-scheme", value: "light" })).note).toMatch(/only has a dark/);
    expect((await run("change_setting", { id: "theme", value: "rowly" })).note).toBeUndefined();
  });

  it("abre en la seccion de la fila, y se mueve con el panel abierto", async () => {
    const { run } = workspace();
    expect(await run("open_settings", { setting: "theme" })).toEqual({ status: "opened", section: "appearance", setting: "theme" });
    expect(get(settingsPanel)).toMatchObject({ open: true, section: "appearance", target: { setting: "theme" } });
    await run("open_settings", { section: "shortcuts" });
    expect(get(settingsPanel)).toMatchObject({ section: "shortcuts", target: null });
    await expect(run("open_settings", { setting: "nada" })).rejects.toMatchObject({ code: "unknown_setting" });
    await expect(workspace({}, { modal: () => true }).run("open_settings", {})).rejects.toMatchObject({ code: "dialog_open" });
  });

  it("cada ajuste tiene su fila marcada en la ventana", async () => {
    const { readFileSync } = await import("node:fs");
    const markup = ["SettingsPanel", "UpdatesSection"].map((name) => readFileSync(`src/lib/components/${name}.svelte`, "utf8")).join("");
    for (const id of Object.keys(SETTINGS).filter((name) => SETTINGS[name].section)) {
      expect(markup, id).toMatch(id === "theme" ? /data-setting=\{selected \? "theme"/ : new RegExp(`data-setting="${id}"`));
    }
  });
});

describe("contexto", () => {
  it("cuenta lo que esta a la vista, sin nada privado", async () => {
    themeChoice.set({ family: "rowly", scheme: "system" });
    localePreference.set("es");
    openSettings("editor");
    const { view } = await workspace().run("get_workspace_context");
    expect(view).toEqual({
      settings: "editor",
      dialogOpen: false,
      explorer: true,
      terminal: true,
      history: false,
      theme: { family: "rowly", scheme: "system" },
      language: "es",
    });
  });
});
