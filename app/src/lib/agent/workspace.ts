// Lo que las acciones del agente ven y tocan de esta ventana: los stores y
// operaciones que ya son dueños de cada cosa, leidos en el momento.
import { get } from "svelte/store";
import type { AgentWorkspace } from "$lib/agent/actions";
import { AGENT_NAMES, AgentActionError } from "$lib/agent/bridge";
import type { AgentPrompts } from "$lib/agent/prompts";
import { surfaces } from "$lib/report/reports";
import { backendText } from "$lib/backend";
import { activeProfile, databaseExplorer } from "$lib/stores/connection";
import { addResultTab, consoleOfKey, pinnedResults, resultKey, unpinnedTabs } from "$lib/stores/pinnedResults";
import {
  activateQueryConsole,
  consoleDisplayTitle,
  createQueryConsole,
  currentQueryConsole,
  executionForConsole,
  isSqlConsole,
  openTableConsole,
  queryConsoles,
  updateQueryConsoleSql,
} from "$lib/stores/queryConsoles";
import type { QueryExecutionResult } from "$lib/types";
import type { ExecutionFlow } from "$lib/workspace/executionSession";

const EDITOR_WAIT_MS = 3000;

export function createAgentWorkspace(options: {
  profileId: () => string;
  // El editor montado de una consola: su texto manda sobre el del store.
  // `replaceText` dice si pudo.
  editor: (id: string) => { replaceText: (text: string) => boolean } | undefined;
  showTerminal: () => void;
  results: () => Pick<ExecutionFlow, "external">;
  // Cambios sin aplicar en una pestaña de resultado.
  pendingChanges: (key: string) => number;
  prompts: AgentPrompts;
}): AgentWorkspace {
  const { profileId } = options;
  const tabs = () => get(queryConsoles).consoles.filter((item) => item.profileId === profileId());
  const activeTab = () => get(queryConsoles).activeByProfile[profileId()] ?? null;
  // La pestaña de resultado que el agente viene usando.
  let resultTab: string | null = null;

  // La consola a la vista o, si hay una tabla, la ultima que se abrio.
  function resultConsole(): string {
    const consoles = tabs().filter(isSqlConsole);
    const active = activeTab();
    return (consoles.find((item) => item.id === active) ?? consoles.at(-1))?.id ?? createQueryConsole(profileId());
  }

  // Una sola que se va reemplazando, sin tocar las del usuario. Otra si fijo
  // la anterior, la cerro, la edita o la esta recorriendo.
  function resultTabOf(consoleId: string): string {
    const key = resultTab;
    const reusable =
      key !== null &&
      consoleOfKey(key) === consoleId &&
      unpinnedTabs(get(pinnedResults), consoleId).some((item) => resultKey(consoleId, item.id) === key) &&
      options.pendingChanges(key) === 0 &&
      // Paginando u ordenando: lo que llegue es de la consulta anterior.
      !executionForConsole(get(queryConsoles), key).isExecuting;
    resultTab = reusable ? key : resultKey(consoleId, addResultTab(consoleId, false));
    return resultTab;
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

  return {
    explorer: () => get(databaseExplorer),
    profile: () => get(activeProfile),
    tabs,
    activeTab,
    title: (tab) => consoleDisplayTitle(tab.title),
    sql: (id) => currentQueryConsole(id)?.sql ?? "",
    openTable: (schema, table) => openTableConsole(profileId(), schema, table),
    createConsole(sql) {
      const id = createQueryConsole(profileId());
      if (sql) updateQueryConsoleSql(id, sql);
      return id;
    },
    focusTab: (id) => activateQueryConsole(profileId(), id),
    setSql,
    showTerminal: options.showTerminal,
    async showResult(agent, sql, response) {
      if (response.type !== "completed") return;
      const consoleId = resultConsole();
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
    surfaces,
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
