// Lo que el agente puede saber de la ventana sin pedir permiso: que hay
// abierto y a que base se esta conectado. Sin filas, credenciales, rutas,
// historial ni el SQL de otras consolas.
import type { AgentWorkspace } from "$lib/agent/actions";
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
  const sql = current && !current.table ? workspace.sql(current.id) : null;
  return {
    connection: explorer &&
      profile && {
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
      type: tab.table ? "table" : "console",
      title: workspace.title(tab),
      ...(tab.table ? { schema: tab.table.schema, table: tab.table.name } : {}),
      ...(tab.id === active ? { active: true } : {}),
    })),
    // El de la consola que el usuario tiene delante, para que «esto» tenga
    // destino.
    activeSql: sql === null ? null : sql.length > MAX_SQL ? { text: cut(sql, MAX_SQL), truncated: true } : { text: sql },
  };
}

// Sin partir un caracter de dos unidades: la mitad suelta no es texto valido
// y el backend rechazaria la respuesta entera.
const cut = (text: string, limit: number) => text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");

// La estructura de una tabla, como la tiene el explorador.
export function tableStructure(schema: string, table: ExplorerTable) {
  return {
    schema,
    table: table.name,
    kind: table.kind,
    ...(table.comment ? { comment: table.comment } : {}),
    columns: table.columns.map((column) => ({
      name: column.name,
      type: column.dataType,
      ...(column.nullable ? { nullable: true } : {}),
      ...(column.isPrimaryKey ? { primaryKey: true } : {}),
      ...(column.comment ? { comment: column.comment } : {}),
    })),
    foreignKeys: table.foreignKeys.map((key) => ({ column: key.column, references: `${key.referencedSchema}.${key.referencedTable}.${key.referencedColumn}` })),
    // Solo las restricciones: un indice unico puede ser parcial y no lo dice.
    uniqueKeys: table.keys.map((key) => key.columns),
  };
}
