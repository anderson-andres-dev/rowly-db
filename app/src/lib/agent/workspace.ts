// Lo que las acciones del agente ven y tocan de esta ventana: los stores y
// operaciones que ya son dueños de cada cosa, leidos en el momento.
import { get } from "svelte/store";
import type { AgentWorkspace } from "$lib/agent/actions";
import { activeProfile, databaseExplorer } from "$lib/stores/connection";
import {
  activateQueryConsole,
  consoleDisplayTitle,
  createQueryConsole,
  currentQueryConsole,
  openTableConsole,
  queryConsoles,
  updateQueryConsoleSql,
} from "$lib/stores/queryConsoles";

export function createAgentWorkspace(options: {
  profileId: () => string;
  // El editor montado de una consola: su texto manda sobre el del store.
  editor: (id: string) => { replaceText: (text: string) => void } | undefined;
  showTerminal: () => void;
}): AgentWorkspace {
  const { profileId } = options;

  function setSql(id: string, sql: string) {
    const editor = options.editor(id);
    if (editor) editor.replaceText(sql);
    else updateQueryConsoleSql(id, sql);
  }

  return {
    explorer: () => get(databaseExplorer),
    profile: () => get(activeProfile),
    tabs: () => get(queryConsoles).consoles.filter((item) => item.profileId === profileId()),
    activeTab: () => get(queryConsoles).activeByProfile[profileId()] ?? null,
    title: (tab) => consoleDisplayTitle(tab.title),
    sql: (id) => currentQueryConsole(id)?.sql ?? "",
    openTable: (schema, table) => openTableConsole(profileId(), schema, table),
    createConsole(sql) {
      const id = createQueryConsole(profileId());
      if (sql) setSql(id, sql);
      return id;
    },
    focusTab: (id) => activateQueryConsole(profileId(), id),
    setSql,
    showTerminal: options.showTerminal,
  };
}
