// Contra que conexion del espacio actua cada accion del agente. La nombra la
// pestaña sobre la que trabaja o el pedido; con varias, nunca se elige sola.
import { AgentActionError } from "$lib/agent/bridge";

export interface AgentConnectionInfo {
  // El perfil.
  id: string;
  open: boolean;
}

// Sin pestaña, estas necesitan saber contra que base.
const NAMED = new Set(["describe_table", "open_table", "create_console", "show_data", "create_report"]);

export interface Space {
  home: string;
  connections: AgentConnectionInfo[];
  // La conexion de una pestaña o de un resultado; null si no existe.
  targetOfTab(key: string): string | null;
}

export function connectionFor(action: string, args: unknown, space: Space): string {
  const { connection, tabId, surfaceId } = (args ?? {}) as { connection?: string | null; tabId?: string | null; surfaceId?: string };
  const key = tabId ?? surfaceId;
  const fromTab = key ? space.targetOfTab(key) : null;
  if (fromTab !== null) {
    if (connection && connection !== fromTab) {
      throw new AgentActionError("wrong_connection", "That tab works on another connection. Nothing was done.", true, { connection: fromTab });
    }
    return fromTab;
  }
  if (connection) {
    const found = space.connections.find((item) => item.id === connection);
    if (!found) throw new AgentActionError("not_found", "No connection with that id in this workspace. Read the context again.", true);
    if (!found.open) {
      throw new AgentActionError("not_connected", "That connection is not open in this window. Ask the user to expand it in the explorer.", true);
    }
    return connection;
  }
  if (space.connections.length > 1 && NAMED.has(action)) {
    throw new AgentActionError(
      "which_connection",
      "This workspace has several connections. Pass `connection` with an id from get_workspace_context. If the request does not say which one, ask the user: never pick one.",
      true,
    );
  }
  return space.home;
}
