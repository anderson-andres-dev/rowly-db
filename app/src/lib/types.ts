import type { ConnectionDriver } from "$lib/connections";

export interface CatalogColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  comment?: string | null;
}

// Metadata de catalogo emparejada a una columna del RESULTADO de una
// consulta (por nombre, contra la tabla principal del FROM) — no viene del
// backend en QueryColumn, se resuelve en el frontend a partir de lo que ya
// hay en catalogTables. Ver Workspace.svelte.
export interface ColumnCatalogInfo {
  isPrimaryKey: boolean;
  isForeignKey: boolean;
  comment?: string;
}

export interface ForeignKey {
  // El del constraint: las filas de una clave de varias columnas lo comparten.
  name?: string;
  column: string;
  // Sin el, el de la misma tabla.
  referencedSchema?: string;
  referencedTable: string;
  referencedColumn: string;
}

export interface CatalogTable {
  schema: string;
  name: string;
  columns: CatalogColumn[];
  foreignKeys: ForeignKey[];
}

// --- Explorador de base de datos -------------------------------------------
// Espejo de SchemaObjects y compañia en khipu-driver-core (serde camelCase).
// A diferencia de CatalogTable (pensado para el autocompletado), trae todo
// lo que muestra el arbol del sidebar: tipo de relacion, claves, indices,
// triggers, rutinas...

export type RelationKind = "table" | "view" | "materializedView";

export interface ExplorerColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  comment?: string | null;
}

export interface ExplorerForeignKey {
  name: string;
  column: string;
  referencedSchema: string;
  referencedTable: string;
  referencedColumn: string;
}

export interface ExplorerKey {
  name: string;
  columns: string[];
  primary: boolean;
}

export interface ExplorerIndex {
  name: string;
  columns: string[];
  unique: boolean;
  primary: boolean;
  method?: string | null;
}

export interface ExplorerTrigger {
  name: string;
  timing: string;
  events: string[];
}

export interface ExplorerCheck {
  name: string;
  expression: string;
}

export interface ExplorerTable {
  schema: string;
  name: string;
  kind: RelationKind;
  comment?: string | null;
  columns: ExplorerColumn[];
  foreignKeys: ExplorerForeignKey[];
  keys: ExplorerKey[];
  indexes: ExplorerIndex[];
  triggers: ExplorerTrigger[];
  checks: ExplorerCheck[];
}

// Un objeto cuyo codigo se abre en una pestaña. `arguments` distingue las
// sobrecargas de una rutina; `table`, la de un trigger.
export interface ObjectRef {
  kind: "procedure" | "function" | "trigger" | "view" | "materializedView";
  schema: string;
  name: string;
  arguments: string;
  table: string;
}

// Lo que se puede abrir por su nombre, de cualquier schema (list_names).
export interface NamedObject {
  schema: string;
  name: string;
  kind: RelationKind | "procedure" | "function";
  arguments: string;
  columns: string[];
}

export interface ExplorerRoutine {
  name: string;
  kind: "procedure" | "function";
  arguments: string;
  returnType?: string | null;
  // Uno por uno, para los hints de parametros (editor/callHints.ts). Puede faltar
  // con un backend viejo.
  parameters?: RoutineParameter[];
}

export interface RoutineParameter {
  // Postgres permite parametros sin nombre.
  name: string | null;
  mode: "in" | "out" | "inOut" | "variadic";
  dataType: string;
  // Se puede omitir en la llamada (DEFAULT en Postgres).
  hasDefault: boolean;
}

export interface ExplorerSequence {
  name: string;
  dataType?: string | null;
}

export interface ExplorerEvent {
  name: string;
  status: string;
  schedule: string;
}

export interface SchemaObjects {
  schema: string;
  tables: ExplorerTable[];
  routines: ExplorerRoutine[];
  sequences: ExplorerSequence[];
  events: ExplorerEvent[];
  warnings: string[];
}

// Espejo de TlsMode / TlsStatus en khipu-driver-core. "auto" intenta TLS y,
// si la negociacion falla, conecta sin cifrar (fellBack = true).
export type TlsMode = "auto" | "required" | "verifyCa" | "verifyIdentity" | "disabled";

export interface TlsStatus {
  // null = no se pudo averiguar (sin permisos para leer el estado).
  encrypted: boolean | null;
  // Protocolo y cifrado, p.ej. "TLSv1.3 · TLS_AES_256_GCM_SHA384".
  detail: string | null;
  fellBack: boolean;
}

// Por que fallo conectar (ConnectionErrorKind en driver-core): la app lo
// explica en su idioma (connections/connectionErrors.ts) y el detalle tecnico queda para
// copiar.
export type ConnectionErrorKind =
  | "authFailed"
  | "accessDenied"
  | "unknownDatabase"
  | "hostNotFound"
  | "refused"
  | "unreachable"
  | "timeout"
  | "tlsUnavailable"
  | "tlsIncompatible"
  | "tlsCertificate"
  | "other"
  // Del tunel SSH (TunnelErrorKind en crates/ssh-tunnel).
  | "sshUnreachable"
  | "sshAuth"
  | "sshPassphrase"
  | "sshKeyFile"
  | "sshNoAgent"
  | "sshHostKeyUnknown"
  | "sshHostKeyChanged"
  | "sshTarget"
  | "sshLocalPort"
  | "sshIdentity"
  | "sshOther"
  // El perfil usa un tunel que ya no existe.
  | "sshMissing";

// La clave de un servidor SSH: la que se pregunta la primera vez, o la que no
// es la anotada.
export interface SshHostKey {
  host: string;
  port: number;
  algorithm: string;
  fingerprint: string;
  key: string;
  recorded: { path: string; line: number } | null;
}

export interface ConnectionFailure {
  kind: ConnectionErrorKind;
  detail: string;
  // El servidor SSH que fallo.
  sshHost?: string;
  hostKey?: SshHostKey;
}

// Lo que devuelve "Probar conexion" (test_connection en src-tauri).
export interface TestConnectionReport {
  serverVersion: string;
  defaultSchema: string | null;
  latencyMs: number | null;
  tls: TlsStatus;
  // Lo que tardo en abrirse el tunel SSH, si lo hay.
  tunnelMs?: number | null;
}

export type SupportStatus = "supported" | "grace" | "unsupported" | "newer";

// Lo que el backend sabe del motor de la conexion, armado una vez al
// conectar (ConnectionEngineContext en src-tauri/src/engine_context.rs). De
// solo lectura: el frontend no deduce motor ni version de la etiqueta.
export interface ConnectionEngineContext {
  // Que conexion es: la lleva todo lo que se le pide al backend. Recargar la
  // misma base la conserva; ir a otra es otra, y lo de la anterior no corre ahi.
  connection: number;
  // Sube en cada conexion y cuando cambia el modo de la sesion: lo pedido
  // con otra ya no vale.
  generation: number;
  // El motor con que se parte, analiza y protege el SQL (el del perfil).
  engineId: ConnectionDriver;
  // El servidor como lo detecto el driver; `label` es solo para mostrar.
  server: { engine: ConnectionDriver; version: number[]; label: string };
  sessionMode: { noBackslashEscapes: boolean };
  // La linea de comportamiento efectiva, la revision de sus datos y de donde
  // salen (la app o un paquete de soporte descargado), elegida por el
  // backend al conectar.
  line: { id: string; revision: number; origin: "included" | "downloaded" } | null;
  // Las reservadas de todas las lineas del motor en esa misma revision: el
  // SQL que escribe el editor las cita (G6).
  reservedWords: string[];
  // Sube cuando cambian los schemas cargados.
  schemaEpoch: number;
  // Ciclo de vida del fabricante: solo para mostrar.
  support: { status: SupportStatus; release?: string; eol?: string } | null;
  verification: "verified" | "unverified";
}

export interface DatabaseExplorer {
  context: ConnectionEngineContext;
  tls: TlsStatus;
  defaultSchema: string;
  availableSchemas: string[];
  // Donde cada base es otra conexion (PostgreSQL): en cual se esta y a
  // cuales se puede pasar. null y vacio en los demas motores.
  database: string | null;
  availableDatabases: string[];
  // El schema por defecto primero, el resto en orden alfabetico.
  schemas: SchemaObjects[];
}

export interface QueryColumn {
  name: string;
  type: string;
  nullable?: boolean;
}

// `null` es un NULL real; toda otra celda (incluyendo los strings literales
// "NULL", "" y "0") llega como string, para no perder precision en
// DECIMAL/enteros grandes ni confundir un NULL real con su representacion
// textual.
export type QueryValue = string | null;
export type QueryRow = QueryValue[];

export type QueryExecutionResult =
  | {
      type: "resultSet";
      columns: QueryColumn[];
      rows: QueryRow[];
      rowCount: number;
      executionTimeMs: number;
      truncated: boolean;
    }
  | {
      type: "command";
      affectedRows: number;
      executionTimeMs: number;
    }
  | {
      type: "error";
      message: string;
      code?: string;
      position?: number;
    };

export type DestructiveStatement =
  | "deleteWithoutWhere"
  | "updateWithoutWhere"
  | "truncate"
  | "dropTable"
  | "dropSchema"
  | "dropDatabase"
  | "dropColumn"
  // Cualquier escritura en una conexion marcada como Produccion.
  | "writeInProduction";

// Que hace una sentencia y a que tabla, segun el backend.
export interface StatementSubject {
  action: "insert" | "update" | "delete" | "truncate" | "dropTable" | "dropColumn" | "addColumn" | "alterTable" | "createTable" | "drop" | "other";
  table: string | null;
  column: string | null;
}

// Como se ubican las filas devueltas dentro del resultado completo.
// pageable: false -> la sentencia no se pudo paginar (SHOW, FOR UPDATE...),
// solo existe la primera pagina.
export interface ResultPage {
  offset: number;
  pageSize: number;
  pageable: boolean;
  // Se puede ordenar desde los encabezados (la consulta admite ORDER BY).
  sortable?: boolean;
  // Los filtros del embudo pedidos se aplicaron en la base: las filas, la
  // pagina y el total son los filtrados.
  filtered?: boolean;
}

// Orden pedido desde un encabezado del grid: columna (base 0) y sentido.
export interface SortKey {
  column: number;
  descending: boolean;
}

export type ExecuteQueryResponse =
  | { type: "confirmationRequired"; statement: DestructiveStatement; subject?: StatementSubject }
  | {
      type: "completed";
      result: QueryExecutionResult;
      page?: ResultPage;
      // La sentencia cambio el modo de la sesion: el contexto nuevo.
      context?: ConnectionEngineContext;
      // La sesion de la consola se perdio y la que sigue empieza limpia.
      sessionReset?: boolean;
    };
