import { derived, get, writable } from "svelte/store";
import { engineForContext } from "$lib/engines";
import { backendText, invoke } from "$lib/backend";
import { browser } from "$app/environment";
import type {
  CatalogTable,
  ConnectionEngineContext,
  ConnectionFailure,
  DatabaseExplorer,
  TestConnectionReport,
  TlsMode,
} from "$lib/types";
import { toConnectionFailure } from "$lib/connections/connectionErrors";
import { forgetQueryHistory } from "./queryHistory";
import { getDriver, type ConnectionDriver } from "$lib/connections";
import { forgetConnectionPassword, loadConnectionPassword } from "$lib/credentials";
import type { ClientTarget } from "$lib/terminal";
import { connectionProfiles, removeConnectionProfile, type ConnectionProfile } from "./connectionProfiles";
import { forgetProfileConsoles } from "./queryConsoles";
import { closeSqlFolder } from "./sqlFolders";
import { forgetPinnedTables } from "./pinnedTables";

export interface ConnectionState {
  // true = el ultimo connect() cargo un catalogo con exito. El backend
  // mantiene vivo ese pool (ActiveConnection en src-tauri/src/state.rs) para
  // execute_query y el explorador hasta el proximo connect().
  connected: boolean;
  connecting: boolean;
  tableCount: number | null;
  profileId: string | null;
  error: ConnectionFailure | null;
}

const initialState: ConnectionState = {
  connected: false,
  connecting: false,
  tableCount: null,
  profileId: null,
  error: null,
};

export const connection = writable<ConnectionState>(initialState);

// Perfil de la conexion activa de esta ventana (null sin conexion).
export const activeProfile = derived(
  [connection, connectionProfiles],
  ([$connection, $profiles]) =>
    ($connection.connected && $profiles.find((profile) => profile.id === $connection.profileId)) || null,
);


// La conexion activa es de produccion: el backend ya pide confirmar cada
// escritura; la interfaz lo hace visible y confirma tambien los cambios del
// grid antes de aplicarlos.
export const isProduction = derived(activeProfile, ($profile) => $profile?.environment === "production");

// Tablas del catalogo cargado por el ultimo connect() exitoso. Se usa tanto
// para el arbol de tablas del sidebar (SchemaTree.svelte) como para el
// autocompletado del editor (SqlEditor.svelte via editor/completionSource.ts) - no hay
// comando de Tauri aparte para sugerencias, el catalogo ya viaja completo.
export const catalogTables = writable<CatalogTable[]>([]);

// Todo lo que muestra el arbol del sidebar (SchemaTree.svelte): schemas
// visibles con sus tablas, vistas, rutinas, etc. null = sin conexion.
export const databaseExplorer = writable<DatabaseExplorer | null>(null);
// La conexion de esta ventana: con ella se pide todo lo nuevo. Lo que ya tiene
// un resultado lleva la que lo dio (QueryExecutionState.connection).
export const connectionId = derived(databaseExplorer, ($explorer) => $explorer?.context.connection ?? null);
// El perfil del motor de la conexion activa, con su modo de sesion
// (lib/engines, engineForContext): lo que dice el backend al conectar. null
// sin conexion.
export const activeEngine = derived([connection, databaseExplorer], ([$connection, $explorer]) =>
  $connection.connected && $explorer ? engineForContext($explorer.context) : null,
);

// true mientras set_visible_schemas introspecta schemas recien elegidos.
export const explorerLoading = writable(false);
let connectionGeneration = 0;

// Schemas extra elegidos en el selector, por perfil, para volver a
// mostrarlos al reconectar. El schema por defecto no se guarda: el backend
// lo incluye siempre.
const VISIBLE_SCHEMAS_KEY = "khipu:visible-schemas:v1";

function loadVisibleSchemaSelections(): Record<string, string[]> {
  if (!browser) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(VISIBLE_SCHEMAS_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveVisibleSchemas(profileId: string, schemas: string[]): void {
  if (!browser) return;
  try {
    const selections = loadVisibleSchemaSelections();
    if (schemas.length === 0) delete selections[profileId];
    else selections[profileId] = schemas;
    localStorage.setItem(VISIBLE_SCHEMAS_KEY, JSON.stringify(selections));
  } catch {
    // Sin almacenamiento, la seleccion dura lo que dure la sesion.
  }
}

// Un perfil sin base (#105) en un motor donde cada base es otra conexion
// (PostgreSQL) recuerda la base elegida en el explorador; con ella se
// vuelve a conectar. Un perfil con base fija no la usa nunca.
const PROFILE_DATABASE_KEY = "khipu:profile-database:v1";

function loadDatabaseChoices(): Record<string, string> {
  if (!browser) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(PROFILE_DATABASE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveDatabaseChoice(profileId: string, database: string | null): void {
  if (!browser) return;
  try {
    const choices = loadDatabaseChoices();
    if (database) choices[profileId] = database;
    else delete choices[profileId];
    localStorage.setItem(PROFILE_DATABASE_KEY, JSON.stringify(choices));
  } catch {
    // Sin almacenamiento, se vuelve a la base por defecto del motor.
  }
}

// La base con la que se conecta el perfil: la suya, o la elegida.
export function profileDatabase(profile: ConnectionProfile): string {
  return profile.database.trim() || loadDatabaseChoices()[profile.id] || "";
}

// Los schemas visibles son de una base: con la base elegida en el
// explorador, cada una guarda los suyos.
function visibleSchemasKey(profileId: string): string {
  const profile = get(connectionProfiles).find((candidate) => candidate.id === profileId);
  const chosen = profile && !profile.database.trim() ? loadDatabaseChoices()[profileId] : undefined;
  return chosen ? `${profileId}@${chosen}` : profileId;
}

// Los avisos de cada schema (una categoria que no se pudo leer, una version
// no soportada) llegan como mensajes del backend: se traducen al recibirlos.
function withTranslatedWarnings(explorer: DatabaseExplorer): DatabaseExplorer {
  return {
    ...explorer,
    schemas: explorer.schemas.map((objects) => ({ ...objects, warnings: objects.warnings.map(backendText) })),
  };
}

// Una sentencia de la consola cambio el modo de la sesion (SET sql_mode): el
// backend manda el contexto con otra generacion. Si mientras tanto se
// reconecto, el de la conexion nueva es mas reciente y se queda.
export function applySessionContext(context: ConnectionEngineContext): void {
  databaseExplorer.update((explorer) =>
    explorer && explorer.context.connection === context.connection && explorer.context.generation < context.generation
      ? { ...explorer, context }
      : explorer,
  );
}

// Pide al backend que muestre exactamente `schemas` (mas el por defecto) y
// refresca el arbol y el autocompletado, que tambien ve los schemas nuevos.
export async function setVisibleSchemas(schemas: string[]): Promise<void> {
  const profileId = get(connection).profileId;
  const generation = connectionGeneration;
  const connectionOf = get(connectionId);
  explorerLoading.set(true);
  try {
    const explorer = withTranslatedWarnings(
      await invoke<DatabaseExplorer>("set_visible_schemas", { connection: connectionOf, names: schemas, refresh: false }),
    );
    if (generation !== connectionGeneration) return;
    const tables = await invoke<CatalogTable[]>("list_tables", { connection: connectionOf });
    if (generation !== connectionGeneration || profileId !== get(connection).profileId) return;
    databaseExplorer.set(explorer);
    catalogTables.set(tables);
    if (profileId) {
      saveVisibleSchemas(
        visibleSchemasKey(profileId),
        explorer.schemas.map((objects) => objects.schema).filter((name) => name !== explorer.defaultSchema),
      );
    }
  } finally {
    explorerLoading.set(false);
  }
}

// Despues de un DDL, vuelve a introspectar los schemas visibles sobre el
// mismo pool. Actualiza juntas las dos fuentes que usa el editor.
export async function refreshCatalog(): Promise<void> {
  const current = get(databaseExplorer);
  if (!current) return;
  const generation = connectionGeneration;
  const profileId = get(connection).profileId;
  const names = current.schemas.map((objects) => objects.schema);
  explorerLoading.set(true);
  try {
    const { connection: connectionOf } = current.context;
    const explorer = withTranslatedWarnings(
      await invoke<DatabaseExplorer>("set_visible_schemas", { connection: connectionOf, names, refresh: true }),
    );
    if (generation !== connectionGeneration) return;
    const tables = await invoke<CatalogTable[]>("list_tables", { connection: connectionOf });
    if (generation !== connectionGeneration || profileId !== get(connection).profileId) return;
    databaseExplorer.set(explorer);
    catalogTables.set(tables);
  } finally {
    if (generation === connectionGeneration) explorerLoading.set(false);
  }
}

export interface ConnectionConfig {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  tlsMode: TlsMode;
  caCertificatePath?: string;
}

// `kind`: el motor tal cual (el backend decide que driver le habla).
export async function connect(
  kind: ConnectionDriver,
  config: ConnectionConfig,
  production = false,
  profileId: string | null = null,
): Promise<number | null> {
  connectionGeneration += 1;
  explorerLoading.set(false);
  connection.update((state) => ({ ...state, connecting: true, error: null }));

  try {
    const tableCount = await invoke<number>("connect", { kind, config, production, profileId });
    const explorer = await invoke<DatabaseExplorer | null>("database_explorer");
    catalogTables.set(await invoke<CatalogTable[]>("list_tables", { connection: explorer?.context.connection ?? null }));
    databaseExplorer.set(explorer && withTranslatedWarnings(explorer));
    return tableCount;
  } catch (e) {
    connection.update((state) => ({
      ...state,
      connected: false,
      error: toConnectionFailure(e),
    }));
    return null;
  } finally {
    connection.update((state) => ({ ...state, connecting: false }));
  }
}

export function completeConnection(tableCount: number, profileId: string): void {
  connection.update((state) => ({
    ...state,
    connected: true,
    tableCount,
    profileId,
    error: null,
  }));
  saveLastProfileId(profileId);
}

// Ultimo perfil al que se conecto con exito. La pantalla de conexiones lo
// resalta y le da el foco (Enter conecta); nunca se conecta solo, para no
// abrir sin querer una base de produccion al iniciar la app.
const LAST_PROFILE_KEY = "khipu:last-connection:v1";

export function loadLastProfileId(): string | null {
  if (!browser) return null;
  try {
    return localStorage.getItem(LAST_PROFILE_KEY);
  } catch {
    return null;
  }
}

function saveLastProfileId(profileId: string | null): void {
  if (!browser) return;
  try {
    if (profileId) localStorage.setItem(LAST_PROFILE_KEY, profileId);
    else localStorage.removeItem(LAST_PROFILE_KEY);
  } catch {
    // Sin almacenamiento, simplemente no se resalta ninguna.
  }
}

type ConnectResult =
  | { ok: true }
  | { ok: false; reason: "no-password" }
  | { ok: false; reason: "connect-failed"; error: ConnectionFailure };

// Orquesta el flujo completo de conectar a un perfil guardado (carga de
// contrasena + connect() + completeConnection()) para que la tarjeta de la
// landing y el selector del topbar compartan exactamente la misma logica.
export async function connectToProfile(profile: ConnectionProfile): Promise<ConnectResult> {
  let password: string | null;
  try {
    password = await loadConnectionPassword(profile.id, profile.passwordPolicy);
  } catch {
    password = null;
  }
  if (password === null) return { ok: false, reason: "no-password" };

  const driver = getDriver(profile.driver);
  const tableCount = await connect(driver.id, {
    host: profile.host,
    port: profile.port,
    database: profileDatabase(profile),
    username: profile.username,
    password,
    tlsMode: profile.tlsMode,
    caCertificatePath: profile.caCertificatePath,
  }, profile.environment === "production", profile.id);
  if (tableCount === null) {
    return { ok: false, reason: "connect-failed", error: get(connection).error ?? { kind: "other", detail: "" } };
  }

  completeConnection(tableCount, profile.id);

  // Los schemas extra se cargan despues de marcar la conexion como lista:
  // el arbol ya muestra el schema por defecto mientras tanto.
  const savedSchemas = loadVisibleSchemaSelections()[visibleSchemasKey(profile.id)];
  if (Array.isArray(savedSchemas) && savedSchemas.length > 0) {
    void setVisibleSchemas(savedSchemas).catch(() => {
      // Si fallan (p.ej. se borraron del servidor), queda el por defecto.
    });
  }
  return { ok: true };
}

// Puente para que el selector de conexiones del topbar (+layout.svelte) le
// pida a +page.svelte que abra el modal de edicion con contexto cuando un
// cambio de conexion falla, sin acoplar el layout al estado local de la
// pagina.
export const pendingEdit = writable<{ profile: ConnectionProfile; error: ConnectionFailure | null } | null>(
  null,
);

// Version del servidor, schema, latencia y TLS negociado: lo que muestra (y
// copia) el popover de "Probar conexion".
export async function testConnection(
  kind: ConnectionDriver,
  config: ConnectionConfig,
): Promise<TestConnectionReport> {
  return await invoke<TestConnectionReport>("test_connection", { kind, config });
}

// Volver a la lista de conexiones: el frontend queda sin conexion y el
// backend suelta la suya (disconnect): su pool y su catalogo no siguen vivos
// hasta cerrar la ventana. Una consulta que todavia corre conserva su
// conector y termina igual. Reconectar es volver a llamar a connect().
export function reset(): void {
  void releaseBackendConnection(get(connectionId));
  connectionGeneration += 1;
  explorerLoading.set(false);
  connection.set(initialState);
  catalogTables.set([]);
  databaseExplorer.set(null);
}

// Elimina un perfil y todo lo que la app guarda asociado a el. La contraseña
// va primero: si el keyring falla, el perfil se conserva para no dejar una
// contraseña huerfana imposible de borrar desde la interfaz. Los archivos
// .sql de la carpeta vinculada no se tocan, solo se olvida el vinculo.
// Si no habia conexion, disconnect no hace nada; si falla, no hay nada que
// mostrar: la ventana ya no la usa.
async function releaseBackendConnection(released: number | null): Promise<void> {
  try {
    await invoke("disconnect", { connection: released });
  } catch {
    // Nada que hacer.
  }
}

// La conexion del perfil activo para el cliente de una terminal conectada
// (#107): la base en que esta el explorador (o la del perfil) y la
// contraseña, si el perfil la guarda.
export async function databaseClientTarget(profileId: string): Promise<ClientTarget> {
  const profile = get(connectionProfiles).find((candidate) => candidate.id === profileId);
  if (!profile) throw new Error(`perfil ${profileId} desconocido`);
  let password: string | null;
  try {
    password = await loadConnectionPassword(profile.id, profile.passwordPolicy);
  } catch {
    password = null;
  }
  return {
    connection: get(connectionId),
    host: profile.host,
    port: profile.port,
    username: profile.username,
    database: get(databaseExplorer)?.database ?? profileDatabase(profile),
    password,
  };
}

// Elegir otra base en el explorador (#105): se vuelve a conectar el mismo
// perfil a ella, como al recargar.
export async function switchDatabase(profile: ConnectionProfile, database: string): Promise<ConnectResult> {
  saveDatabaseChoice(profile.id, database);
  return connectToProfile(profile);
}

export async function deleteConnectionProfile(profileId: string): Promise<void> {
  await forgetConnectionPassword(profileId);
  for (const key of Object.keys(loadVisibleSchemaSelections())) {
    if (key === profileId || key.startsWith(`${profileId}@`)) saveVisibleSchemas(key, []);
  }
  saveDatabaseChoice(profileId, null);
  if (loadLastProfileId() === profileId) saveLastProfileId(null);
  closeSqlFolder(profileId);
  forgetProfileConsoles(profileId);
  forgetPinnedTables(profileId);
  forgetQueryHistory(profileId);
  removeConnectionProfile(profileId);
}
