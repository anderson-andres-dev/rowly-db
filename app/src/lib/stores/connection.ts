import { t } from "$lib/i18n";
import { derived, get, writable, type Readable } from "svelte/store";
import { engineForContext, type SqlProfile } from "$lib/engines";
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
import { withTrust } from "$lib/connections/hostTrust";
import { savedRoute, type TunnelConfig } from "$lib/stores/sshTunnels";
import { forgetConnectionPassword, loadConnectionPassword } from "$lib/credentials";
import type { ClientTarget } from "$lib/terminal";
import { connectionProfiles, followStoredProfiles, removeConnectionProfile, type ConnectionProfile } from "./connectionProfiles";
import { forgetProfileConsoles } from "./queryConsoles";
import { closeSqlFolder } from "./sqlFolders";
import { forgetPinnedTables } from "./pinnedTables";
import { forgetRecentObjects } from "./recentObjects";

// La ventana trabaja con varias conexiones a la vez. Cada una es una raiz del
// explorador (`spaceConnections`) y el destino de algunas consolas; lo que
// muestran el editor y los menus es la de la consola a la vista
// (`targetProfileId`). El agente y los reportes usan siempre la primera, con
// la que se abrio la ventana (`homeExplorer`).

export interface ConnectionState {
  // Se entro al espacio con sus conexiones ya puestas (enterSpace).
  entered?: boolean;
  // true = hay un espacio de trabajo abierto en la ventana.
  connected: boolean;
  // El intento de conexion del formulario, con su error.
  connecting: boolean;
  tableCount: number | null;
  // El perfil con el que se abrio la ventana.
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

export interface OpenConnection {
  profileId: string;
  // null = sin conectar. El backend mantiene vivo el pool mientras no.
  explorer: DatabaseExplorer | null;
  // Las tablas de su catalogo, para completar en el editor.
  tables: CatalogTable[];
  connecting: boolean;
  // Por que no abrio el ultimo intento; se ve en su raiz del explorador.
  error: ConnectionFailure | "no-password" | null;
  // true mientras set_visible_schemas introspecta schemas recien elegidos.
  loading: boolean;
  // El contexto de las consolas cuya sesion cambio de modo (SET sql_mode).
  sessions: Record<string, ConnectionEngineContext>;
}

export const spaceConnections = writable<OpenConnection[]>([]);
followStoredProfiles((id) => get(spaceConnections).some((item) => item.profileId === id));

// La conexion de la consola a la vista; null = la de la ventana.
export const targetProfileId = writable<string | null>(null);

const NO_TABLES: CatalogTable[] = [];

// Las del explorador, sin copiarlas: el schema por defecto va primero, asi que
// un nombre sin schema encuentra antes la suya.
function tablesOf(explorer: DatabaseExplorer | null): CatalogTable[] {
  return explorer?.schemas.flatMap((objects) => objects.tables) ?? NO_TABLES;
}

function closed(profileId: string): OpenConnection {
  return { profileId, explorer: null, tables: [], connecting: false, error: null, loading: false, sessions: {} };
}

export function openConnection(profileId: string): OpenConnection | undefined {
  return get(spaceConnections).find((item) => item.profileId === profileId);
}

function patch(profileId: string, change: (item: OpenConnection) => Partial<OpenConnection>): void {
  spaceConnections.update((items) =>
    items.map((item) => (item.profileId === profileId ? { ...item, ...change(item) } : item)),
  );
}

// Una raiz sin conectar (al añadirla, o al abrirla desde una consola).
export function addConnection(profileId: string): void {
  if (!openConnection(profileId)) spaceConnections.update((items) => [...items, closed(profileId)]);
}

export function connectionIdOf(profileId: string): number | null {
  return openConnection(profileId)?.explorer?.context.connection ?? null;
}

// A que servidor, base y usuario llego cada sesion que hubo en esta ventana.
const reached = new Map<number, string>();

const identityOf = (item: OpenConnection, id: number): string | null => {
  const profile = get(connectionProfiles).find((candidate) => candidate.id === item.profileId);
  const known = reached.get(id);
  if (known !== undefined || !profile || !item.explorer) return known ?? null;
  const identity = JSON.stringify([profile.id, profile.host, profile.port, profile.username, item.explorer.database]);
  reached.set(id, identity);
  return identity;
};

// La sesion abierta que hoy sirve a `id`: ella misma, o la que volvio a llegar
// al mismo servidor, base y usuario (se reconecto). Lo que se leyo con la
// cerrada se puede seguir paginando y editando; a otro destino, no.
export function sessionFor(id: number | null): number | null {
  if (id === null) return null;
  const open = get(spaceConnections).flatMap((item) => (item.explorer ? [{ item, id: item.explorer.context.connection }] : []));
  if (open.some((entry) => entry.id === id)) return id;
  const wanted = reached.get(id);
  return (wanted !== undefined && open.find((entry) => identityOf(entry.item, entry.id) === wanted)?.id) || id;
}

// El perfil de una conexion abierta: la de un resultado sigue siendo alcanzable
// mientras siga abierta.
export function profileOfConnection(items: OpenConnection[], id: number | null): string | null {
  if (id === null) return null;
  return items.find((item) => item.explorer?.context.connection === id)?.profileId ?? null;
}

// El explorador tal como lo ve una consola: con el modo de su sesion, y el
// catalogo mas nuevo, que es de la conexion y no de la sesion. El mismo
// par devuelve el mismo objeto, para no rehacer el autocompletado sin motivo.
const sessionViews = new WeakMap<DatabaseExplorer, WeakMap<ConnectionEngineContext, DatabaseExplorer>>();

export function explorerFor(item: OpenConnection | undefined, consoleId?: string | null): DatabaseExplorer | null {
  const explorer = item?.explorer ?? null;
  const context = consoleId ? item?.sessions[consoleId] : undefined;
  if (!explorer || !context) return explorer;
  let views = sessionViews.get(explorer);
  if (!views) sessionViews.set(explorer, (views = new WeakMap()));
  let view = views.get(context);
  if (!view) {
    const { schemaEpoch } = explorer.context;
    view = { ...explorer, context: context.schemaEpoch < schemaEpoch ? { ...context, schemaEpoch } : context };
    views.set(context, view);
  }
  return view;
}

const engines = new WeakMap<ConnectionEngineContext, SqlProfile>();

// El perfil del motor con su modo de sesion (lib/engines, engineForContext).
export function engineOf(explorer: DatabaseExplorer | null): SqlProfile | null {
  if (!explorer) return null;
  let engine = engines.get(explorer.context);
  if (!engine) engines.set(explorer.context, (engine = engineForContext(explorer.context)));
  return engine;
}

// Solo avisa cuando el valor es otro: cambiar el estado de otra conexion no
// rehace el autocompletado de esta.
function distinct<T>(source: Readable<T>): Readable<T> {
  let last: T;
  return derived(source, (value, set) => {
    if (value === last) return;
    last = value;
    set(value);
  }, undefined as T);
}

const target = derived([spaceConnections, targetProfileId, connection], ([$items, $target, $connection]) =>
  $items.find((item) => item.profileId === ($target ?? $connection.profileId)),
);
const home = derived([spaceConnections, connection], ([$items, $connection]) =>
  $items.find((item) => item.profileId === $connection.profileId),
);

function profileOf(source: Readable<OpenConnection | undefined>): Readable<ConnectionProfile | null> {
  return distinct(
    derived([source, connection, connectionProfiles], ([$item, $connection, $profiles]) =>
      ($connection.connected && $profiles.find((profile) => profile.id === ($item?.profileId ?? $connection.profileId))) || null,
    ),
  );
}

// --- La conexion de la consola a la vista ----------------------------------
export const activeProfile = profileOf(target);
export const databaseExplorer = distinct(derived(target, ($item) => $item?.explorer ?? null));
// Tablas del catalogo: el autocompletado y el arbol usan el mismo.
export const catalogTables = distinct(derived(target, ($item) => $item?.tables ?? NO_TABLES));
export const explorerLoading = distinct(derived(target, ($item) => $item?.loading ?? false));
// Con ella se pide todo lo nuevo. Lo que ya tiene un resultado lleva la que lo
// dio (QueryExecutionState.connection).
export const connectionId = distinct(derived(databaseExplorer, ($explorer) => $explorer?.context.connection ?? null));
export const activeEngine = distinct(
  derived([connection, databaseExplorer], ([$connection, $explorer]) =>
    $connection.connected ? engineOf($explorer) : null,
  ),
);

// --- La del agente y los reportes ------------------------------------------
export const homeProfile = profileOf(home);
export const homeExplorer = distinct(derived(home, ($item) => $item?.explorer ?? null));
export const homeConnectionId = distinct(derived(homeExplorer, ($explorer) => $explorer?.context.connection ?? null));
export const homeEngine = distinct(derived(homeExplorer, ($explorer) => engineOf($explorer)));

// Una por perfil: un intento nuevo, o cerrarla, deja sin efecto lo anterior.
const attempts = new Map<string, number>();

function nextAttempt(profileId: string): number {
  const next = (attempts.get(profileId) ?? 0) + 1;
  attempts.set(profileId, next);
  return next;
}

const isCurrent = (profileId: string, attempt: number) => (attempts.get(profileId) ?? 0) === attempt;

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

// Una sentencia de `consoleId` cambio el modo de su sesion (SET sql_mode): el
// backend manda el contexto con otra generacion. Vale solo para esa consola, y
// una respuesta atrasada no pisa una mas nueva.
export function applySessionContext(consoleId: string, context: ConnectionEngineContext): void {
  spaceConnections.update((items) =>
    items.map((item) => {
      if (item.explorer?.context.connection !== context.connection) return item;
      const known = item.sessions[consoleId] ?? item.explorer.context;
      return known.generation < context.generation
        ? { ...item, sessions: { ...item.sessions, [consoleId]: context } }
        : item;
    }),
  );
}

// La consola solto su sesion (se cerro o cambio de conexion): su modo ya no vale.
export function forgetSessionContext(consoleId: string): void {
  if (!get(spaceConnections).some((item) => item.sessions[consoleId])) return;
  spaceConnections.update((items) =>
    items.map((item) => {
      if (!item.sessions[consoleId]) return item;
      const { [consoleId]: _gone, ...sessions } = item.sessions;
      return { ...item, sessions };
    }),
  );
}

// De a una por conexion: dos a la vez pueden terminar al reves, y la que leyo
// antes de un cambio repondria lo viejo.
const reloading = new Map<string, Promise<unknown>>();

function reload(profileId: string, names: () => string[] | null, refresh: boolean): Promise<DatabaseExplorer | null> {
  const run = async () => {
    const wanted = names();
    return wanted && loadSchemas(profileId, wanted, refresh);
  };
  // Lo que quedo a medias en una conexion cerrada no hace esperar a la nueva.
  const key = `${profileId}/${attempts.get(profileId) ?? 0}`;
  const before = reloading.get(key);
  const mine = before ? before.then(run, run) : run();
  const settled = mine.catch(() => {}).finally(() => {
    if (reloading.get(key) === settled) reloading.delete(key);
  });
  reloading.set(key, settled);
  return mine;
}

async function loadSchemas(profileId: string, names: string[], refresh: boolean): Promise<DatabaseExplorer | null> {
  const connectionOf = connectionIdOf(profileId);
  if (connectionOf === null) return null;
  const attempt = attempts.get(profileId) ?? 0;
  patch(profileId, () => ({ loading: true }));
  try {
    const explorer = withTranslatedWarnings(
      await invoke<DatabaseExplorer>("set_visible_schemas", { connection: connectionOf, names, refresh }),
    );
    if (!isCurrent(profileId, attempt)) return null;
    patch(profileId, () => ({ explorer, tables: tablesOf(explorer) }));
    return explorer;
  } finally {
    if (isCurrent(profileId, attempt)) patch(profileId, () => ({ loading: false }));
  }
}

function shownProfileId(): string | null {
  return get(targetProfileId) ?? get(connection).profileId;
}

// Pide al backend que muestre exactamente `schemas` (mas el por defecto) y
// refresca el arbol y el autocompletado, que tambien ve los schemas nuevos.
export async function setVisibleSchemas(schemas: string[], profileId = shownProfileId()): Promise<void> {
  if (!profileId) return;
  const explorer = await reload(profileId, () => schemas, false);
  if (!explorer) return;
  saveVisibleSchemas(
    visibleSchemasKey(profileId),
    explorer.schemas.map((objects) => objects.schema).filter((name) => name !== explorer.defaultSchema),
  );
}

// Despues de un DDL, vuelve a introspectar los schemas visibles sobre el
// mismo pool.
export async function refreshCatalog(profileId = shownProfileId()): Promise<void> {
  if (!profileId) return;
  // Los visibles cuando le toca, no cuando se pidio.
  await reload(profileId, () => openConnection(profileId)?.explorer?.schemas.map((objects) => objects.schema) ?? null, true);
}

// Recargar el explorador. Con la conexion abierta relee sobre ella: volver a
// conectar soltaria las sesiones de las consolas y sus transacciones.
export async function reloadExplorer(profile: ConnectionProfile): Promise<ConnectResult> {
  if (connectionIdOf(profile.id) === null) return connectToProfile(profile);
  await refreshCatalog(profile.id);
  return { ok: true };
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

export type { TunnelConfig };

// `kind`: el motor tal cual (el backend decide que driver le habla). Con un
// espacio abierto se suma a sus conexiones; sin el, la ventana empieza de cero.
export async function connect(
  kind: ConnectionDriver,
  config: ConnectionConfig,
  production = false,
  profileId: string | null = null,
  tunnel: TunnelConfig | null = null,
): Promise<number | null> {
  const key = profileId ?? "default";
  const attempt = nextAttempt(key);
  connection.update((state) => ({ ...state, connecting: true, error: null }));
  patch(key, () => ({ connecting: true, error: null, loading: false }));

  try {
    const opened = await withTrust(() =>
      invoke<{ connection: number; tableCount: number }>("connect", {
        kind,
        config,
        tunnel,
        production,
        profileId,
        fresh: !get(connection).connected,
      }),
    );
    // Quitada o cerrada mientras abria: se suelta, o quedaria viva sin raiz.
    if (!isCurrent(key, attempt)) {
      void releaseBackendConnection(opened.connection);
      return null;
    }
    const explorer = await invoke<DatabaseExplorer | null>("database_explorer", { connection: opened.connection });
    if (!isCurrent(key, attempt)) return null;
    const next: OpenConnection = {
      ...closed(key),
      explorer: explorer && withTranslatedWarnings(explorer),
      tables: tablesOf(explorer),
    };
    spaceConnections.update((items) =>
      items.some((item) => item.profileId === key)
        ? items.map((item) => (item.profileId === key ? next : item))
        : [...items, next],
    );
    return opened.tableCount;
  } catch (e) {
    if (!isCurrent(key, attempt)) return null;
    const failure = toConnectionFailure(e);
    connection.update((state) => ({ ...state, error: failure }));
    patch(key, () => ({ connecting: false, error: failure }));
    return null;
  } finally {
    connection.update((state) => ({ ...state, connecting: false }));
  }
}

export function completeConnection(tableCount: number, profileId: string): void {
  if (!get(connection).connected) {
    spaceConnections.update((items) => items.filter((item) => item.profileId === profileId));
    targetProfileId.set(null);
    connection.update((state) => ({ ...state, connected: true, tableCount, profileId, error: null }));
  }
}

// Entra a un espacio sin esperar a ninguna conexion: sus archivos y consolas
// se ven aunque un servidor no responda. `home` es la de la ventana, o el id
// del espacio si no tiene ninguna.
export function enterSpace(home: string, members: string[]): void {
  // Lo que se estuviera abriendo era para lo de antes.
  for (const id of attempts.keys()) nextAttempt(id);
  connecting.clear();
  spaceConnections.set(members.map(closed));
  targetProfileId.set(null);
  connection.set({ ...initialState, connected: true, profileId: home, entered: true });
}

export type ConnectResult =
  | { ok: true }
  | { ok: false; reason: "no-password" }
  // Se quito o se cerro mientras abria: no hay nada que avisar.
  | { ok: false; reason: "cancelled" }
  | { ok: false; reason: "connect-failed"; error: ConnectionFailure };

// Dos pedidos a la misma vez (desplegar la raiz y ejecutar en ella) comparten
// el intento.
const connecting = new Map<string, Promise<ConnectResult>>();

// Orquesta el flujo completo de conectar a un perfil guardado (carga de
// contrasena + connect() + completeConnection()) para la pantalla de
// conexiones, el explorador y las consolas.
export function connectToProfile(profile: ConnectionProfile): Promise<ConnectResult> {
  let attempt = connecting.get(profile.id);
  if (!attempt) {
    attempt = openProfile(profile).finally(() => connecting.delete(profile.id));
    connecting.set(profile.id, attempt);
  }
  return attempt;
}

async function openProfile(profile: ConnectionProfile): Promise<ConnectResult> {
  const before = attempts.get(profile.id) ?? 0;
  let password: string | null;
  try {
    password = await loadConnectionPassword(profile.id, profile.passwordPolicy);
  } catch {
    password = null;
  }
  if (!isCurrent(profile.id, before)) return { ok: false, reason: "cancelled" };
  const route = password === null ? null : await savedRoute(profile);
  if (!isCurrent(profile.id, before)) return { ok: false, reason: "cancelled" };
  if (password === null || (route && !route.ok && route.reason === "no-password")) {
    patch(profile.id, () => ({ error: "no-password" }));
    return { ok: false, reason: "no-password" };
  }
  if (route && !route.ok) {
    patch(profile.id, () => ({ error: route.error }));
    return route;
  }

  const driver = getDriver(profile.driver);
  const tableCount = await connect(driver.id, {
    host: profile.host,
    port: profile.port,
    database: profileDatabase(profile),
    username: profile.username,
    password,
    tlsMode: profile.tlsMode,
    caCertificatePath: profile.caCertificatePath,
  }, profile.environment === "production", profile.id, route?.tunnel);
  if (tableCount === null) {
    const error = get(connection).error;
    return error ? { ok: false, reason: "connect-failed", error } : { ok: false, reason: "cancelled" };
  }

  completeConnection(tableCount, profile.id);

  // Los schemas extra se cargan despues de marcar la conexion como lista:
  // el arbol ya muestra el schema por defecto mientras tanto.
  const savedSchemas = loadVisibleSchemaSelections()[visibleSchemasKey(profile.id)];
  if (Array.isArray(savedSchemas) && savedSchemas.length > 0) {
    void setVisibleSchemas(savedSchemas, profile.id).catch(() => {
      // Si fallan (p.ej. se borraron del servidor), queda el por defecto.
    });
  }
  return { ok: true };
}

// Puente para que el espacio de trabajo le pida a +page.svelte que abra el
// modal de edicion con contexto cuando una conexion falla.
export const pendingEdit = writable<{ profile: ConnectionProfile; error: ConnectionFailure | null; intent?: "edit" } | null>(
  null,
);

// Version del servidor, schema, latencia y TLS negociado: lo que muestra (y
// copia) el popover de "Probar conexion".
export async function testConnection(
  kind: ConnectionDriver,
  config: ConnectionConfig,
  tunnel: TunnelConfig | null = null,
): Promise<TestConnectionReport> {
  return await withTrust(() => invoke<TestConnectionReport>("test_connection", { kind, config, tunnel }));
}

// El backend suelta el pool y el catalogo. Una consulta que todavia corre
// conserva su conector y termina igual. Las demas conexiones siguen.
export function disconnect(profileId: string): void {
  const released = connectionIdOf(profileId);
  nextAttempt(profileId);
  patch(profileId, () => closed(profileId));
  if (released !== null) void releaseBackendConnection(released);
}

// Quitarla del espacio: ni el perfil ni su contraseña se tocan.
export function removeConnection(profileId: string): void {
  disconnect(profileId);
  spaceConnections.update((items) => items.filter((item) => item.profileId !== profileId));
}

// Volver a la lista de conexiones: se sueltan todas.
export function reset(): void {
  for (const item of get(spaceConnections)) disconnect(item.profileId);
  // Primero deja de estar conectada: quien sigue el espacio sabe que la lista
  // vacia es el cierre, no que se quitaron todas.
  connection.set(initialState);
  spaceConnections.set([]);
  targetProfileId.set(null);
}

// Si no habia conexion, disconnect no hace nada; si falla, no hay nada que
// mostrar: la ventana ya no la usa.
async function releaseBackendConnection(released: number): Promise<void> {
  try {
    await invoke("disconnect", { connection: released });
  } catch {
    // Nada que hacer.
  }
}

// Para lo que pide el usuario sobre una conexion del espacio aun sin abrir.
export async function openForUse(profileId: string): Promise<void> {
  const profile = get(connectionProfiles).find((item) => item.id === profileId);
  if (!profile || connectionIdOf(profileId) !== null) return;
  const result = await connectToProfile(profile);
  if (!result.ok) {
    const key = result.reason === "no-password" ? "connections.target.noPassword" : "connections.target.failed";
    throw new Error(get(t)(key, { name: profile.name }));
  }
}

// La conexion de un perfil para el cliente de una terminal conectada (#107):
// la base en que esta el explorador (o la del perfil) y la contraseña, si el
// perfil la guarda.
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
    connection: connectionIdOf(profileId),
    host: profile.host,
    port: profile.port,
    username: profile.username,
    database: openConnection(profileId)?.explorer?.database ?? profileDatabase(profile),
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
  closeSqlFolder(profileId);
  forgetProfileConsoles(profileId);
  forgetPinnedTables(profileId);
  forgetRecentObjects(profileId);
  forgetQueryHistory(profileId);
  removeConnectionProfile(profileId);
}
