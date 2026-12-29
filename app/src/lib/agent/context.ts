// Lo que el agente puede saber de la ventana sin pedir permiso: que hay
// abierto y a que base se esta conectado. Sin filas, credenciales, rutas,
// historial ni el SQL de otras consolas.
import { get } from "svelte/store";
import type { AgentWorkspace } from "$lib/agent/actions";
import { localePreference } from "$lib/i18n";
import { executionForConsole, hasOwnGrid, isSqlConsole, queryConsoles, type QueryConsole } from "$lib/stores/queryConsoles";
import { pinnedResults, resultKey } from "$lib/stores/pinnedResults";
import { settingsPanel } from "$lib/stores/settingsPanel";
import { sidebarCollapsed } from "$lib/stores/sidebarLayout";
import { themeChoice } from "$lib/theming/theme";
import type { ExplorerTable } from "$lib/types";

// Un catalogo enorme no cabe en la ventana del modelo: pasado el limite se
// dice, y el agente pide cada tabla por su nombre.
const MAX_TABLES = 300;
const MAX_SQL = 20_000;

export function workspaceContext(workspace: AgentWorkspace) {
  const explorer = workspace.explorer();
  const profile = workspace.profile();
  const active = workspace.activeTab();
  const tabs = workspace.tabs();
  const current = tabs.find((tab) => tab.id === active);
  let room = MAX_TABLES;
  const schemas = (explorer?.schemas ?? []).map((objects) => {
    const tables = objects.tables.slice(0, room).map((table) => (table.kind === "table" ? table.name : `${table.name} (${table.kind})`));
    room -= tables.length;
    return { name: objects.schema, tables, ...(tables.length < objects.tables.length ? { totalTables: objects.tables.length } : {}) };
  });
  const sql = current && isSqlConsole(current) ? workspace.sql(current.id) : null;
  const connections = workspace.connections?.() ?? [];
  return {
    // Con varias, cada llamada nombra la suya; lo de `connection` y `schemas`
    // es de una sola.
    ...(connections.length > 1
      ? { connections: connections.map((item) => ({ connectionId: item.id, name: item.name, environment: item.environment, connected: item.open })) }
      : {}),
    connection: explorer &&
      profile && {
        ...(connections.length > 1 ? { connectionId: profile.id } : {}),
        name: profile.name,
        environment: profile.environment ?? null,
        engine: explorer.context.engineId,
        server: explorer.context.server.label,
        database: explorer.database ?? explorer.defaultSchema,
        defaultSchema: explorer.defaultSchema,
      },
    schemas,
    tabs: tabs.map((tab) => ({
      tabId: tab.id,
      type: tab.surface ?? (tab.table ? "table" : "console"),
      title: workspace.title(tab),
      ...(connections.length > 1 && workspace.targetOf ? { connectionId: workspace.targetOf(tab) } : {}),
      ...(tab.table ? { schema: tab.table.schema, table: tab.table.name } : {}),
      ...surfaceOf(workspace, tab.id),
      ...(hasOwnGrid(tab) ? rowsOf(workspace, tab.id) : resultsOf(workspace, tab.id)),
      ...(tab.id === active ? { active: true } : {}),
    })),
    // El de la consola que el usuario tiene delante, para que «esto» tenga
    // destino.
    activeSql: sql === null ? null : sql.length > MAX_SQL ? { text: cut(sql, MAX_SQL), truncated: true } : { text: sql },
    view: viewOf(workspace),
  };
}

// Que hay a la vista, para no pedir lo que ya esta. Solo nombres de paneles.
function viewOf(workspace: AgentWorkspace) {
  const panel = get(settingsPanel);
  const theme = get(themeChoice);
  return {
    settings: panel.open ? panel.section : null,
    dialogOpen: workspace.app?.modal() ?? false,
    explorer: !!workspace.explorer() && !get(sidebarCollapsed),
    terminal: workspace.app?.terminalOpen() ?? false,
    history: workspace.app?.historyOpen() ?? false,
    theme: { family: theme.family, scheme: theme.scheme },
    language: get(localePreference),
  };
}

// La pieza que el usuario señalo es «esto».
function surfaceOf(workspace: AgentWorkspace, id: string) {
  const surface = workspace.surfaces.find(id);
  if (!surface) return {};
  const selected = surface.definition.nodes.find((node) => node.id === surface.selected);
  return { surfaceId: id, revision: surface.revision, ...(selected ? { selectedNode: { id: selected.id, label: selected.label } } : {}) };
}

// En que va el trabajo sobre las filas de una grilla. Conteos y el SQL de sus
// pasos, que es del agente; ni una fila.
function rowsOf(workspace: AgentWorkspace, key: string) {
  const { data } = workspace;
  if (!data) return {};
  const { steps, at, mark, proposal, decided, saved } = data.of(key);
  data.seen(key);
  const selected = data.selectedRows(key).length;
  const pending = data.pending(key);
  const { result, columnFilters, sort } = executionForConsole(get(queryConsoles), workspace.visible?.(key) === false ? "" : key);
  const name = (column: number) => (result?.type === "resultSet" ? result.columns[column]?.name : undefined);
  return {
    // Lo que el usuario filtro u ordeno con los encabezados: solo columnas.
    ...(columnFilters.size > 0 ? { userFilteredColumns: [...columnFilters.keys()].map(name) } : {}),
    ...(sort.length > 0 ? { userSortedBy: sort.map(({ column, descending }) => `${name(column)}${descending ? " DESC" : ""}`) } : {}),
    ...(steps.length > 0 ? { steps: steps.map((step, index) => ({ label: step.label, ...(index === at ? { sql: step.sql, current: true } : {}) })) } : {}),
    ...(mark ? { markedRows: { label: mark.label, matches: mark.total } } : {}),
    ...(selected > 0 ? { selectedRows: selected } : {}),
    ...(pending > 0 ? { unappliedChanges: { rows: pending, by: !proposal ? "the user" : data.shared(key) ? "you and the user, who edited your draft" : "you" } } : {}),
    ...(decided ? { yourLastDraft: saved ? { status: decided, rowsSaved: saved.rows, ...(saved.retouched > 0 ? { changedByUser: saved.retouched } : {}) } : decided } : {}),
  };
}

// Los resultados de una consola que siguen abiertos, cada uno con su grilla.
function resultsOf(workspace: AgentWorkspace, consoleId: string) {
  const { data } = workspace;
  if (!data) return {};
  const inSight = data.inSight();
  const keys = [consoleId, ...(get(pinnedResults)[consoleId] ?? []).map((item) => resultKey(consoleId, item.id))];
  const results = keys
    .filter((key) => workspace.visible?.(key) !== false && executionForConsole(get(queryConsoles), key).result?.type === "resultSet")
    .map((key) => ({ tabId: key, title: data.nameOf(key), ...rowsOf(workspace, key), ...(key === inSight ? { inSight: true } : {}) }));
  return results.length > 0 ? { results } : {};
}

// Sin partir un caracter de dos unidades: la mitad suelta no es texto valido
// y el backend rechazaria la respuesta entera.
const cut = (text: string, limit: number) => text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");

// La estructura de una tabla, como la tiene el explorador. Sin comentarios:
// son texto libre de la base, no estructura.
export function tableStructure(schema: string, table: ExplorerTable) {
  return {
    schema,
    table: table.name,
    kind: table.kind,
    columns: table.columns.map((column) => ({
      name: column.name,
      type: column.dataType,
      ...(column.nullable ? { nullable: true } : {}),
      ...(column.isPrimaryKey ? { primaryKey: true } : {}),
    })),
    foreignKeys: table.foreignKeys.map((key) => ({ column: key.column, references: `${key.referencedSchema}.${key.referencedTable}.${key.referencedColumn}` })),
    // Solo las restricciones: un indice unico puede ser parcial y no lo dice.
    uniqueKeys: table.keys.map((key) => key.columns),
  };
}
