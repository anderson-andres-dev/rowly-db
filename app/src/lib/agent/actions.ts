// El registro de acciones del agente. No es el de teclado
// (workspace/commands.ts): cada accion recibe datos, los comprueba contra el
// estado de ESTA ventana y llama al caso de uso que ya posee la operacion.
// Rust ya valido la forma de la entrada (services/agent_tools.rs).
import { AgentActionError, type AgentActionHandler } from "$lib/agent/bridge";
import type { DatabaseExplorer } from "$lib/types";

// Lo que las acciones necesitan de la ventana.
export interface AgentWorkspace {
  // null sin conexion.
  explorer(): DatabaseExplorer | null;
  openTable(schema: string, table: string): string;
}

export interface TableCandidate {
  schema: string;
  table: string;
  kind: string;
}

// Una tabla o vista de lo que se ve en el explorador. No distingue mayusculas,
// salvo entre las de un mismo esquema. Varias: no se elige ninguna.
export function resolveTable(explorer: DatabaseExplorer, table: string, schema?: string): TableCandidate {
  const all = explorer.schemas
    .filter((objects) => schema === undefined || objects.schema.toLowerCase() === schema.toLowerCase())
    .flatMap((objects) =>
      objects.tables.map((item) => ({ schema: objects.schema, table: item.name, kind: item.kind as string })),
    );
  const named = all.filter((item) => item.table.toLowerCase() === table.toLowerCase());
  const found = named.filter(
    (item) => item.table === table || !named.some((other) => other.schema === item.schema && other.table === table),
  );
  if (found.length === 1) return found[0];
  if (found.length > 1) {
    throw new AgentActionError("ambiguous", "Several tables match. Ask the user which one.", true, {
      candidates: found.slice(0, 20),
    });
  }
  const hidden = schema !== undefined && !explorer.schemas.some((objects) => objects.schema.toLowerCase() === schema.toLowerCase());
  if (hidden && explorer.availableSchemas.some((name) => name.toLowerCase() === schema.toLowerCase())) {
    throw new AgentActionError(
      "schema_not_visible",
      "That schema exists but is not shown in the explorer. Ask the user to show it there.",
      true,
    );
  }
  throw new AgentActionError("not_found", "No table or view with that name is visible in the explorer.", true);
}

type Action = (args: never, signal: AbortSignal) => unknown;

export function createAgentActions(workspace: AgentWorkspace): AgentActionHandler {
  function connected(): DatabaseExplorer {
    const explorer = workspace.explorer();
    if (!explorer) throw new AgentActionError("no_connection", "This window has no database connection.", true);
    return explorer;
  }

  const actions: Record<string, Action> = {
    open_table({ schema, table }: { schema?: string; table: string }) {
      const target = resolveTable(connected(), table, schema);
      return { status: "opened", tabId: workspace.openTable(target.schema, target.table), ...target };
    },
  };

  return async (name, args, signal) => {
    const action = Object.hasOwn(actions, name) ? actions[name] : undefined;
    if (!action) throw new AgentActionError("unknown_action", "This version of Rowly DB has no such action.");
    return action(args as never, signal);
  };
}
