import type { ColumnFilters } from "$lib/results/columnFilters";
import { isFilterOperator, type FilterCondition } from "$lib/results/filterBuilder";
import { DEFAULT_TEXT_ENCODING, isTextEncoding, type TextEncoding } from "$lib/textEncoding";
import { browser } from "$app/environment";
import { get, writable } from "svelte/store";
import { translate, type Translate } from "$lib/i18n";
import { invoke } from "$lib/backend";
import { notifyError } from "$lib/stores/notifications";
import type { DestructiveStatement, StatementSubject, ObjectRef, QueryExecutionResult, ResultPage, SortKey } from "$lib/types";

// Una clave por espacio: cada ventana escribe solo el suyo. Con una para todos,
// dos ventanas que guardaban a la vez se borraban lo ultimo escrito.
const SPACE_PREFIX = "khipu:query-consoles:v2:";
// La de antes, con todos los espacios: se reparte al abrir.
const LEGACY_KEY = "khipu:query-consoles:v1";

export interface QueryConsole {
  id: string;
  profileId: string;
  title: string;
  // La conexion (perfil) contra la que corre, si no es la de la ventana
  // (`profileId`). Cambia solo con su selector.
  target?: string;
  sql: string;
  // Ruta absoluta del .sql en disco si la pestaña es un archivo; null para
  // una consola. Consolas y archivos usan el mismo editor y se ejecutan
  // igual contra la conexion activa.
  filePath: string | null;
  // Contenido del archivo tal como esta en disco (ultimo abierto/guardado).
  // El texto en edicion (sql) se persiste igual para no perder nada al
  // recargar; la pestaña marca cambios mientras difieren. En una consola no
  // se usa.
  savedSql: string;
  // El encoding con el que se guarda (sqlFiles.ts): en un archivo, el que se
  // detecto al abrirlo; en una consola, el de su primer guardado.
  // `savedEncoding`, el que el archivo tiene hoy en disco: cambiar el de
  // guardar deja el archivo con cambios. Sin valor, UTF-8.
  encoding?: TextEncoding;
  savedEncoding?: TextEncoding;
  // Al arrancar, el texto de una consola grande todavia se esta leyendo del
  // disco (ver hydrateLargeTexts): no se monta el editor hasta tenerlo.
  textPending?: boolean;
  // Pestaña de TABLA (doble clic en el explorador): muestra los datos de la
  // tabla a pantalla completa, sin editor, con filtros WHERE / ORDER BY. En
  // una consola o un archivo es null.
  table: TableTab | null;
  // Pestaña de un reporte o una explicacion del agente (su contenido es de
  // report/surfaces.ts) o de filas con las que se trabaja (data/liveData.ts); no se conserva al cerrar la app.
  // "source": el codigo de una rutina o un trigger (objectSource/sources.ts).
  // `sql` es lo que se edita y `savedSql`, lo que hay en el servidor.
  surface?: "report" | "explanation" | "data" | "source";
  object?: ObjectRef;
  // La tabla que era una pestaña de datos: al volver a abrir la app, lo es
  // otra vez.
  origin?: TableTab;
}

// Con editor y resultados: ni tabla ni reporte.
export function isSqlConsole(item: QueryConsole): boolean {
  return !item.table && !item.surface;
}

// Con su propia grilla, en el panel de abajo: una tabla o una pestaña de datos.
export function hasOwnGrid(item: Pick<QueryConsole, "table" | "surface">): boolean {
  return !!item.table || item.surface === "data";
}

export interface TableTab {
  schema: string;
  name: string;
  // El WHERE aplicado (lo que se ejecuta), armado por el constructor.
  where: string;
  // Las condiciones del constructor visual.
  conditions: FilterCondition[];
}

function parseCondition(value: unknown): FilterCondition | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<FilterCondition>;
  if (typeof candidate.column !== "string" || !isFilterOperator(candidate.operator)) return null;
  return {
    id: typeof candidate.id === "string" ? candidate.id : crypto.randomUUID(),
    join: candidate.join === "or" ? "or" : "and",
    column: candidate.column,
    operator: candidate.operator,
    value: typeof candidate.value === "string" ? candidate.value : "",
    value2: typeof candidate.value2 === "string" ? candidate.value2 : "",
  };
}

export interface PendingQueryConfirmation {
  // La conexion para la que se pidio: confirmar tarde no la cambia.
  connection: number | null;
  sql: string;
  statement: DestructiveStatement;
  subject?: StatementSubject;
  // Un script: se confirma una sola vez antes de ejecutar nada. Cada
  // sentencia lleva su confirmacion (null = no la necesita).
  script?: { statements: string[]; confirmations: (DestructiveStatement | null)[] };
}

// Estado transitorio de ejecucion por consola. Vive en el mismo store que
// QueryConsole por comodidad, pero nunca se persiste (ver el subscribe() mas
// abajo, que serializa solo un subconjunto de campos): resultados y
// confirmaciones pendientes no deben sobrevivir a un refresh ni ocupar
// localStorage con datos de la base.
export interface QueryExecutionState {
  isExecuting: boolean;
  result: QueryExecutionResult | null;
  // El SQL que produjo `result`, capturado en la ejecucion — no el texto
  // vigente del editor, que puede haber cambiado desde entonces. Sirve para
  // rotular a que consulta pertenece el resultado (p.ej. de que tabla es).
  resultSql: string | null;
  // La conexion que dio `result`: paginarlo, contarlo, exportarlo o editarlo
  // va a ella o no va.
  connection: number | null;
  // Momento (epoch ms) en que termino la ejecucion que produjo `result`:
  // el panel de resultados lo muestra como marca de tiempo del log.
  resultAt: number | null;
  // Pagina que muestra `result` (null si no es un conjunto de filas).
  page: ResultPage | null;
  // Total de filas de resultSql, si se conoce: porque la consulta cupo en
  // una pagina, porque se llego a la ultima, o porque el usuario pidio el
  // COUNT(*). Se conserva al cambiar de pagina (es la misma consulta).
  totalRows: number | null;
  counting: boolean;
  // Orden elegido en los encabezados (vacio = el de la consulta). Se
  // mantiene al paginar y recargar; una ejecucion nueva lo vacia.
  sort: SortKey[];
  // Filtros del embudo de las columnas (results/columnFilters.ts). Como el
  // orden: se mantienen al paginar, recargar o ir a otra pestaña y volver;
  // una ejecucion nueva los vacia. Se aplican en la base si `page.filtered`;
  // si no, sobre las filas cargadas.
  columnFilters: ColumnFilters;
  // La base no pudo aplicar un filtro: hasta la proxima ejecucion se
  // filtran las filas cargadas.
  localFilters: boolean;
  // Corrio en una conexion propia y no en la sesion de la consola (el
  // agente): paginar, ordenar, contar o exportar lo vuelven a leer igual.
  isolated: boolean;
  pendingConfirmation: PendingQueryConfirmation | null;
}

const EMPTY_EXECUTION_STATE: QueryExecutionState = {
  isExecuting: false,
  result: null,
  resultSql: null,
  connection: null,
  resultAt: null,
  page: null,
  totalRows: null,
  counting: false,
  sort: [],
  columnFilters: new Map(),
  localFilters: false,
  isolated: false,
  pendingConfirmation: null,
};

interface QueryConsoleState {
  consoles: QueryConsole[];
  activeByProfile: Record<string, string>;
  nextOrdinal: number;
  executionByConsole: Record<string, QueryExecutionState>;
}

const EMPTY_STATE: QueryConsoleState = {
  consoles: [],
  activeByProfile: {},
  nextOrdinal: 1,
  executionByConsole: {},
};

function parseTableTab(value: unknown): TableTab | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<TableTab>;
  if (typeof candidate.schema !== "string" || typeof candidate.name !== "string") return null;
  return {
    schema: candidate.schema,
    name: candidate.name,
    // Lo aplicado solo se conserva si salio del constructor: un WHERE escrito
    // a mano (versiones anteriores) no se puede mostrar como condiciones, y
    // aplicarlo oculto confundiria.
    where:
      (candidate as { mode?: unknown }).mode === "builder" && typeof candidate.where === "string" ? candidate.where : "",
    conditions: Array.isArray(candidate.conditions)
      ? candidate.conditions.map(parseCondition).filter((item): item is FilterCondition => item !== null)
      : [],
  };
}

function consoleTitle(ordinal: number): string {
  return `consola_${ordinal}`;
}

/**
 * El nombre por defecto se guarda siempre como "consola_N", porque de ese
 * formato depende la numeración; solo se traduce al mostrarlo.
 */
export function consoleDisplayTitle(title: string, t: Translate = translate): string {
  const ordinal = /^consola_(\d+)$/.exec(title)?.[1];
  return ordinal ? t("workspace.defaultConsoleName", { n: ordinal }) : title;
}

// Como se guarda una consola: los textos grandes van aparte (ver
// LARGE_TEXT) y un archivo sin cambios no repite su texto.
interface PersistedConsole extends Omit<QueryConsole, "sql" | "savedSql" | "textPending"> {
  sql?: string;
  savedSql?: string;
  sqlOnDisk?: boolean;
  savedOnDisk?: boolean;
  savedSame?: boolean;
  // Cambia con cada escritura: el texto va aparte, y sin esto otra ventana no
  // se enteraria de que hay uno nuevo.
  diskVersion?: number;
}

// Consolas cuyo texto quedo en disco, tal como se leyeron: mientras se
// cargan se vuelven a guardar igual, sin pisar nada.
const pendingPersisted = new Map<string, PersistedConsole>();

// Como quedo guardada cada consola la ultima vez.
const lastStored = new Map<string, PersistedConsole>();

function parseConsole(value: unknown): QueryConsole | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as PersistedConsole;
  if (
    typeof candidate.id !== "string" ||
    typeof candidate.profileId !== "string" ||
    typeof candidate.title !== "string" ||
    (typeof candidate.sql !== "string" && candidate.sqlOnDisk !== true)
  ) return null;
  const sql = typeof candidate.sql === "string" ? candidate.sql : "";
  const pending = candidate.sqlOnDisk === true || candidate.savedOnDisk === true;
  if (pending) pendingPersisted.set(candidate.id, candidate);
  lastStored.set(candidate.id, candidate);
  // Consolas de antes del nombre "consola_N" pasan al formato nuevo; las
  // renombradas a mano se respetan.
  const legacyOrdinal = /^Consola (\d+)$/.exec(candidate.title)?.[1];
  return {
    id: candidate.id,
    profileId: candidate.profileId,
    ...(typeof candidate.target === "string" ? { target: candidate.target } : {}),
    title: legacyOrdinal ? consoleTitle(Number(legacyOrdinal)) : candidate.title,
    sql,
    filePath: typeof candidate.filePath === "string" ? candidate.filePath : null,
    table: parseTableTab(candidate.table),
    savedSql: typeof candidate.savedSql === "string" && !candidate.savedSame ? candidate.savedSql : sql,
    ...(isTextEncoding(candidate.encoding) ? { encoding: candidate.encoding } : {}),
    ...(isTextEncoding(candidate.savedEncoding) ? { savedEncoding: candidate.savedEncoding } : {}),
    ...(pending ? { textPending: true } : {}),
  };
}

// Lo guardado de cada espacio y, de la clave de antes, los que aun no tienen
// la suya.
function loadState(): QueryConsoleState {
  if (!browser) return EMPTY_STATE;
  const spaces = storedSpaces();
  const legacy = parseState(localStorage.getItem(LEGACY_KEY));
  legacy.consoles = legacy.consoles.filter((item) => {
    if (!spaces.has(item.profileId)) return true;
    // Ni su texto en disco: el de la clave nueva es mas reciente.
    pendingPersisted.delete(item.id);
    lastStored.delete(item.id);
    return false;
  });
  const states = [...spaces.values()].map(parseState);
  legacy.activeByProfile = Object.fromEntries(Object.entries(legacy.activeByProfile).filter(([space]) => !spaces.has(space)));
  const all = [legacy, ...states];
  return {
    consoles: all.flatMap((state) => state.consoles),
    activeByProfile: Object.assign({}, ...all.map((state) => state.activeByProfile)),
    nextOrdinal: Math.max(...all.map((state) => state.nextOrdinal)),
    executionByConsole: {},
  };
}

function storedSpaces(): Map<string, string> {
  const spaces = new Map<string, string>();
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (key?.startsWith(SPACE_PREFIX)) spaces.set(key.slice(SPACE_PREFIX.length), localStorage.getItem(key) ?? "");
  }
  return spaces;
}

function parseState(raw: string | null): QueryConsoleState {
  try {
    if (!raw) return { ...EMPTY_STATE };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { ...EMPTY_STATE };

    const candidate = parsed as Partial<QueryConsoleState>;
    const consoles = Array.isArray(candidate.consoles)
      ? candidate.consoles.map(parseConsole).filter((item): item is QueryConsole => item !== null)
      : [];
    const ids = new Set(consoles.map((item) => item.id));
    const activeByProfile: Record<string, string> = {};
    if (candidate.activeByProfile && typeof candidate.activeByProfile === "object") {
      for (const [profileId, id] of Object.entries(candidate.activeByProfile)) {
        if (typeof id === "string" && ids.has(id)) activeByProfile[profileId] = id;
      }
    }

    return {
      consoles,
      activeByProfile,
      nextOrdinal:
        typeof candidate.nextOrdinal === "number" && Number.isSafeInteger(candidate.nextOrdinal) && candidate.nextOrdinal > 0
          ? candidate.nextOrdinal
          : consoles.length + 1,
      executionByConsole: {},
    };
  } catch {
    return { ...EMPTY_STATE };
  }
}

function createId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `console-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// El numero libre mas bajo entre las consolas abiertas de esa conexion:
// cerrar consola_2 y abrir otra vuelve a dar consola_2, en vez de seguir
// contando para siempre (consola_12 con una sola pestaña abierta).
function nextConsoleOrdinal(state: QueryConsoleState, profileId: string): number {
  const used = new Set(
    state.consoles
      .filter((item) => item.profileId === profileId)
      .map((item) => /^consola_(\d+)$/.exec(item.title)?.[1])
      .filter((ordinal): ordinal is string => ordinal !== undefined)
      .map(Number),
  );
  let ordinal = 1;
  while (used.has(ordinal)) ordinal++;
  return ordinal;
}

// El destino de una consola: su conexion o la de la ventana.
export function targetOf(item: Pick<QueryConsole, "profileId" | "target">): string {
  return item.target ?? item.profileId;
}

function withTarget(profileId: string, target: string): { target?: string } {
  return target === profileId ? {} : { target };
}

// La conexion principal de la ventana que muestra cada espacio. El espacio
// propio de un perfil coincide con ella y no hace falta anotarlo.
const spaceHomes = new Map<string, string>();

export function setSpaceHome(spaceId: string, home: string): void {
  spaceHomes.set(spaceId, home);
}

// Las conexiones de cada espacio abierto en la ventana.
const spaceMembers = new Map<string, string[]>();

export function setSpaceMembers(spaceId: string, members: string[]): void {
  spaceMembers.set(spaceId, members);
}

// Lo nuevo hereda la conexion de la consola activa.
function activeTarget(state: QueryConsoleState, profileId: string): string {
  const active = state.consoles.find((item) => item.id === state.activeByProfile[profileId]);
  return active ? targetOf(active) : (spaceHomes.get(profileId) ?? profileId);
}

// La ultima conexion de cada archivo en cada espacio, para volver a ella al
// abrirlo de nuevo. El mismo archivo en otro espacio no la hereda: podria
// apuntar a produccion sin que nada lo dijera.
const FILE_TARGET_KEY = "khipu:file-target:v2";

function fileTargets(): Record<string, string> {
  if (!browser) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(FILE_TARGET_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

const fileKey = (spaceId: string, filePath: string) => JSON.stringify([spaceId, filePath]);

// La recordada. "" si ya no es del espacio (hay que elegirla: no se pone otra
// en su lugar); undefined si nunca hubo una.
function rememberedTarget(spaceId: string, filePath: string): string | undefined {
  const target = fileTargets()[fileKey(spaceId, filePath)];
  const members = spaceMembers.get(spaceId);
  if (target === undefined) return undefined;
  return !members || members.includes(target) ? target : "";
}

function rememberFileTarget(spaceId: string, filePath: string, target: string): void {
  if (!browser) return;
  try {
    localStorage.setItem(FILE_TARGET_KEY, JSON.stringify({ ...fileTargets(), [fileKey(spaceId, filePath)]: target }));
  } catch {
    // Sin almacenamiento, el archivo toma la de la consola activa.
  }
}

// El usuario elige la conexion de una consola: la confirmacion pendiente era
// para la anterior y se descarta. Los resultados se quedan, con la suya.
export function setQueryConsoleTarget(id: string, target: string): void {
  queryConsoles.update((state) => {
    const item = state.consoles.find((candidate) => candidate.id === id);
    if (!item || targetOf(item) === target) return state;
    if (item.filePath) rememberFileTarget(item.profileId, item.filePath, target);
    const { target: _previous, ...rest } = item;
    const next = {
      ...state,
      consoles: state.consoles.map((candidate) =>
        candidate.id === id ? { ...rest, ...withTarget(item.profileId, target) } : candidate,
      ),
    };
    return executionForConsole(next, id).pendingConfirmation
      ? withExecution(next, id, { pendingConfirmation: null })
      : next;
  });
}

// Quitar una conexion del espacio es definitivo: sus consolas quedan sin
// ninguna (hay que elegirla) y sus tablas, que sin ella no muestran nada, se
// cierran. Devuelve las claves cerradas.
export function dropQueryConsoleTarget(spaceId: string, target: string): string[] {
  const state = get(queryConsoles);
  const uses = (item: QueryConsole) => item.profileId === spaceId && targetOf(item) === target;
  const tables = state.consoles.filter((item) => uses(item) && item.table).map((item) => item.id);
  for (const item of state.consoles) {
    if (uses(item) && !item.table) setQueryConsoleTarget(item.id, "");
  }
  for (const id of tables) closeQueryConsole(spaceId, id);
  if (spaceHomes.get(spaceId) === target) {
    spaceHomes.set(spaceId, (spaceMembers.get(spaceId) ?? []).find((id) => id !== target) ?? "");
  }
  return tables;
}

function appendConsole(
  state: QueryConsoleState,
  profileId: string,
  target = activeTarget(state, profileId),
): { state: QueryConsoleState; id: string } {
  const item: QueryConsole = {
    id: createId(),
    profileId,
    ...withTarget(profileId, target),
    title: consoleTitle(nextConsoleOrdinal(state, profileId)),
    sql: "",
    filePath: null,
    savedSql: "",
    table: null,
  };
  return {
    id: item.id,
    state: {
      ...state,
      consoles: [...state.consoles, item],
      activeByProfile: { ...state.activeByProfile, [profileId]: item.id },
      nextOrdinal: state.nextOrdinal + 1,
    },
  };
}

export const queryConsoles = writable<QueryConsoleState>(loadState());

// --- Guardado ---------------------------------------------------------------
//
// localStorage admite unos 5–10 MB: un texto de mas de LARGE_TEXT va a un
// archivo en los datos de la app (console_texts.rs), escrito con un retraso,
// y en localStorage queda solo la marca.
export const LARGE_TEXT = 256 * 1024;
const DISK_DELAY_MS = 1000;

// Lo ultimo mandado a escribir (o leido) por clave; el mismo string no se
// reescribe. `pendingDisk` espera su retraso y `writing` va de camino.
const diskTexts = new Map<string, string>();
const pendingDisk = new Map<string, string>();
const writing = new Map<string, Promise<boolean>>();
// Las claves que el disco ya tiene, en alguna version: solo esas se pueden
// nombrar en localStorage. Una marca sin su archivo abriria la consola vacia.
const onDisk = new Map<string, number>();
let diskTimer: ReturnType<typeof setTimeout> | null = null;
let persistFailureShown = false;

function textKey(id: string, kind: "sql" | "saved"): string {
  return kind === "sql" ? id : `${id}-saved`;
}

const ownerOf = (key: string) => get(queryConsoles).consoles.find((item) => key === textKey(item.id, "sql") || key === textKey(item.id, "saved"));

function reportPersistFailure() {
  if (persistFailureShown) return;
  persistFailureShown = true;
  notifyError(translate("workspace.persistFailed"));
}

// Termina cuando todo lo mandado, tambien lo de antes, se escribio; false si
// algo no llego.
function writeDiskTexts(): Promise<boolean> {
  if (diskTimer !== null) clearTimeout(diskTimer);
  diskTimer = null;
  const batch = [...pendingDisk];
  pendingDisk.clear();
  for (const [key, contents] of batch) {
    diskTexts.set(key, contents);
    const send = () => invoke<void>("write_console_text", { key, contents });
    // De a una por clave: dos a la vez podrian terminar al reves.
    const before = writing.get(key);
    const write: Promise<boolean> = (before ? before.then(send) : send())
      .then(() => {
        onDisk.set(key, Math.max(Date.now(), (onDisk.get(key) ?? 0) + 1));
        const owner = ownerOf(key);
        if (owner) {
          unsettle(owner.profileId);
          persistSoon();
        }
        return true;
      })
      .catch(() => {
        // No llego: que el proximo guardado lo intente otra vez.
        if (diskTexts.get(key) === contents) diskTexts.delete(key);
        const owner = ownerOf(key);
        if (owner) {
          unsettle(owner.profileId);
          unsaved = true;
        }
        reportPersistFailure();
        return false;
      })
      .finally(() => {
        if (writing.get(key) === write) writing.delete(key);
      });
    writing.set(key, write);
  }
  return Promise.all(writing.values()).then((results) => results.every(Boolean));
}

// Para no cerrar la ventana con un texto grande a medio escribir. null si no
// hay nada que esperar.
export function flushDiskTexts(): Promise<boolean> | null {
  return pendingDisk.size > 0 || writing.size > 0 ? writeDiskTexts() : null;
}

function queueDiskText(key: string, contents: string) {
  if ((pendingDisk.get(key) ?? diskTexts.get(key)) === contents) return;
  // Se deshizo hasta lo que ya esta en el disco: lo que esperaba no va.
  if (diskTexts.get(key) === contents) {
    pendingDisk.delete(key);
    return;
  }
  pendingDisk.set(key, contents);
  // Tras la pausa: mandar 30 MB al backend mientras se escribe se notaria.
  if (diskTimer !== null) clearTimeout(diskTimer);
  diskTimer = setTimeout(() => void writeDiskTexts(), DISK_DELAY_MS);
}

function asSaved({ surface: _surface, origin, ...item }: QueryConsole): QueryConsole {
  return origin ? { ...item, table: origin } : item;
}

// null: su texto grande aun no llego al disco y no hay otra version guardada.
// `settled` falso: se guardo la anterior, y se repite cuando llegue.
function persistedConsole(item: QueryConsole): { stored: PersistedConsole | null; settled: boolean } {
  const pending = item.textPending ? pendingPersisted.get(item.id) : undefined;
  const { sql, savedSql, textPending: _textPending, ...rest } = item;
  // Su texto sigue como estaba guardado; lo demas pudo cambiar (otro espacio,
  // otro nombre).
  if (pending) {
    const { sql: text, savedSql: savedText, sqlOnDisk, savedOnDisk, savedSame, diskVersion } = pending;
    return { stored: { ...rest, sql: text, savedSql: savedText, sqlOnDisk, savedOnDisk, savedSame, diskVersion }, settled: true };
  }
  const persisted: PersistedConsole = { ...rest };
  let settled = true;
  if (sql.length <= LARGE_TEXT) persisted.sql = sql;
  else {
    queueDiskText(textKey(item.id, "sql"), sql);
    if (onDisk.has(textKey(item.id, "sql"))) persisted.sqlOnDisk = true;
    else {
      const last = lastStored.get(item.id);
      if (!last) return { stored: null, settled: false };
      persisted.sql = last.sql;
      persisted.sqlOnDisk = last.sqlOnDisk;
      settled = false;
    }
  }
  if (savedSql === sql) persisted.savedSame = true;
  else if (savedSql.length <= LARGE_TEXT) persisted.savedSql = savedSql;
  else {
    queueDiskText(textKey(item.id, "saved"), savedSql);
    if (onDisk.has(textKey(item.id, "saved"))) persisted.savedOnDisk = true;
    else {
      // Con cambios, mientras tanto: darla por guardada dejaria que lo del
      // archivo pisara lo escrito.
      persisted.savedSql = "";
      settled = false;
    }
  }
  const version = Math.max(persisted.sqlOnDisk ? (onDisk.get(textKey(item.id, "sql")) ?? 0) : 0, persisted.savedOnDisk ? (onDisk.get(textKey(item.id, "saved")) ?? 0) : 0);
  if (version > 0) persisted.diskVersion = version;
  lastStored.set(item.id, persisted);
  return { stored: persisted, settled };
}

// Al arrancar: los textos que quedaron en disco. Hasta tenerlos, esas
// consolas no montan el editor (textPending). Despues se borran los
// archivos de consolas que ya no existen.
let hydrating: Promise<void> | null = null;

function hydrateLargeTexts(): Promise<void> {
  hydrating ??= readLargeTexts().finally(() => (hydrating = null));
  return hydrating;
}

async function readLargeTexts() {
  // Mientras se lee pueden llegar mas, o una version nueva de los mismos.
  const tried = new Set<PersistedConsole>();
  const next = () => [...pendingPersisted.values()].filter((persisted) => !tried.has(persisted));
  for (let batch = next(); batch.length > 0; batch = next()) {
    for (const persisted of batch) tried.add(persisted);
    await Promise.all(batch.map(readLargeText));
  }
  const keep = [...consoleIds(get(queryConsoles).consoles), ...storedConsoleIds()].flatMap((id) => [textKey(id, "sql"), textKey(id, "saved")]);
  void invoke("prune_console_texts", { keep }).catch(() => {});
}

const consoleIds = (consoles: readonly { id: string }[]) => consoles.map((item) => item.id);

// Las que otra ventana guardo y aqui aun no llegaron: su texto no se borra.
function storedConsoleIds(): string[] {
  try {
    return [localStorage.getItem(LEGACY_KEY), ...storedSpaces().values()].flatMap((raw) => consoleIds(JSON.parse(raw || "{}").consoles ?? []));
  } catch {
    return [];
  }
}

async function readLargeText(persisted: PersistedConsole) {
  const read = async (key: string): Promise<string> => {
    const text = await invoke<string | null>("read_console_text", { key });
    if (text === null) return "";
    diskTexts.set(key, text);
    onDisk.set(key, persisted.diskVersion ?? 0);
    return text;
  };
  let sql: string;
  let savedSql: string;
  try {
    sql = persisted.sqlOnDisk ? await read(textKey(persisted.id, "sql")) : (persisted.sql ?? "");
    savedSql = persisted.savedOnDisk
      ? await read(textKey(persisted.id, "saved"))
      : persisted.savedSame || typeof persisted.savedSql !== "string"
        ? sql
        : persisted.savedSql;
  } catch (error) {
    // Sigue esperando su texto: mostrarla vacia la guardaria vacia.
    notifyError(error);
    return;
  }
  if (pendingPersisted.get(persisted.id) !== persisted) return;
  pendingPersisted.delete(persisted.id);
  // Leer un texto no es un cambio: escribirlo pisaria lo que otra ventana haya
  // guardado mientras tanto.
  const space = get(queryConsoles).consoles.find((item) => item.id === persisted.id)?.profileId;
  const clean = space !== undefined && isSaved(space);
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) => (item.id === persisted.id && item.textPending ? { ...item, sql, savedSql, textPending: undefined } : item)),
  }));
  if (clean) rememberSaved(space);
}

// Se guarda solo cuando cambia lo que se persiste, y a lo sumo una vez cada
// PERSIST_DELAY_MS. executionByConsole (resultados, "ejecutando", orden,
// conteo) cambia varias veces por consulta y nunca se guarda: antes cada uno
// de esos cambios volvia a serializar todas las consolas con su texto, y con
// muchas pestañas abiertas eso pesaba en cada consulta (uso de horas).
const PERSIST_DELAY_MS = 300;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
// Algo no se pudo guardar: se vuelve a intentar al cerrar, aunque no se haya
// escrito nada mas.
let unsaved = false;
let lastPersisted: Pick<QueryConsoleState, "consoles" | "activeByProfile" | "nextOrdinal"> | null = null;

function persistSoon(): void {
  persistTimer ??= setTimeout(writeConsoles, PERSIST_DELAY_MS);
}

// Lo que hay guardado de cada espacio: solo se escribe el que cambio.
const savedSpaces = new Map<string, { consoles: QueryConsole[]; active: string | undefined }>();

// Los que esperan que un texto grande llegue al disco.
const partial = new Set<string>();

function unsettle(space: string): void {
  savedSpaces.delete(space);
  partial.add(space);
}

function consolesBySpace(consoles: readonly QueryConsole[]): Map<string, QueryConsole[]> {
  const spaces = new Map<string, QueryConsole[]>();
  for (const item of consoles) {
    if (item.surface && !item.origin) continue;
    const own = spaces.get(item.profileId);
    if (own) own.push(item);
    else spaces.set(item.profileId, [item]);
  }
  return spaces;
}

// Da por guardado lo que se acaba de leer.
function rememberSaved(space: string): void {
  const { consoles, activeByProfile } = get(queryConsoles);
  savedSpaces.set(space, { consoles: consolesBySpace(consoles).get(space) ?? [], active: activeByProfile[space] });
}

function isSaved(space: string): boolean {
  const { consoles, activeByProfile } = get(queryConsoles);
  const saved = savedSpaces.get(space);
  const own = consolesBySpace(consoles).get(space) ?? [];
  return !!saved && saved.active === activeByProfile[space] && saved.consoles.length === own.length && own.every((item, index) => item === saved.consoles[index]);
}

// false: algo no quedo guardado, y se repite.
function writeSpaces(): boolean {
  const { consoles, activeByProfile, nextOrdinal } = get(queryConsoles);
  const spaces = consolesBySpace(consoles);
  let complete = true;
  for (const space of new Set([...spaces.keys(), ...savedSpaces.keys(), ...partial])) {
    const own = spaces.get(space) ?? [];
    const active = activeByProfile[space];
    const saved = savedSpaces.get(space);
    if (saved && saved.active === active && saved.consoles.length === own.length && own.every((item, index) => item === saved.consoles[index])) continue;
    // De la clave de antes, pero su ventana ya lo guardo aparte: vale lo suyo.
    if (!saved && space !== ownSpace && !partial.has(space) && localStorage.getItem(SPACE_PREFIX + space) !== null) continue;
    const written = own.map((item) => persistedConsole(asSaved(item)));
    const stored = written.flatMap((item) => (item.stored ? [item.stored] : []));
    // Sin consolas queda vacia, no se borra: la clave de antes no las devuelve.
    localStorage.setItem(SPACE_PREFIX + space, JSON.stringify({ consoles: stored, activeByProfile: active ? { [space]: active } : {}, nextOrdinal }));
    if (written.every((item) => item.settled)) {
      savedSpaces.set(space, { consoles: own, active });
      partial.delete(space);
    } else {
      unsettle(space);
      complete = false;
    }
  }
  return complete;
}

function writeConsoles() {
  persistTimer = null;
  unsaved = false;
  const { consoles } = get(queryConsoles);
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    try {
      if (writeSpaces()) {
        // Otro fallo mas adelante se vuelve a avisar.
        persistFailureShown = false;
        if (legacy !== null) localStorage.removeItem(LEGACY_KEY);
      }
    } catch (error) {
      if (legacy === null) throw error;
      // No caben las dos copias: la de antes deja su lugar o, si aun asi no
      // alcanza, vuelve.
      const before = new Set(storedSpaces().keys());
      localStorage.removeItem(LEGACY_KEY);
      try {
        writeSpaces();
      } catch (second) {
        // Solo lo de este intento: las que ya estaban son mas nuevas que esa.
        for (const space of storedSpaces().keys()) {
          if (before.has(space)) continue;
          localStorage.removeItem(SPACE_PREFIX + space);
          savedSpaces.delete(space);
        }
        localStorage.setItem(LEGACY_KEY, legacy);
        throw second;
      }
    }
  } catch {
    // Una cuota llena no impide seguir editando durante esta sesion.
    unsaved = true;
    reportPersistFailure();
  }
  // La copia de los textos grandes de consolas que ya se cerraron no hace
  // falta (sus archivos los borra prune_console_texts al abrir).
  const open = new Set(consoleIds(consoles));
  for (const id of lastStored.keys()) if (!open.has(id)) lastStored.delete(id);
  if (diskTexts.size > 0) {
    const keep = new Set(consoles.flatMap((item) => [textKey(item.id, "sql"), textKey(item.id, "saved")]));
    for (const key of diskTexts.keys()) if (!keep.has(key)) diskTexts.delete(key);
    for (const key of onDisk.keys()) if (!keep.has(key)) onDisk.delete(key);
  }
}

// Lo que esperaba su retraso se guarda ya (al cerrar la ventana; en las
// pruebas, antes de leer localStorage).
// false: algo no se pudo guardar.
export function flushConsolePersistence(): boolean {
  if (persistTimer !== null || unsaved) {
    if (persistTimer !== null) clearTimeout(persistTimer);
    writeConsoles();
  }
  return !unsaved;
}

// Lo que otra ventana guarda de sus espacios se adopta; el abierto aqui solo lo
// escribe esta.
let ownSpace: string | null = null;

export function setOwnSpace(spaceId: string | null): void {
  ownSpace = spaceId;
  // Los textos grandes que escribio otra ventana se leen al abrir su espacio.
  if (spaceId !== null && pendingPersisted.size > 0) void hydrateLargeTexts();
}

// `raw`: lo que otra ventana dejo guardado de ese espacio; null, nada.
export function adoptStored(space: string, raw: string | null): void {
  if (space === ownSpace) return;
  const other = parseState(raw);
  queryConsoles.update((state) => {
    const { [space]: _active, ...activeByProfile } = state.activeByProfile;
    return {
      ...state,
      consoles: [...state.consoles.filter((item) => item.profileId !== space), ...other.consoles.filter((item) => item.profileId === space)],
      activeByProfile: other.activeByProfile[space] ? { ...activeByProfile, [space]: other.activeByProfile[space] } : activeByProfile,
      nextOrdinal: Math.max(state.nextOrdinal, other.nextOrdinal),
    };
  });
  // Ya esta guardado: no se reescribe.
  rememberSaved(space);
  // Lo que se registro de consolas que ya se cerraron.
  const waiting = new Set(consoleIds(get(queryConsoles).consoles.filter((item) => item.textPending)));
  for (const id of [...pendingPersisted.keys()]) if (!waiting.has(id)) pendingPersisted.delete(id);
}

if (browser) {
  globalThis.addEventListener?.("storage", (event) => {
    if (event.key?.startsWith(SPACE_PREFIX)) adoptStored(event.key.slice(SPACE_PREFIX.length), event.newValue);
  });
  for (const space of storedSpaces().keys()) rememberSaved(space);
  queryConsoles.subscribe((state) => {
    const { consoles, activeByProfile, nextOrdinal } = state;
    if (
      lastPersisted &&
      lastPersisted.consoles === consoles &&
      lastPersisted.activeByProfile === activeByProfile &&
      lastPersisted.nextOrdinal === nextOrdinal
    ) {
      return;
    }
    lastPersisted = { consoles, activeByProfile, nextOrdinal };
    persistSoon();
  });
  if (pendingPersisted.size > 0) void hydrateLargeTexts();
  // Al cerrar, lo que esperaba su retraso sale ya. Tambien al ocultarse la
  // ventana (minimizar, cambiar de escritorio): si el webview se destruye
  // sin pagehide, lo ultimo ya quedo guardado.
  globalThis.document?.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    flushConsoleTexts();
    flushConsolePersistence();
  });
  globalThis.addEventListener?.("pagehide", () => {
    flushConsoleTexts();
    flushConsolePersistence();
    if (diskTimer !== null) void writeDiskTexts();
  });
}

// --- Texto en edicion -------------------------------------------------------
//
// El editor no manda su texto en cada tecla (convertir un documento de 30 MB
// a string cuesta ~100 ms): lo manda con un retraso. Antes de leer `sql` para
// algo que importa (guardar, cerrar), flushConsoleTexts() hace que los
// editores abiertos lo manden ya.
const textFlushers = new Set<() => void>();

export function registerConsoleTextFlush(flush: () => void): () => void {
  textFlushers.add(flush);
  return () => textFlushers.delete(flush);
}

export function flushConsoleTexts(): void {
  for (const flush of textFlushers) flush();
}

// La consola tal como esta ahora, con el texto de los editores al dia.
export function currentQueryConsole(id: string): QueryConsole | undefined {
  flushConsoleTexts();
  return get(queryConsoles).consoles.find((item) => item.id === id);
}

// Estado de ejecucion vigente de una consola dentro de un snapshot del store
// (nunca undefined: una consola sin actividad reciente se ve como "sin
// ejecutar"). Pensado para usarse reactivamente, p.ej.
// `executionForConsole($queryConsoles, activeConsole.id)`.
export function executionForConsole(state: QueryConsoleState, consoleId: string): QueryExecutionState {
  return state.executionByConsole[consoleId] ?? EMPTY_EXECUTION_STATE;
}

function withExecution(
  state: QueryConsoleState,
  consoleId: string,
  patch: Partial<QueryExecutionState>,
): QueryConsoleState {
  return {
    ...state,
    executionByConsole: {
      ...state.executionByConsole,
      [consoleId]: { ...executionForConsole(state, consoleId), ...patch },
    },
  };
}

function withoutExecution(state: QueryConsoleState, consoleId: string): QueryConsoleState {
  const { [consoleId]: _removed, ...rest } = state.executionByConsole;
  return { ...state, executionByConsole: rest };
}

// Marca la consola como ejecutando. Devuelve false (y no toca el estado) si
// esa consola ya esta ocupada (ejecutando o con una confirmacion pendiente),
// para que un doble disparo no inicie una segunda ejecucion superpuesta.
export function beginQueryExecution(consoleId: string): boolean {
  const current = executionForConsole(get(queryConsoles), consoleId);
  if (current.isExecuting || current.pendingConfirmation) return false;

  queryConsoles.update((state) => withExecution(state, consoleId, { isExecuting: true }));
  return true;
}

// `paging`: es otra pagina de la misma consulta (no una ejecucion nueva),
// asi que el total ya conocido sigue valiendo.
export function finishQueryExecution(
  consoleId: string,
  sql: string,
  result: QueryExecutionResult,
  page: ResultPage | null = null,
  paging = false,
  connection: number | null = null,
): void {
  queryConsoles.update((state) => {
    const previous = executionForConsole(state, consoleId);
    let totalRows = paging && previous.resultSql === sql ? previous.totalRows : null;
    // Si no llego la fila extra, esta es la ultima pagina: el total sale solo.
    if (result.type === "resultSet" && !result.truncated && (page?.pageable || page?.offset === 0)) {
      totalRows = (page?.offset ?? 0) + result.rows.length;
    }
    return withExecution(state, consoleId, {
      isExecuting: false,
      result,
      resultSql: sql,
      connection,
      resultAt: Date.now(),
      page: result.type === "resultSet" ? page : null,
      totalRows: result.type === "resultSet" ? totalRows : null,
      counting: false,
      pendingConfirmation: null,
    });
  });
}

// El estado de ejecucion se guarda por CLAVE de pestaña de resultado: la
// consola misma para su pestaña normal, y "<consola>#pin<n>" para cada
// pestaña fijada (ver pinnedResults.ts). Fijar mueve el estado de una clave
// a otra; asi una pestaña fijada conserva todo (pagina, total...) y sigue
// funcionando igual.
export function moveExecutionState(fromKey: string, toKey: string): void {
  queryConsoles.update((state) => {
    const moved = state.executionByConsole[fromKey];
    if (!moved) return state;
    const { [fromKey]: _from, ...rest } = state.executionByConsole;
    return { ...state, executionByConsole: { ...rest, [toKey]: moved } };
  });
}

export function setQueryIsolated(key: string, isolated: boolean): void {
  queryConsoles.update((state) => withExecution(state, key, { isolated }));
}

// Termina una ejecucion sin tocar su resultado (p.ej. una recarga fallida de
// una pestaña fijada: se conserva lo que mostraba y el error va a la Salida).
export function stopQueryExecution(key: string): void {
  queryConsoles.update((state) => withExecution(state, key, { isExecuting: false }));
}

export function forgetExecutionState(key: string): void {
  queryConsoles.update((state) => withoutExecution(state, key));
}

// Cierra la pestaña del resultado: la consola queda sin resultado (su
// Salida sigue ahi).
export function clearQueryResult(consoleId: string): void {
  queryConsoles.update((state) =>
    withExecution(state, consoleId, { result: null, page: null, totalRows: null, counting: false }),
  );
}

export function setQuerySort(key: string, sort: SortKey[]): void {
  queryConsoles.update((state) => withExecution(state, key, { sort }));
}

// Sin `localFilters`, quedan como estaban (vaciar los filtros los vuelve a
// pedir a la base).
export function setQueryColumnFilters(key: string, columnFilters: ColumnFilters, localFilters?: boolean): void {
  queryConsoles.update((state) =>
    withExecution(state, key, {
      columnFilters,
      localFilters: localFilters ?? (columnFilters.size === 0 ? false : executionForConsole(state, key).localFilters),
    }),
  );
}

export function setQueryCounting(consoleId: string, counting: boolean): void {
  queryConsoles.update((state) => withExecution(state, consoleId, { counting }));
}

export function setQueryTotalRows(consoleId: string, sql: string, totalRows: number): void {
  queryConsoles.update((state) =>
    executionForConsole(state, consoleId).resultSql === sql
      ? withExecution(state, consoleId, { totalRows, counting: false })
      : state,
  );
}

export function requireQueryConfirmation(consoleId: string, pending: PendingQueryConfirmation): void {
  queryConsoles.update((state) =>
    withExecution(state, consoleId, { isExecuting: false, pendingConfirmation: pending }),
  );
}

export function cancelQueryConfirmation(consoleId: string): void {
  queryConsoles.update((state) => withExecution(state, consoleId, { pendingConfirmation: null }));
}

// Extrae la confirmacion pendiente y la retira en la misma actualizacion, de
// forma atomica: una segunda llamada (p.ej. un doble click) recibe null en
// vez de la misma confirmacion dos veces.
export function takeQueryConfirmation(consoleId: string): PendingQueryConfirmation | null {
  let taken: PendingQueryConfirmation | null = null;
  queryConsoles.update((state) => {
    const pending = executionForConsole(state, consoleId).pendingConfirmation;
    if (!pending) return state;
    taken = pending;
    return withExecution(state, consoleId, { pendingConfirmation: null });
  });
  return taken;
}

export function ensureQueryConsole(profileId: string): string {
  const state = get(queryConsoles);
  const existing = state.consoles.filter((item) => item.profileId === profileId);
  const active = state.activeByProfile[profileId];
  if (active && existing.some((item) => item.id === active)) return active;
  if (existing.length > 0) {
    queryConsoles.update((current) => ({
      ...current,
      activeByProfile: { ...current.activeByProfile, [profileId]: existing[0].id },
    }));
    return existing[0].id;
  }

  const created = appendConsole(state, profileId);
  queryConsoles.set(created.state);
  return created.id;
}

export function createQueryConsole(profileId: string, target?: string): string {
  const created = appendConsole(get(queryConsoles), profileId, target);
  queryConsoles.set(created.state);
  return created.id;
}

// La ultima consola SQL de cada espacio, para volver a ella al cerrar una tabla.
const lastSql = new Map<string, string>();

function rememberSql(state: QueryConsoleState, profileId: string): void {
  const active = state.consoles.find((item) => item.id === state.activeByProfile[profileId]);
  if (active && !active.table) lastSql.set(profileId, active.id);
}

export function activateQueryConsole(profileId: string, id: string): void {
  queryConsoles.update((state) => {
    rememberSql(state, profileId);
    if (!state.consoles.some((item) => item.id === id && item.profileId === profileId)) return state;
    return { ...state, activeByProfile: { ...state.activeByProfile, [profileId]: id } };
  });
}

export function updateQueryConsoleSql(id: string, sql: string): void {
  queryConsoles.update((state) => {
    const next = {
      ...state,
      consoles: state.consoles.map((item) => (item.id === id ? { ...item, sql } : item)),
    };
    // Editar el SQL invalida cualquier confirmacion pendiente de esa consola
    // (era para un texto que ya no es el actual); el resultado anterior, en
    // cambio, se conserva hasta la proxima ejecucion.
    return executionForConsole(next, id).pendingConfirmation
      ? withExecution(next, id, { pendingConfirmation: null })
      : next;
  });
}

// El disco cambio y la pestaña no tenia nada propio: toma lo del disco.
export function reloadQueryConsoleFile(id: string, contents: string, encoding: TextEncoding): void {
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) => (item.id === id ? { ...item, sql: contents, savedSql: contents, encoding, savedEncoding: encoding } : item)),
  }));
}

// La primera conexion de un espacio que no tenia ninguna: la toman las
// consolas que nunca tuvieron. Las que la perdieron (destino "") siguen sin ella.
export function adoptFirstConnection(spaceId: string, connectionId: string): void {
  spaceHomes.set(spaceId, connectionId);
  for (const item of get(queryConsoles).consoles) {
    if (item.profileId === spaceId && item.target === undefined && !item.table) setQueryConsoleTarget(item.id, connectionId);
  }
}

// Un archivo tiene cambios sin guardar si su texto difiere de lo que hay en
// disco. Una consola, en cuanto tiene texto: todavia no esta en ningun
// archivo (su contenido solo sobrevive dentro de la app mientras siga
// abierta).
export function isQueryConsoleDirty(item: QueryConsole): boolean {
  if (item.surface === "source") return item.sql !== item.savedSql;
  // Las de tabla y las de reporte no tienen texto que guardar.
  if (!isSqlConsole(item)) return false;
  if (item.filePath === null) return item.sql.trim() !== "";
  return item.sql !== item.savedSql || fileEncoding(item) !== (item.savedEncoding ?? DEFAULT_TEXT_ENCODING);
}

// Codigo de una rutina o un trigger cambiado y sin aplicar: no se guarda al
// salir.
export const hasUnappliedSource = (target?: string): boolean =>
  get(queryConsoles).consoles.some((item) => item.surface === "source" && (target === undefined || targetOf(item) === target) && isQueryConsoleDirty(item));

// El encoding con que se guarda la pestaña.
export function fileEncoding(item: QueryConsole): TextEncoding {
  return item.encoding ?? DEFAULT_TEXT_ENCODING;
}

// Elegir otro encoding para guardar el archivo: queda con cambios hasta
// guardarlo.
export function setQueryConsoleEncoding(id: string, encoding: TextEncoding): void {
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) => (item.id === id ? { ...item, encoding } : item)),
  }));
}

// Cada vez que se pide abrir una tabla, aunque ya fuera la activa.
export const tableOpened = writable<{ id: string } | null>(null);

// La pestaña que recibe el foco cuando tenga que mostrar: una tabla, en esa
// columna o en la primera; el codigo de un objeto, en su editor.
export const focusWanted = writable<{ id: string; column: string | null } | null>(null);

// Doble clic en una tabla del explorador: la abre en su pestaña (o activa la
// que ya estaba abierta para esa tabla en la conexion de esa raiz).
export function openTableConsole(
  profileId: string,
  schema: string,
  name: string,
  target = spaceHomes.get(profileId) ?? profileId,
): string {
  const state = get(queryConsoles);
  const existing = state.consoles.find(
    (item) => item.profileId === profileId && targetOf(item) === target && item.table?.schema === schema && item.table.name === name,
  );
  if (existing) {
    activateQueryConsole(profileId, existing.id);
    tableOpened.set({ id: existing.id });
    return existing.id;
  }
  rememberSql(state, profileId);
  const item: QueryConsole = {
    id: createId(),
    profileId,
    ...withTarget(profileId, target),
    title: name,
    sql: "",
    filePath: null,
    savedSql: "",
    table: { schema, name, where: "", conditions: [] },
  };
  queryConsoles.set({
    ...state,
    consoles: [...state.consoles, item],
    activeByProfile: { ...state.activeByProfile, [profileId]: item.id },
  });
  tableOpened.set({ id: item.id });
  return item.id;
}

// Una pestaña nueva para un reporte o una explicacion.
export function openSurfaceConsole(
  profileId: string,
  title: string,
  surface: NonNullable<QueryConsole["surface"]>,
  activate: boolean,
  // La conexion que lee; sin ella, la de la consola activa.
  target?: string,
): string {
  const state = get(queryConsoles);
  const item: QueryConsole = { id: createId(), profileId, ...withTarget(profileId, target ?? activeTarget(state, profileId)), title, sql: "", filePath: null, savedSql: "", table: null, surface };
  queryConsoles.set({
    ...state,
    consoles: [...state.consoles, item],
    activeByProfile: activate ? { ...state.activeByProfile, [profileId]: item.id } : state.activeByProfile,
  });
  return item.id;
}

const sameObject = (a: ObjectRef, b: ObjectRef) =>
  a.kind === b.kind && a.schema === b.schema && a.name === b.name && a.table === b.table && a.arguments === b.arguments;

// El codigo de una rutina o un trigger, en la pestaña que ya lo tenia o en una
// nueva.
export function openSourceConsole(profileId: string, object: ObjectRef, target: string): string {
  const open = get(queryConsoles).consoles.find(
    (item) => item.profileId === profileId && targetOf(item) === target && item.object && sameObject(item.object, object),
  );
  if (open) {
    activateQueryConsole(profileId, open.id);
    return open.id;
  }
  const id = openSurfaceConsole(profileId, object.name, "source", true, target);
  setSourceTab(id, { object });
  return id;
}

export function setSourceTab(id: string, patch: Partial<Pick<QueryConsole, "object" | "sql" | "savedSql">>): void {
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  }));
}

// Las pestañas de datos de una tabla en una conexion.
export function tableTabs(target: string, schema: string, name: string): QueryConsole[] {
  return get(queryConsoles).consoles.filter((item) => targetOf(item) === target && item.table?.schema === schema && item.table.name === name);
}

// Tablas cuyas filas cambiaron desde el explorador: sus pestañas se vuelven a
// leer.
export const tablesChanged = writable<{ ids: string[] } | null>(null);

// Un objeto cambio de nombre: sus pestañas siguen siendo suyas. Devuelve las de
// codigo que hay que volver a leer.
export function followRenamed(target: string, object: { kind: string; schema: string; name: string; arguments: string; table: string }, to: string): string[] {
  const data = object.kind === "table" || object.kind.endsWith("iew") ? tableTabs(target, object.schema, object.name).map((item) => item.id) : [];
  const code: string[] = [];
  const title = (item: QueryConsole) => (item.title === object.name ? to : item.title);
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) => {
      if (data.includes(item.id) && item.table) return { ...item, title: title(item), table: { ...item.table, name: to } };
      const own = item.object;
      if (!own || targetOf(item) !== target || own.schema !== object.schema) return item;
      if (own.kind === object.kind && own.name === object.name && own.arguments === object.arguments && own.table === object.table) {
        code.push(item.id);
        return { ...item, title: title(item), object: { ...own, name: to } };
      }
      // El trigger de una tabla renombrada.
      if (object.kind !== "trigger" && own.kind === "trigger" && own.table === object.name) {
        code.push(item.id);
        return { ...item, object: { ...own, table: to } };
      }
      return item;
    }),
  }));
  if (data.length > 0) tablesChanged.set({ ids: data });
  return code;
}

// La pestaña de una tabla pasa a ser de datos sin dejar de ser la misma: su
// grilla y lo que muestra siguen ahi.
export function turnIntoData(id: string): void {
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) => (item.id === id && item.table ? { ...item, table: null, surface: "data", origin: item.table } : item)),
  }));
}

export function setTableFilters(
  id: string,
  filters: Pick<TableTab, "where" | "conditions">,
): void {
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) =>
      item.id === id && item.table ? { ...item, table: { ...item.table, ...filters } } : item,
    ),
  }));
}

export function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

// Registra que la pestaña se guardo en `filePath` con el contenido `sql`
// (el que efectivamente se escribio, que puede ser anterior al texto actual
// si el usuario siguio tecleando mientras se guardaba). Una consola pasa a
// ser un archivo y toma el nombre de este.
export function markQueryConsoleSaved(id: string, filePath: string, sql: string, encoding: TextEncoding): void {
  const saved = get(queryConsoles).consoles.find((item) => item.id === id);
  if (saved) rememberFileTarget(saved.profileId, filePath, targetOf(saved));
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) =>
      item.id === id
        ? { ...item, filePath, savedSql: sql, encoding, savedEncoding: encoding, title: fileNameFromPath(filePath) }
        : item,
    ),
  }));
}

// El archivo cambio de ruta (renombrado desde la pestaña o desde el arbol
// de archivos): toda pestaña que lo tuviera abierto sigue apuntandolo.
export function retargetQueryConsoleFile(oldPath: string, newPath: string): void {
  // Su conexion recordada sigue al archivo, en cada espacio.
  for (const [key, target] of Object.entries(fileTargets())) {
    const [spaceId, filePath] = JSON.parse(key) as [string, string];
    if (filePath === oldPath) rememberFileTarget(spaceId, newPath, target);
  }
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) =>
      item.filePath === oldPath ? { ...item, filePath: newPath, title: fileNameFromPath(newPath) } : item,
    ),
  }));
}

// El archivo ya no existe (se mando a la papelera): sus pestañas abiertas
// vuelven a ser consolas con el mismo texto, asi no se pierde nada y quedan
// marcadas como sin guardar.
export function detachQueryConsoleFile(path: string): void {
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) => (item.filePath === path ? { ...item, filePath: null } : item)),
  }));
}

// Abre un .sql como pestaña. Si ya estaba abierto en esta conexion, solo lo
// activa (sin pisar lo que se este editando).
export function openSqlFileConsole(
  profileId: string,
  filePath: string,
  contents: string,
  encoding: TextEncoding = DEFAULT_TEXT_ENCODING,
): string {
  const state = get(queryConsoles);
  const existing = state.consoles.find((item) => item.profileId === profileId && item.filePath === filePath);
  if (existing) {
    activateQueryConsole(profileId, existing.id);
    return existing.id;
  }
  const item: QueryConsole = {
    id: createId(),
    profileId,
    ...withTarget(profileId, rememberedTarget(profileId, filePath) ?? activeTarget(state, profileId)),
    title: fileNameFromPath(filePath),
    sql: contents,
    filePath,
    savedSql: contents,
    encoding,
    savedEncoding: encoding,
    table: null,
  };
  // Desde la primera vez: al reabrirlo no puede heredar otra.
  const target = targetOf(item);
  if (spaceMembers.get(profileId)?.includes(target)) rememberFileTarget(profileId, filePath, target);
  queryConsoles.set({
    ...state,
    consoles: [...state.consoles, item],
    activeByProfile: { ...state.activeByProfile, [profileId]: item.id },
  });
  return item.id;
}

// Reordena las pestañas de consola de una conexion (arrastrar con el mouse).
// El orden vive en el arreglo de consolas, que se persiste: sobrevive a
// recargar la app. Los indices son los de las consolas de ESA conexion.
export function reorderQueryConsoles(profileId: string, from: number, to: number): void {
  queryConsoles.update((state) => {
    const own = state.consoles.filter((item) => item.profileId === profileId);
    if (from < 0 || from >= own.length || to < 0 || to >= own.length || from === to) return state;
    const reordered = [...own];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved);
    // Las de otras conexiones quedan donde estaban; las de esta ocupan sus
    // mismos lugares del arreglo, en el orden nuevo.
    let next = 0;
    return {
      ...state,
      consoles: state.consoles.map((item) => (item.profileId === profileId ? reordered[next++] : item)),
    };
  });
}

export function renameQueryConsole(id: string, title: string): void {
  const trimmed = title.trim();
  if (!trimmed) return;
  queryConsoles.update((state) => ({
    ...state,
    consoles: state.consoles.map((item) => (item.id === id ? { ...item, title: trimmed } : item)),
  }));
}

// `returnTo`: la pestaña a la que se vuelve, en vez de la vecina.
export function closeQueryConsole(profileId: string, id: string, returnTo?: string): void {
  const state = withoutExecution(get(queryConsoles), id);
  const profileConsoles = state.consoles.filter((item) => item.profileId === profileId);
  const closedIndex = profileConsoles.findIndex((item) => item.id === id);
  if (closedIndex === -1) return;

  const remaining = profileConsoles.filter((item) => item.id !== id);
  // Cerrar la ultima no crea otra en su lugar: el workspace queda vacio y
  // ofrece crear una consola o abrir un archivo.
  if (remaining.length === 0) {
    const { [profileId]: _closed, ...activeByProfile } = state.activeByProfile;
    queryConsoles.set({
      ...state,
      consoles: state.consoles.filter((item) => item.id !== id),
      activeByProfile,
    });
    return;
  }

  const currentActive = state.activeByProfile[profileId];
  const nextActive = currentActive === id
    ? (remaining.find((item) => item.id === returnTo) ??
        (profileConsoles[closedIndex].table ? remaining.find((item) => item.id === lastSql.get(profileId)) : undefined) ??
        remaining[Math.min(closedIndex, remaining.length - 1)]).id
    : currentActive;
  queryConsoles.set({
    ...state,
    consoles: state.consoles.filter((item) => item.id !== id),
    activeByProfile: { ...state.activeByProfile, [profileId]: nextActive },
  });
}

// Todas las consolas de un espacio pasan a otro, cada una con su conexion: la
// que era la del propio espacio queda escrita.
export function moveSpaceConsoles(from: string, to: string): void {
  // Tambien los archivos cerrados: al reabrirlos vuelven a su conexion.
  for (const [key, target] of Object.entries(fileTargets())) {
    const [spaceId, filePath] = JSON.parse(key) as [string, string];
    if (spaceId === from) rememberFileTarget(to, filePath, target);
  }
  queryConsoles.update((state) => {
    const { [from]: active, ...activeByProfile } = state.activeByProfile;
    return {
      ...state,
      consoles: state.consoles.map((item) => {
        if (item.profileId !== from) return item;
        const target = targetOf(item);
        if (item.filePath) rememberFileTarget(to, item.filePath, target);
        const { target: _previous, ...rest } = item;
        return { ...rest, profileId: to, ...withTarget(to, target) };
      }),
      activeByProfile: active ? { ...activeByProfile, [to]: active } : activeByProfile,
    };
  });
  const last = lastSql.get(from);
  if (last) lastSql.set(to, last);
  lastSql.delete(from);
}

// Quita todas las consolas de un perfil (y su estado de ejecucion), para
// cuando el perfil se elimina.
export function forgetProfileConsoles(profileId: string): void {
  queryConsoles.update((state) => {
    // Sus consolas y, en otros espacios, sus tablas. Las consolas de otro
    // espacio que la usaban conservan el destino: no pasan solas a otra base.
    const removed = new Set(
      state.consoles
        .filter((item) => item.profileId === profileId || (item.table && targetOf(item) === profileId))
        .map((item) => item.id),
    );
    const executionByConsole = Object.fromEntries(
      Object.entries(state.executionByConsole).filter(([key]) => !removed.has(key)),
    );
    const { [profileId]: _active, ...activeByProfile } = state.activeByProfile;
    return {
      ...state,
      consoles: state.consoles.filter((item) => !removed.has(item.id)),
      activeByProfile,
      executionByConsole,
    };
  });
}
