// El registro de acciones del agente. No es el de teclado
// (workspace/commands.ts): cada accion recibe datos, los comprueba contra el
// estado de ESTA ventana y llama al caso de uso que ya posee la operacion.
// Rust ya valido la forma de la entrada (services/agent_tools.rs).
import { appActions, type AppWindow } from "$lib/agent/appActions";
import { AgentActionError, type AgentActionHandler, type AgentKind } from "$lib/agent/bridge";
import { tableStructure, workspaceContext } from "$lib/agent/context";
import { appGuide } from "$lib/agent/guide";
import { dataActions, similarTables } from "$lib/agent/dataActions";
import type { AgentPrompts, FilesRequest, RowsRequest, WriteRequest } from "$lib/agent/prompts";
import { surfaceActions } from "$lib/agent/surfaceActions";
import type { LiveData } from "$lib/data/liveData";
import type { Surfaces } from "$lib/report/surfaces";
import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
import { isSqlConsole, type QueryConsole } from "$lib/stores/queryConsoles";
import type { DatabaseExplorer, ExecuteQueryResponse } from "$lib/types";

// Lo que las acciones necesitan de la ventana.
export interface AgentWorkspace {
  // null sin conexion.
  explorer(): DatabaseExplorer | null;
  profile(): ConnectionProfile | null;
  // El perfil contra el que actua.
  connection?(): string;
  // Las conexiones del espacio.
  connections?(): { id: string; name: string; environment: string | null; open: boolean }[];
  // La conexion de una pestaña.
  targetOf?(tab: QueryConsole): string;
  // Las pestañas del espacio: consolas, archivos y tablas.
  tabs(): QueryConsole[];
  activeTab(): string | null;
  title(tab: QueryConsole): string;
  // El texto de una consola, con lo ultimo escrito.
  sql(id: string): string;
  openTable(schema: string, table: string): string;
  createConsole(sql: string | null): string;
  focusTab(id: string): void;
  // Como una edicion del editor, que el usuario puede deshacer.
  setSql(id: string, sql: string): Promise<void>;
  showTerminal(): void;
  // El resultado de lo que ejecuto el agente, en la pestaña de la consola.
  showResult(agent: AgentKind, sql: string, response: ExecuteQueryResponse): Promise<void>;
  confirmWrite: AgentPrompts["confirmWrite"];
  shareRows: AgentPrompts["shareRows"];
  shareFiles: AgentPrompts["shareFiles"];
  // Abre sin guardar un .sql de la carpeta del espacio, ya comprobado.
  proposeFile(path: string, contents: string, exists: boolean): Promise<void>;
  // Los reportes y explicaciones abiertos.
  surfaces: Pick<Surfaces, "lexical" | "find" | "create" | "update" | "beginUpdate" | "counted">;
  // El dibujo de los graficos, que se descarga la primera vez.
  loadCharts(): Promise<unknown>;
  // Las filas de las grillas: pasos, resaltado y cambios propuestos.
  // Falso: esa pestaña es de otra conexion y no se toca.
  visible?(key: string): boolean;
  data?: LiveData & {
    // La grilla que el usuario tiene delante, y el nombre de cualquiera.
    inSight(): string | null;
    nameOf(key: string): string;
    selectedRows(key: string): number[];
    pending(key: string): number;
    control(key: string, action: string, column?: string): Promise<string | null>;
  };
  // Manejar la aplicacion. Sin ella (pruebas de otras acciones) no hay vista
  // que contar.
  app?: AppWindow;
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

type Action = (args: never, signal: AbortSignal, agent: AgentKind) => unknown;

// `route` da la vista de la ventana contra la conexion de cada accion.
export function createAgentActions(
  workspace: AgentWorkspace,
  route?: (action: string, args: unknown) => AgentWorkspace,
): AgentActionHandler {
  return (name, args, signal, agent) => {
    try {
      const actions = actionsFor(route?.(name, args) ?? workspace);
      const action = Object.hasOwn(actions, name) ? actions[name] : undefined;
      if (!action) throw new AgentActionError("unknown_action", "This version of Rowly DB has no such action.");
      return Promise.resolve(action(args as never, signal, agent));
    } catch (error) {
      return Promise.reject(error);
    }
  };
}

function actionsFor(workspace: AgentWorkspace): Record<string, Action> {
  function connected(): DatabaseExplorer {
    const explorer = workspace.explorer();
    if (!explorer) throw new AgentActionError("no_connection", "This window has no database connection.", true);
    return explorer;
  }

  function tab(id: string): QueryConsole {
    const found = workspace.tabs().find((item) => item.id === id);
    if (!found) throw new AgentActionError("not_found", "No tab with that id is open. Read the context again.", true);
    return found;
  }

  const actions: Record<string, Action> = {
    ...surfaceActions(workspace),
    ...appActions(workspace),
    ...dataActions(workspace),
    get_app_guide: () => appGuide(),
    get_workspace_context: () => workspaceContext(workspace),
    describe_table({ schema, table }: { schema?: string; table: string }) {
      const explorer = connected();
      const target = resolveTable(explorer, table, schema);
      const found = explorer.schemas
        .find((objects) => objects.schema === target.schema)!
        .tables.find((item) => item.name === target.table)!;
      const similar = similarTables(explorer.schemas, target.schema, target.table);
      return { ...tableStructure(target.schema, found), ...(similar.length > 0 ? { similarTables: similar } : {}) };
    },
    create_console({ sql }: { sql?: string }) {
      connected();
      return { status: "created", tabId: workspace.createConsole(sql ?? null) };
    },
    async set_editor_sql({ tabId, sql }: { tabId: string; sql: string }) {
      const target = tab(tabId);
      if (!isSqlConsole(target)) throw new AgentActionError("not_a_console", "That tab has no SQL editor.");
      if (target.textPending) throw new AgentActionError("not_ready", "The text of that console is still loading.", true);
      await workspace.setSql(tabId, sql);
      return { status: "written", tabId };
    },
    focus_tab({ tabId }: { tabId: string }) {
      tab(tabId);
      workspace.focusTab(tabId);
      return { status: "focused", tabId };
    },
    // Las tres que siguen las pide Rust durante run_query, no el agente: no
    // estan entre sus herramientas.
    show_result: ({ sql, response }: { sql: string; response: ExecuteQueryResponse }, _signal, agent) =>
      workspace.showResult(agent, sql, response),
    confirm_write: (request: WriteRequest, signal, agent) => workspace.confirmWrite(agent, request, signal),
    share_rows: (request: RowsRequest, signal, agent) => workspace.shareRows(agent, request, signal),
    share_files: (request: FilesRequest, signal, agent) => workspace.shareFiles(agent, request, signal),
    async propose_file({ path, contents, exists }: { path: string; contents: string; exists: boolean }) {
      await workspace.proposeFile(path, contents, exists);
      return {};
    },
    show_terminal() {
      workspace.showTerminal();
      return { status: "shown" };
    },
    open_table({ schema, table }: { schema?: string; table: string }) {
      const target = resolveTable(connected(), table, schema);
      return { status: "opened", tabId: workspace.openTable(target.schema, target.table), ...target };
    },
  };

  return actions;
}
