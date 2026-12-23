// Lo que las acciones del agente ven y tocan de esta ventana: los stores y
// operaciones que ya son dueños de cada cosa, leidos en el momento.
import { get } from "svelte/store";
import type { AgentWorkspace } from "$lib/agent/actions";
import { AgentActionError } from "$lib/agent/bridge";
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

const EDITOR_WAIT_MS = 3000;

export function createAgentWorkspace(options: {
  profileId: () => string;
  // El editor montado de una consola: su texto manda sobre el del store.
  // `replaceText` dice si pudo.
  editor: (id: string) => { replaceText: (text: string) => boolean } | undefined;
  showTerminal: () => void;
}): AgentWorkspace {
  const { profileId } = options;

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
    tabs: () => get(queryConsoles).consoles.filter((item) => item.profileId === profileId()),
    activeTab: () => get(queryConsoles).activeByProfile[profileId()] ?? null,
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
  };
}
