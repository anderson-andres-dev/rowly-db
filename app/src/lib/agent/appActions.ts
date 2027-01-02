// Lo que el agente hace con la aplicacion misma: los comandos del registro de
// teclado (workspace/commands.ts) y los ajustes de la ventana de Ajustes.
// Aqui no hay estado propio: cada cosa se lee y se cambia en su dueño.
import { tick } from "svelte";
import { get } from "svelte/store";
import type { AgentWorkspace } from "$lib/agent/actions";
import { AgentActionError } from "$lib/agent/bridge";
import type { Zone } from "$lib/focusZones";
import { LOCALES, localePreference, type LocalePreference } from "$lib/i18n";
import type { SavedReport } from "$lib/report/saved";
import type { IndentSize, IndentStyle } from "$lib/sqlIndentationConfig";
import {
  MAX_FORMATTER_LINE_WIDTH,
  MIN_FORMATTER_LINE_WIDTH,
  editorSettings,
  setAutoUppercaseKeywords,
  setFormatterAlignColumns,
  setFormatterLineWidth,
  setIndentSize,
  setIndentStyle,
  setTabNavigatesCompletion,
  type EditorSettings,
} from "$lib/stores/editorSettings";
import { GRID_ROW_STYLES, gridSettings, setGridRowStyle, type GridRowStyle } from "$lib/stores/gridSettings";
import { executionForConsole, isSqlConsole, queryConsoles, type QueryConsole } from "$lib/stores/queryConsoles";
import { closeSettings, openSettings, settingsPanel, SETTINGS_SECTIONS, type SettingsSection } from "$lib/stores/settingsPanel";
import { shortcuts } from "$lib/stores/shortcuts";
import { sidebarCollapsed } from "$lib/stores/sidebarLayout";
import { defaultPageSize, MAX_PAGE_SIZE } from "$lib/stores/resultPaging";
import { setFilePanelCollapsed } from "$lib/stores/sqlFolders";
import { updatePrefs } from "$lib/stores/updates";
import { palettes, THEME_FAMILIES, type ThemeFamily } from "$lib/theming/palettes";
import { themeChoice, type SchemePreference } from "$lib/theming/theme";
import { commandDefinitions, runCommand } from "$lib/workspace/commands";

// Lo de la ventana que no esta en un store.
export interface AppWindow {
  // Un modal que no es Ajustes.
  modal(): boolean;
  terminalOpen(): boolean;
  historyOpen(): boolean;
  hideTerminal(): void;
  newTerminal(): void;
  // false: no hay consola a la vista.
  focusEditor(): boolean;
  // Devuelve como regresar el teclado a donde esta ahora.
  keepFocus(): () => void;
  splitEditor(side: "right" | "bottom"): boolean;
  // false: no hay resultado que exportar.
  exportResults(): boolean;
  // false: la pestaña a la vista no es un reporte ni una explicacion.
  exportReport(kind: "html" | "print"): boolean;
  // La fila de pestañas del resultado: la siguiente, la anterior o la N.
  resultTab(to: { delta: 1 | -1 } | { index: number }): boolean;
  refreshExplorer(): boolean;
  openPicker(kind: "schemas" | "databases"): boolean;
  checkUpdates(): void;
  savedReports(): Promise<SavedReport[]>;
  openReport(report: SavedReport): void;
}

// Sin esto el comando no aplica; lo demas solo se sabe al intentarlo.
type Need = "connection" | "tab" | "console" | "running";

export type CommandPolicy =
  | {
      kind: "direct" | "asksUser";
      does: string;
      // Donde se busca el handler; sin ella, solo los globales.
      zone?: Zone;
      // Necesita el cursor en el editor. "back": al terminar, el teclado
      // vuelve a donde estaba.
      editor?: "stay" | "back";
      // La accion es cambiar la vista, no ir a otro sitio: no quita el
      // teclado a quien escribe.
      keepFocus?: boolean;
      needs?: Need;
    }
  | { kind: "userOnly"; does: string; instead?: string };

const direct = (does: string, extra: Partial<Extract<CommandPolicy, { kind: "direct" | "asksUser" }>> = {}): CommandPolicy => ({
  kind: "direct",
  does,
  ...extra,
});
const asks = (does: string, needs?: Need): CommandPolicy => ({ kind: "asksUser", does, needs });
const userOnly = (does: string, instead?: string): CommandPolicy => ({ kind: "userOnly", does, instead });

const RUN_QUERY = "To run SQL use run_query, which asks the user when it writes.";

const goToTab = Object.fromEntries(
  Array.from({ length: 9 }, (_, index) => [
    `go-to-tab-${index + 1}`,
    direct(`Show console tab ${index + 1}`, { keepFocus: true }),
  ]),
);

// Cada comando del registro, clasificado. Una prueba falla si aparece uno
// sin clasificar.
export const COMMAND_POLICIES: Record<string, CommandPolicy> = {
  "open-recent": userOnly("Recent items"),
  "find-next": userOnly("Next match"),
  "find-previous": userOnly("Previous match"),
  "focus-explorer": userOnly("Focus database explorer"),
  "focus-files": userOnly("Focus files"),
  "focus-editor": userOnly("Focus editor"),
  "focus-results": userOnly("Focus results"),
  "comment-line": userOnly("Toggle line comment"),
  "duplicate-line": userOnly("Duplicate line"),
  "duplicate-line-up": userOnly("Duplicate line above"),
  "delete-line": userOnly("Delete line"),
  "move-line-up": userOnly("Move line up"),
  "move-line-down": userOnly("Move line down"),
  "next-occurrence": userOnly("Select next occurrence"),
  "all-occurrences": userOnly("Select all occurrences"),
  "cursor-above": userOnly("Add cursor above"),
  "cursor-below": userOnly("Add cursor below"),
  "go-to-line": userOnly("Go to line"),
  "next-part": direct("Move the keyboard to the next part of the window"),
  "previous-part": direct("Move the keyboard to the previous part of the window"),
  "next-tab": direct("Show the next console tab", { keepFocus: true, needs: "tab" }),
  "previous-tab": direct("Show the previous console tab", { keepFocus: true, needs: "tab" }),
  "move-tab-left": direct("Move the current tab to the left", { keepFocus: true, needs: "tab" }),
  "move-tab-right": direct("Move the current tab to the right", { keepFocus: true, needs: "tab" }),
  ...goToTab,
  refresh: userOnly("Refresh the result or the explorer"),
  "toggle-sidebar": direct("Show or hide the database explorer", { keepFocus: true, needs: "connection" }),
  "toggle-terminal": direct("Show or hide the terminal panel, where you run"),
  "toggle-record-view": direct("Show the selected row of the result as a form", { needs: "tab" }),
  "find-object": { kind: "asksUser", does: "Open the finder of tables, views, routines and columns", needs: "connection" },
  find: direct("Open search in the editor or table", { zone: "editor", needs: "tab" }),
  replace: direct("Open find and replace in the editor", { zone: "editor", needs: "console" }),
  "shortcut-sheet": direct("Show or hide the keyboard shortcut list"),
  "open-settings": direct("Open the settings window"),
  "switch-connection": asks("Pick the connection the console runs against"),
  "new-query-console": direct("Create an empty SQL console", { keepFocus: true, needs: "connection" }),
  "rename-query-console": asks("Start renaming the current tab", "tab"),
  "save-query-console": direct("Save the current report. A console without a file asks where", { keepFocus: true, needs: "tab" }),
  "save-query-console-as": asks("Save the console as a .sql file", "console"),
  "open-sql-file": asks("Pick a .sql file to open"),
  "close-query-console": asks("Close the current tab, asking if something would be lost", "tab"),
  "tile-console": asks("Pick a console to show beside the current one", "tab"),
  "untile-console": direct("Take the current console out of the split", { keepFocus: true, needs: "tab" }),
  "new-terminal-session": direct("Open another shell session in the terminal"),
  "close-terminal-session": userOnly("Close the current terminal session"),
  "new-database-terminal": direct("Open a psql or mysql session in the terminal", { needs: "connection" }),
  "open-agent": asks("Open the agent picker"),
  "open-menu": userOnly("Open the menu bar"),
  undo: direct("Undo the last change in the editor", { editor: "back", needs: "console" }),
  redo: direct("Redo the last undone change in the editor", { editor: "back", needs: "console" }),
  "execute-query": userOnly("Run the statement at the cursor", RUN_QUERY),
  "execute-script": userOnly("Run the whole console", RUN_QUERY),
  "cancel-query": direct("Stop the running query", { keepFocus: true, needs: "running" }),
  "query-history": direct("Show or hide the query history", { needs: "console" }),
  "format-sql": direct("Format the SQL of the console", { editor: "back", needs: "console" }),
  "next-diagnostic": direct("Go to the next SQL error", { editor: "stay", needs: "console" }),
  "previous-diagnostic": direct("Go to the previous SQL error", { editor: "stay", needs: "console" }),
  "diagnostic-details": direct("Explain the error under the cursor", { editor: "stay", needs: "console" }),
  "apply-quick-fix": direct("Apply the quick fix under the cursor", { editor: "back", needs: "console" }),
  "open-table-definition": direct("Show the definition of the table under the cursor", { editor: "stay", needs: "console" }),
  "select-all": direct("Select all the text of the editor", { editor: "stay", needs: "console" }),
  "add-result-row": userOnly("Add a row to the result"),
  "delete-result-rows": userOnly("Mark the selected rows for deletion"),
  "revert-result-changes": userOnly("Discard the pending changes of the grid"),
  "redo-result-changes": userOnly("Redo the last undone change of the grid"),
  "submit-result-changes": userOnly("Apply the pending changes of the grid to the database"),
  "next-result-page": direct("Next page of results", { keepFocus: true, needs: "tab" }),
  "previous-result-page": direct("Previous page of results", { keepFocus: true, needs: "tab" }),
};

interface Extra {
  does: string;
  asksUser?: true;
  keepFocus?: boolean;
  needs?: Need;
  // false: ahora no aplica.
  run(app: AppWindow): boolean | void;
}

function showExplorer() {
  sidebarCollapsed.set(false);
}

const resultTab = (does: string, to: { delta: 1 | -1 } | { index: number }): Extra => ({
  does,
  keepFocus: true,
  needs: "tab",
  // La terminal tapa los resultados.
  run: (app) => {
    app.hideTerminal();
    return app.resultTab(to);
  },
});

const resultTabNumbers = Object.fromEntries(
  Array.from({ length: 9 }, (_, index) => [`go-to-result-tab-${index + 1}`, resultTab(`Show result tab ${index + 1}`, { index })]),
);

// Las que se repiten del 2 al 9 van en una linea.
const REPEATED = /^go-to-(result-)?tab-[2-9]$/;

// Lo que no tiene comando de teclado.
const EXTRAS: Record<string, Extra> = {
  "show-explorer": { does: "Show the database explorer", keepFocus: true, needs: "connection", run: showExplorer },
  "hide-explorer": { does: "Hide the database explorer", keepFocus: true, needs: "connection", run: () => sidebarCollapsed.set(true) },
  "show-files-panel": {
    does: "Show the SQL files panel under the explorer",
    keepFocus: true,
    needs: "connection",
    run: () => {
      showExplorer();
      setFilePanelCollapsed(false);
    },
  },
  "find-in-explorer": {
    does: "Put the cursor in the explorer filter",
    needs: "connection",
    run: () => {
      showExplorer();
      return runCommand("find", "explorer");
    },
  },
  "find-in-results": {
    does: "Search within the result grid",
    needs: "tab",
    run: (app) => {
      app.hideTerminal();
      return runCommand("find", "results");
    },
  },
  "split-editor-right": { does: "Split the editor with a new console on the right", keepFocus: true, needs: "tab", run: (app) => app.splitEditor("right") },
  "split-editor-down": { does: "Split the editor with a new console below", keepFocus: true, needs: "tab", run: (app) => app.splitEditor("bottom") },
  "export-results": { does: "Open the dialog to export the current result", asksUser: true, needs: "tab", run: (app) => app.exportResults() },
  "next-result-tab": resultTab("Show the next result tab", { delta: 1 }),
  "previous-result-tab": resultTab("Show the previous result tab", { delta: -1 }),
  ...resultTabNumbers,
  // Reconecta, como el boton: la respuesta sale antes de que cambie la
  // conexion.
  "refresh-explorer": {
    does: "Reload the tables of the explorer (reconnects; read the context again afterwards)",
    keepFocus: true,
    needs: "connection",
    run: (app) => app.refreshExplorer(),
  },
  "choose-schemas": {
    does: "Open the list of visible schemas",
    asksUser: true,
    needs: "connection",
    run: (app) => {
      showExplorer();
      return app.openPicker("schemas");
    },
  },
  "choose-database": {
    does: "Open the list of databases",
    asksUser: true,
    needs: "connection",
    run: (app) => {
      showExplorer();
      return app.openPicker("databases");
    },
  },
  "export-report": { does: "Save the current report as HTML", asksUser: true, needs: "tab", run: (app) => app.exportReport("html") },
  "print-report": { does: "Print the current report", asksUser: true, needs: "tab", run: (app) => app.exportReport("print") },
  "check-updates": { does: "Check for a new version and show it in settings", run: (app) => app.checkUpdates() },
  "close-settings": { does: "Close the settings window", run: () => closeSettings() },
};

const REPORT_PREFIX = "open-report:";
const MAX_REPORTS = 20;

interface Setting {
  // Sin seccion: no esta en la ventana de Ajustes.
  section?: SettingsSection;
  value(): string | number | boolean;
  options?: readonly (string | number)[];
  range?: readonly [number, number];
  set(value: never): void;
}

const editor = <K extends keyof EditorSettings>(key: K) => () => get(editorSettings)[key];
const boolean = (section: SettingsSection, value: () => unknown, set: (next: boolean) => void): Setting => ({
  section,
  value: value as () => boolean,
  set,
});

// Los de la ventana de Ajustes, con su mismo setter. Ningun permiso ni
// credencial entra aqui. El id es el data-setting de su fila.
export const SETTINGS: Record<string, Setting> = {
  language: {
    section: "general",
    value: () => get(localePreference),
    options: LOCALES,
    set: (value: LocalePreference) => localePreference.set(value),
  },
  "grid-rows": {
    section: "general",
    value: () => get(gridSettings).rowStyle,
    options: GRID_ROW_STYLES,
    set: (value: GridRowStyle) => setGridRowStyle(value),
  },
  "color-scheme": {
    section: "appearance",
    value: () => get(themeChoice).scheme,
    options: ["system", "light", "dark"],
    set: (scheme: SchemePreference) => themeChoice.update((choice) => ({ ...choice, scheme })),
  },
  theme: {
    section: "appearance",
    value: () => get(themeChoice).family,
    options: THEME_FAMILIES.map((family) => family.id),
    set: (family: ThemeFamily) => themeChoice.update((choice) => ({ ...choice, family })),
  },
  "indent-style": { section: "editor", value: editor("indentStyle"), options: ["spaces", "tabs"], set: (value: IndentStyle) => setIndentStyle(value) },
  "indent-size": { section: "editor", value: editor("indentSize"), options: [2, 4, 8], set: (value: IndentSize) => setIndentSize(value) },
  "format-line-width": {
    section: "editor",
    value: editor("formatterLineWidth"),
    range: [MIN_FORMATTER_LINE_WIDTH, MAX_FORMATTER_LINE_WIDTH],
    set: (value: number) => setFormatterLineWidth(value),
  },
  "uppercase-keywords": boolean("editor", editor("autoUppercaseKeywords"), setAutoUppercaseKeywords),
  "align-columns": boolean("editor", editor("formatterAlignColumns"), setFormatterAlignColumns),
  "tab-completion": boolean("editor", editor("tabNavigatesCompletion"), setTabNavigatesCompletion),
  // El "predeterminado" del paginador: vale para las consultas siguientes.
  "default-page-size": {
    section: "general",
    value: () => get(defaultPageSize),
    range: [1, MAX_PAGE_SIZE],
    set: (value: number) => defaultPageSize.set(value),
  },
  "check-updates-on-start": boolean(
    "updates",
    () => get(updatePrefs).autoCheck,
    (autoCheck) => updatePrefs.update((prefs) => ({ ...prefs, autoCheck })),
  ),
};

function words(id: string): string[] {
  return id.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

// Las parecidas: primero las que comparten palabras, despues por letras.
export function closest(id: string, known: string[]): string[] {
  const asked = words(id);
  const shared = (other: string) => words(other).filter((word) => asked.includes(word)).length;
  return [...known].sort((a, b) => shared(b) - shared(a) || distance(id, a) - distance(id, b)).slice(0, 4);
}

export function appActions(workspace: AgentWorkspace) {
  function app(): AppWindow {
    if (!workspace.app) throw new AgentActionError("not_available", "This window cannot be driven.");
    return workspace.app;
  }

  const activeTab = (): QueryConsole | undefined => workspace.tabs().find((tab) => tab.id === workspace.activeTab());

  // Por que no aplica ahora, o null.
  function missing(need: Need | undefined): string | null {
    const tab = activeTab();
    switch (need) {
      case "connection":
        return workspace.explorer() ? null : "No database connection.";
      case "tab":
        return tab ? null : "No tab is open.";
      case "console":
        return tab && isSqlConsole(tab) ? null : "The current tab is not a SQL console. Use focus_tab first.";
      case "running":
        return tab && executionForConsole(get(queryConsoles), tab.id).isExecuting ? null : "No query is running.";
      default:
        return null;
    }
  }

  // Guardar depende de la pestaña: un archivo en disco no se sobrescribe por
  // el agente; una consola sin archivo abre el dialogo.
  function policy(id: string): CommandPolicy {
    const base = COMMAND_POLICIES[id];
    const tab = id === "save-query-console" ? activeTab() : undefined;
    if (!tab || !isSqlConsole(tab)) return base;
    if (tab.filePath) return userOnly("Save the console over its file");
    return { kind: "asksUser", does: base.does, needs: "console" };
  }

  function keysOf(id: string): string {
    return get(shortcuts).find((shortcut) => shortcut.id === id)?.keys ?? "";
  }

  // Ajustes se cierra solo (no hay nada que perder); otro modal espera al
  // usuario.
  async function clearWay() {
    if (app().modal()) throw new AgentActionError("dialog_open", "A dialog is waiting for the user. Nothing was done.", true);
    if (!get(settingsPanel).open) return;
    closeSettings();
    // El foco vuelve a su sitio antes de anotar donde esta.
    await tick();
  }

  function unavailable(why: string): never {
    throw new AgentActionError("not_available", why, true);
  }

  // Un dialogo abierto, aunque la accion fuera directa, es del usuario.
  async function finished(asksUser: boolean, restore: (() => void) | null) {
    await tick();
    const waiting = asksUser || app().modal();
    restore?.();
    return { status: waiting ? "waiting_for_user" : "done" };
  }

  async function runRegistered(id: string) {
    const chosen = policy(id);
    if (chosen.kind === "userOnly") {
      const keys = keysOf(id);
      throw new AgentActionError(
        "user_only",
        [chosen.instead, keys ? `The user can do it with ${keys}.` : "Only the user can do it."].filter(Boolean).join(" "),
        false,
        { keys },
      );
    }
    const why = missing(chosen.needs);
    if (why) unavailable(why);
    await clearWay();
    const restore = chosen.keepFocus || chosen.editor === "back" ? app().keepFocus() : null;
    // La fila de la terminal solo responde con el foco dentro, y el agente
    // pide la sesion desde la suya.
    if (id === "new-terminal-session") app().newTerminal();
    else {
      if (chosen.editor && !app().focusEditor()) unavailable("No SQL editor is in view.");
      // Los de editor se registran en su zona, no como globales.
      if (!runCommand(id, chosen.zone ?? (chosen.editor ? "editor" : null))) {
        restore?.();
        unavailable("It does not apply right now.");
      }
    }
    // Cerrar solo pregunta si se perderia algo: lo dice el dialogo.
    return finished(chosen.kind === "asksUser" && id !== "close-query-console", restore);
  }

  async function runExtra(id: string, extra: Extra) {
    const why = missing(extra.needs);
    if (why) unavailable(why);
    await clearWay();
    const restore = extra.keepFocus ? app().keepFocus() : null;
    if (extra.run(app()) === false) {
      restore?.();
      unavailable("It does not apply right now.");
    }
    return finished(extra.asksUser === true, restore);
  }

  async function reports(): Promise<SavedReport[]> {
    if (!workspace.explorer() || !workspace.app) return [];
    return (await workspace.app.savedReports()).slice(0, MAX_REPORTS);
  }

  function setting(id: string): Setting {
    if (Object.hasOwn(SETTINGS, id)) return SETTINGS[id];
    throw new AgentActionError("unknown_setting", "No setting has that id.", true, {
      closest: closest(id, Object.keys(SETTINGS)),
    });
  }

  function validate(id: string, target: Setting, value: unknown) {
    const { options, range } = target;
    const valid = range
      ? typeof value === "number" && Number.isInteger(value) && value >= range[0] && value <= range[1]
      : options
        ? options.includes(value as string | number)
        : typeof value === "boolean";
    if (!valid) {
      throw new AgentActionError(
        "invalid_value",
        `That is not a value of "${id}". Nothing changed.`,
        true,
        range ? { range } : { options: options ?? [true, false] },
      );
    }
  }

  // Un tema solo oscuro no se aclara aunque se pida: se dice.
  function note(): { note?: string } {
    const { family, scheme } = get(themeChoice);
    if (scheme !== "light" || palettes[family].light) return {};
    return { note: `The theme "${family}" only has a dark version, so the app stays dark. Pick another theme to see light.` };
  }

  return {
    async list_app_actions() {
      const commands = Object.keys(COMMAND_POLICIES)
        .filter((id) => !REPEATED.test(id))
        .map((id) => {
          const chosen = policy(id);
          const keys = keysOf(id);
          const why = chosen.kind === "userOnly" ? null : missing(chosen.needs);
          return {
            id,
            does: id === "go-to-tab-1" ? `${chosen.does} (go-to-tab-2 to 9 alike)` : chosen.does,
            ...(keys ? { keys } : {}),
            ...(chosen.kind === "asksUser" ? { asksUser: true } : {}),
            ...(chosen.kind === "userOnly" ? { userOnly: true } : {}),
            available: chosen.kind !== "userOnly" && why === null,
            ...(why ? { why } : {}),
          };
        });
      const extras = Object.entries(EXTRAS)
        .filter(([id]) => !REPEATED.test(id))
        .map(([id, extra]) => {
        const why = missing(extra.needs);
        return {
          id,
          does: id === "go-to-result-tab-1" ? `${extra.does} (go-to-result-tab-2 to 9 alike)` : extra.does,
          ...(extra.asksUser ? { asksUser: true } : {}),
          available: why === null,
          ...(why ? { why } : {}),
        };
        });
      const saved = (await reports()).map((report) => ({
        id: REPORT_PREFIX + report.id,
        does: `Open the saved report: ${report.title}`,
        available: true,
      }));
      const settings = Object.entries(SETTINGS).map(([id, target]) => ({
        id,
        section: target.section,
        value: target.value(),
        ...(target.options ? { options: target.options } : {}),
        ...(target.range ? { range: target.range } : {}),
      }));
      return { actions: [...commands, ...extras, ...saved], settings };
    },

    async run_app_action({ id }: { id: string }) {
      if (Object.hasOwn(COMMAND_POLICIES, id)) return runRegistered(id);
      if (Object.hasOwn(EXTRAS, id)) return runExtra(id, EXTRAS[id]);
      if (id.startsWith(REPORT_PREFIX)) {
        const report = (await reports()).find((item) => REPORT_PREFIX + item.id === id);
        if (report) {
          await clearWay();
          app().openReport(report);
          return { status: "done" };
        }
      }
      throw new AgentActionError("unknown_action", "No action has that id. Read list_app_actions.", true, {
        closest: closest(id, [...Object.keys(COMMAND_POLICIES), ...Object.keys(EXTRAS)]),
      });
    },

    open_settings({ section, setting: id }: { section?: string; setting?: string }) {
      if (app().modal()) throw new AgentActionError("dialog_open", "A dialog is waiting for the user. Nothing was done.", true);
      if (section !== undefined && !(SETTINGS_SECTIONS as readonly string[]).includes(section)) {
        throw new AgentActionError("invalid_value", "No such section.", true, { options: SETTINGS_SECTIONS });
      }
      // La fila manda sobre la seccion pedida.
      const place = id ? setting(id).section : (section as SettingsSection | undefined);
      if (id && !place) unavailable(`"${id}" is not in the settings window. Use change_setting.`);
      openSettings(place, id);
      return { status: "opened", section: get(settingsPanel).section, ...(id ? { setting: id } : {}) };
    },

    change_setting({ id, value }: { id: string; value: unknown }) {
      const target = setting(id);
      validate(id, target, value);
      if (app().modal()) throw new AgentActionError("dialog_open", "A dialog is waiting for the user. Nothing changed.", true);
      const previous = target.value();
      target.set(value as never);
      return {
        status: "changed",
        id,
        value: target.value(),
        previous,
        ...(id === "theme" || id === "color-scheme" ? note() : {}),
      };
    },
  };
}

// Los comandos sin clasificar; la prueba exige que no haya.
export function unclassifiedCommands(): string[] {
  return commandDefinitions.map((command) => command.id).filter((id) => !Object.hasOwn(COMMAND_POLICIES, id));
}
