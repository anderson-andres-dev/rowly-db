// Lo que las acciones del agente ven y tocan de esta ventana: los stores y
// operaciones que ya son dueños de cada cosa, leidos en el momento.
import { get } from "svelte/store";
import type { AgentWorkspace } from "$lib/agent/actions";
import type { AppWindow } from "$lib/agent/appActions";
import { AGENT_NAMES, AgentActionError } from "$lib/agent/bridge";
import type { AgentPrompts } from "$lib/agent/prompts";
import { surfaces } from "$lib/report/reports";
import { openSaved, refreshSaved, savedReports } from "$lib/report/saved";
import { surfaceControls } from "$lib/report/surfaceControls";
import { shellControls } from "$lib/shellControls";
import { openSettings } from "$lib/stores/settingsPanel";
import { checkForUpdates } from "$lib/stores/updates";
import { backendText } from "$lib/backend";
import { openConnection, spaceConnections } from "$lib/stores/connection";
import { connectionProfiles } from "$lib/stores/connectionProfiles";
import { notifyError } from "$lib/stores/notifications";
import { addResultTab, consoleOfKey, pinnedResults, resultKey, unpinnedTabs } from "$lib/stores/pinnedResults";
import {
  isQueryConsoleDirty,
  openSqlFileConsole,
  activateQueryConsole,
  consoleDisplayTitle,
  createQueryConsole,
  currentQueryConsole,
  executionForConsole,
  isSqlConsole,
  openTableConsole,
  queryConsoles,
  targetOf,
  updateQueryConsoleSql,
} from "$lib/stores/queryConsoles";
import { openSqlFileAtPath } from "$lib/sqlFiles";
import type { QueryExecutionResult } from "$lib/types";
import type { ExecutionFlow } from "$lib/workspace/executionSession";

const EDITOR_WAIT_MS = 3000;

// Lo de la vista que solo sabe el componente de la ventana.
type ViewPort = Pick<
  AppWindow,
  "terminalOpen" | "historyOpen" | "hideTerminal" | "newTerminal" | "focusEditor" | "splitEditor" | "exportResults" | "resultTab"
>;

export function createAgentWorkspace(options: {
  // El espacio de la ventana y su conexion principal, con la que trabaja.
  profileId: () => string;
  homeId: () => string;
  // El editor montado de una consola: su texto manda sobre el del store.
  // `replaceText` dice si pudo.
  editor: (id: string) => { replaceText: (text: string) => boolean } | undefined;
  showTerminal: () => void;
  results: () => Pick<ExecutionFlow, "external">;
  // Cambios sin aplicar en una pestaña de resultado.
  pendingChanges: (key: string) => number;
  prompts: AgentPrompts;
  data?: AgentWorkspace["data"];
  // La pestaña o el resultado son de la conexion de la ventana.
  visible?: (key: string) => boolean;
  view?: ViewPort;
  // Dura mas que la vista de una accion.
  resultTab?: Map<string, string>;
}): AgentWorkspace {
  const { profileId, homeId } = options;
  const tabs = () => get(queryConsoles).consoles.filter((item) => item.profileId === profileId());
  const activeTab = () => get(queryConsoles).activeByProfile[profileId()] ?? null;
  // La pestaña de resultado que el agente viene usando en cada conexion.
  const last = options.resultTab ?? new Map<string, string>();

  // La consola de esta conexion a la vista o, si no lo es, la ultima abierta.
  function resultConsole(): string {
    const consoles = tabs().filter((item) => isSqlConsole(item) && targetOf(item) === homeId());
    const active = activeTab();
    return (consoles.find((item) => item.id === active) ?? consoles.at(-1))?.id ?? createQueryConsole(profileId(), homeId());
  }

  // Una sola que se va reemplazando, sin tocar las del usuario. Otra si fijo
  // la anterior, la cerro, la edita o la esta recorriendo.
  function resultTabOf(consoleId: string): string {
    const key = last.get(homeId()) ?? null;
    const reusable =
      key !== null &&
      consoleOfKey(key) === consoleId &&
      unpinnedTabs(get(pinnedResults), consoleId).some((item) => resultKey(consoleId, item.id) === key) &&
      options.pendingChanges(key) === 0 &&
      // Paginando u ordenando: lo que llegue es de la consulta anterior.
      !executionForConsole(get(queryConsoles), key).isExecuting;
    const next = reusable ? key : resultKey(consoleId, addResultTab(consoleId, false));
    last.set(homeId(), next);
    return next;
  }

  // Una consola que no esta a la vista no tiene editor, y escribir en el
  // store perderia lo que tenia: se trae al frente y se edita ahi.
  async function setSql(id: string, sql: string) {
    if (!options.editor(id)) activateQueryConsole(profileId(), id);
    for (const deadline = Date.now() + EDITOR_WAIT_MS; Date.now() < deadline; ) {
      if (options.editor(id)?.replaceText(sql)) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new AgentActionError("not_ready", "The editor of that console did not open.", true);
  }

  const app: AppWindow | undefined = options.view && {
    ...options.view,
    // Ajustes es un modal que el agente si maneja.
    modal: () => !!document.querySelector("dialog[open]:not([data-settings])"),
    keepFocus() {
      const held = document.activeElement;
      return () => {
        if (held instanceof HTMLElement && held.isConnected && document.activeElement !== held) held.focus({ preventScroll: true });
      };
    },
    async savedReports() {
      const open = get(spaceConnections).map((item) => item.profileId);
      await refreshSaved(open.length > 0 ? open : homeId());
      return get(savedReports).items;
    },
    // Se abre con su loader; leerlo puede tardar mas que la respuesta.
    openReport: (report) => void openSaved(report).catch(notifyError),
    exportReport(kind) {
      const id = activeTab();
      const controls = id === null ? undefined : surfaceControls(id);
      if (!controls) return false;
      if (kind === "html") controls.exportHtml();
      else controls.print();
      return true;
    },
    refreshExplorer: () => shellControls()?.refreshExplorer() ?? false,
    openPicker: (kind) => shellControls()?.openPicker(kind) ?? false,
    checkUpdates() {
      openSettings("updates");
      void checkForUpdates();
    },
  };

  return {
    app,
    connection: homeId,
    connections: () =>
      get(spaceConnections).flatMap((item) => {
        const profile = get(connectionProfiles).find((candidate) => candidate.id === item.profileId);
        return profile ? [{ id: profile.id, name: profile.name, environment: profile.environment ?? null, open: item.explorer !== null }] : [];
      }),
    targetOf,
    explorer: () => openConnection(homeId())?.explorer ?? null,
    profile: () => get(connectionProfiles).find((candidate) => candidate.id === homeId()) ?? null,
    tabs,
    activeTab,
    title: (tab) => consoleDisplayTitle(tab.title),
    sql: (id) => currentQueryConsole(id)?.sql ?? "",
    openTable: (schema, table) => openTableConsole(profileId(), schema, table, homeId()),
    createConsole(sql) {
      const id = createQueryConsole(profileId(), homeId());
      if (sql) updateQueryConsoleSql(id, sql);
      return id;
    },
    focusTab: (id) => activateQueryConsole(profileId(), id),
    setSql,
    showTerminal: options.showTerminal,
    async showResult(agent, sql, response) {
      if (response.type !== "completed") return;
      const consoleId = resultConsole();
      // Sin cambiar de pestaña: el usuario sigue viendo lo que miraba, y el
      // resultado queda en el panel de la consola.
      await options.results().external(consoleId, {
        source: AGENT_NAMES[agent],
        sql,
        result: readable(response.result),
        page: response.page ?? null,
        tab: () => resultTabOf(consoleId),
      });
    },
    confirmWrite: options.prompts.confirmWrite,
    shareRows: options.prompts.shareRows,
    shareFiles: options.prompts.shareFiles,
    async proposeFile(path, contents, exists) {
      const open = tabs().find((item) => item.filePath === path);
      // Lo que el usuario escribio y no guardo no se pisa.
      if (open && isQueryConsoleDirty(open)) {
        throw new AgentActionError("unsaved_changes", "That file has unsaved changes. Ask the user to save or discard them first.", true);
      }
      if (!open && exists) await openSqlFileAtPath(profileId(), path);
      const id = tabs().find((item) => item.filePath === path)?.id ?? openSqlFileConsole(profileId(), path, "");
      await setSql(id, contents);
    },
    surfaces,
    data: options.data,
    visible: options.visible,
    loadCharts: () => import("$lib/report/chart"),
  };
}

// Lo que dice Rowly (vencio, se cancelo) llega como mensaje a traducir, con un
// codigo interno que al usuario no le sirve; lo de la base, como texto.
function readable(result: QueryExecutionResult): QueryExecutionResult {
  if (result.type !== "error") return result;
  const own = typeof (result.message as unknown) !== "string";
  return { ...result, message: backendText(result.message), ...(own ? { code: undefined } : {}) };
}
