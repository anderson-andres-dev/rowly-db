// Ejecuciones de una consola, de punta a punta. Dos piezas:
//
// - createExecutionSession: las ejecuciones en curso por consola, cada una con
//   un id con el que se puede cancelar mientras corre. Es el unico llamador de
//   executeQuery en el frontend.
// - createExecutionFlow: todo lo que lleva una sentencia del editor (o del
//   historial, una pagina, un orden, una recarga o una confirmacion) hasta su
//   resultado: preparar parametros, dividir en sentencias, confirmar,
//   ejecutar, registrar en la Salida y en el historial, y refrescar el
//   catalogo tras un DDL.
//
// La consola sigue siendo de stores/queryConsoles: aqui no hay estado propio
// mas alla de las ejecuciones en curso. La confirmacion tiene un solo camino:
// el backend la pide (confirmationRequired), queda pendiente en la consola y
// confirmPending() la retira de forma atomica antes de ejecutar.

import { get, writable, type Readable } from "svelte/store";
import { backendText } from "$lib/backend";
import {
  cancelQuery,
  classifyStatements,
  columnValues,
  countQueryRows,
  executeQuery,
  type PageRequest,
  type StatementCheck,
} from "$lib/queryExecution";
import { sqlTokens } from "$lib/editor/context";
import { splitStatements, type SqlLexical } from "$lib/sqlStatements";
import { nextSort, type SortDirection } from "$lib/results/gridSort";
import {
  canFilterOnServer,
  filterRequests,
  serverValueCounts,
  type ColumnFilterRequest,
  NO_FILTER,
  type ColumnFilters,
  type ColumnValues,
  type ServerColumnValues,
} from "$lib/results/columnFilters";
import { appendLog } from "$lib/stores/executionLog";
import { recordQuery, type HistoryOutcome } from "$lib/stores/queryHistory";
import { forgetResultEdits, resetResultEdits } from "$lib/stores/resultEdits";
import { consoleOfKey } from "$lib/stores/pinnedResults";
import {
  type QueryExecutionState,
  beginQueryExecution,
  cancelQueryConfirmation,
  clearQueryResult,
  executionForConsole,
  finishQueryExecution,
  queryConsoles,
  requireQueryConfirmation,
  setQueryColumnFilters,
  setQueryCounting,
  setQueryIsolated,
  setQuerySort,
  setQueryTotalRows,
  stopQueryExecution,
  takeQueryConfirmation,
} from "$lib/stores/queryConsoles";
import type { MessageKey, MessageParams } from "$lib/i18n";
import type { DestructiveStatement, ExecuteQueryResponse, QueryExecutionResult,
  ResultPage, } from "$lib/types";
import { OUTPUT_TAB } from "./resultTabs";

export interface ExecutionBackend {
  execute(
    connection: number | null,
    consoleId: string,
    sql: string,
    confirmed: DestructiveStatement | null,
    page: PageRequest,
    executionId: string,
  ): Promise<ExecuteQueryResponse>;
  cancel(executionId: string): Promise<void>;
  newId(): string;
}

export interface Peek {
  done: Promise<ExecuteQueryResponse>;
  cancel(): void;
}

// Lo que dio una relectura de "vigilar". `skipped`: ahora no se puede, o
// entretanto el resultado ya es otro.
export type WatchRead = { type: "unchanged" | "changed" | "skipped" } | { type: "failed"; message: string };

export interface ExecutionSession {
  // Una lectura que no es una ejecucion de la consola: no se anota ni ocupa
  // su cancelacion.
  peek(consoleId: string, connection: number | null, sql: string, page: PageRequest): Peek;
  // Consolas con una cancelacion pedida y aun sin respuesta.
  cancelling: Readable<Record<string, boolean>>;
  run(
    consoleId: string,
    connection: number | null,
    sql: string,
    confirmed: DestructiveStatement | null,
    page: PageRequest,
  ): Promise<{ response: ExecuteQueryResponse; cancelled: boolean }>;
  // true si habia una ejecucion que cancelar (aunque ya se hubiera pedido).
  cancel(consoleId: string): boolean;
}

// El de la app: los comandos execute_query y cancel_query.
export const tauriExecutionBackend: ExecutionBackend = {
  execute: executeQuery,
  cancel: cancelQuery,
  newId: () => crypto.randomUUID(),
};

// La consola no puede tener dos ejecuciones a la vez (beginQueryExecution de
// stores/queryConsoles lo impide); aun asi, si una ejecucion vieja termina
// despues de que empezo otra, no borra el registro de la nueva.
export function createExecutionSession(backend: ExecutionBackend = tauriExecutionBackend): ExecutionSession {
  const running = new Map<string, string>();
  const cancelling = writable<Record<string, boolean>>({});
  let current: Record<string, boolean> = {};
  cancelling.subscribe((value) => (current = value));

  return {
    cancelling: { subscribe: cancelling.subscribe },

    peek(consoleId, connection, sql, page) {
      const executionId = backend.newId();
      return { done: backend.execute(connection, consoleId, sql, null, page, executionId), cancel: () => void backend.cancel(executionId) };
    },

    async run(consoleId, connection, sql, confirmed, page) {
      const executionId = backend.newId();
      running.set(consoleId, executionId);
      try {
        const response = await backend.execute(connection, consoleId, sql, confirmed, page, executionId);
        return { response, cancelled: current[consoleId] === true };
      } finally {
        if (running.get(consoleId) === executionId) {
          running.delete(consoleId);
          cancelling.update(({ [consoleId]: _done, ...rest }) => rest);
        }
      }
    },

    cancel(consoleId) {
      const executionId = running.get(consoleId);
      if (!executionId) return false;
      if (!current[consoleId]) {
        cancelling.update((value) => ({ ...value, [consoleId]: true }));
        void backend.cancel(executionId);
      }
      return true;
    },
  };
}

// Las mismas columnas, filas y valores: no hay nada que repintar.
export function sameRows(before: QueryExecutionResult, after: QueryExecutionResult): boolean {
  if (before.type !== "resultSet" || after.type !== "resultSet") return false;
  return (
    before.truncated === after.truncated &&
    before.rows.length === after.rows.length &&
    before.columns.length === after.columns.length &&
    before.columns.every((column, index) => column.name === after.columns[index].name) &&
    before.rows.every((row, index) => row.every((value, col) => value === after.rows[index][col]))
  );
}

type Text = (key: MessageKey, params?: MessageParams) => string;

// La linea de la Salida que resume un resultado: "500 filas obtenidas desde
// la fila 1 en 429 ms", "3 filas afectadas en 12 ms" o el error del servidor.
export function describeOutcome(
  result: QueryExecutionResult,
  offset: number,
  elapsedMs: number,
  text: Text,
  number: (value: number) => string,
): string {
  const ms = formatMs(elapsedMs, number);
  if (result.type === "resultSet") {
    const count = result.rows.length;
    if (count === 0) return text("workspace.output.noRows", { ms });
    return text(count === 1 ? "workspace.output.fetchedOne" : "workspace.output.fetchedOther", {
      count: number(count),
      from: number(offset + 1),
      ms,
    });
  }
  if (result.type === "command") {
    if (result.affectedRows === 0) return text("workspace.output.completed", { ms });
    return text(result.affectedRows === 1 ? "workspace.output.affectedOne" : "workspace.output.affectedOther", {
      count: number(result.affectedRows),
      ms,
    });
  }
  return result.code ? `[${result.code}] ${result.message}` : result.message;
}

// Duracion para la Salida: "1.234 ms", con los separadores del idioma.
export function formatMs(elapsedMs: number, number: (value: number) => string): string {
  return `${number(Math.round(elapsedMs))} ms`;
}

// Lo que el flujo necesita de la vista: lo que vive en el componente
// (pestañas, dialogos, marcas del editor) y el contexto de la conexion.
export interface ExecutionView {
  // El perfil de una conexion, para su historial.
  profileId(connection: number | null): string;
  // La conexion elegida ahora en la consola de `key`: la de toda ejecucion
  // nueva. null = sin conectar.
  connection(key: string): number | null;
  // El perfil y la base a los que apunta la consola de `key`; null = ya no esta.
  target(key: string): string | null;
  // La base de la conexion abierta; null sin conectar. La elegida puede ser ya
  // otra: la cambia tambien otra ventana.
  openDatabase?(key: string): string | null;
  // Su texto es el que se ve: su archivo no se esta leyendo ni cambio al leerlo.
  textSettled(key: string): Promise<boolean>;
  // La conecta si hace falta; false = no se pudo y no se ejecuta nada.
  ensureConnected(key: string): Promise<boolean>;
  // Sigue abierta en la ventana: lo que dio se puede volver a pedir.
  isOpen(connection: number | null): boolean;
  session?(connection: number | null): number | null;
  // Prefijo de las entradas "query" de la Salida (base o perfil).
  schema(connection: number | null): string;
  // Las reglas lexicas del motor de la consola de `key`.
  lexical(key: string): SqlLexical;
  text: Text;
  number(value: number): string;
  defaultPageSize(): number;
  showTab(consoleId: string, key: string): void;
  // La que se ve ahora (OUTPUT_TAB o su clave).
  shownTab(consoleId: string): string;
  // Un resultado nuevo en `key`: la edicion arranca de cero.
  resultReady(key: string, sql: string, result: QueryExecutionResult): void;
  // "Vigilar" trae filas distintas: `apply` las pone, y la grilla se queda
  // donde estaba y señala lo que cambio.
  refreshed?(key: string, before: QueryExecutionResult, after: QueryExecutionResult, apply: () => void): void;
  // Lo que hay en la grilla esta por cambiar a `result`: puede despedirlo.
  leaving?(key: string, result: QueryExecutionResult): Promise<void>;
  // La misma consulta quedo con otro orden u otros filtros.
  headersChanged?(key: string): void;
  // Pregunta antes de descartar cambios pendientes; false = no seguir.
  confirmDiscard(keys: string | string[]): Promise<boolean>;
  // Las pestañas que una ejecucion nueva reemplaza (la normal y las desfijadas).
  replaceableKeys(consoleId: string): string[];
  dropUnpinned(consoleId: string): void;
  // Abre una pestaña desfijada para un SELECT de un script y da su clave.
  newScriptTab(consoleId: string): string;
  // Pide los parametros con nombre; null = se cancelo el dialogo.
  fillParameters(sql: string, lexical: SqlLexical): Promise<string | null>;
  // Marca la sentencia `index` del script en el editor, si la consola sigue a la vista.
  markStatement(consoleId: string, index: number, outcome: "running" | QueryExecutionResult): void;
  refreshCatalog(connection: number | null): Promise<void>;
  // Otro cambio datos por fuera de la grilla: lo que los muestra es viejo.
  dataChanged?(sql: string, connection: number | null): void;
  notifyError(error: unknown): void;
}

export interface ExecutionFlow {
  cancelling: Readable<Record<string, boolean>>;
  // Ctrl+Enter, el boton Ejecutar o el historial.
  request(consoleId: string, sql: string): Promise<void>;
  confirmPending(consoleId: string): Promise<void>;
  cancelPending(consoleId: string): void;
  // `shown`: la pestaña de resultado a la vista.
  cancel(consoleId: string, shown?: string): boolean;
  reload(key: string): Promise<void>;
  // Vuelve a leer la pagina que se ve sin contarlo: sin Salida, sin historial
  // y sin tocar nada si las filas son las mismas.
  watchRead(key: string): { done: Promise<WatchRead>; cancel(): void };
  navigate(key: string, offset: number, pageSize: number): Promise<void>;
  sort(key: string, column: number, additive: boolean, direction?: SortDirection): Promise<void>;
  // La consulta de una pestaña de tabla (SELECT con sus filtros). Devuelve el
  // error del filtro, null si salio bien, o undefined si no llego a correr
  // (otra ejecucion en curso, cambios sin descartar o una confirmacion).
  // `isolated`: el paso de una pestaña de datos, que se lee en su propia
  // conexion y es otra consulta (sin los filtros de los encabezados).
  // `connection`: la de ese paso.
  table(key: string, sql: string, isolated?: boolean, connection?: number | null): Promise<string | null | undefined>;
  // El total de filas de la consulta del resultado (COUNT(*)), con su
  // registro en la Salida; null si no se pudo, se cancelo (cancelCount, o
  // cancel en su consola) o el resultado ya es otro. Pedido otra vez mientras
  // cuenta, es el mismo.
  count(key: string): Promise<number | null>;
  cancelCount(key: string): void;
  // La pestaña cambio de clave (fijar, desfijar): su conteo va con ella.
  moveCount(from: string, to: string): void;
  // Los filtros del embudo de las columnas: en la base, de vuelta a la
  // primera pagina; si la consulta no se filtra ahi, solo se guardan (el
  // grid filtra lo cargado).
  filter(key: string, filters: ColumnFilters): Promise<void>;
  // La consulta sin orden ni filtros de los encabezados.
  clearHeaders(key: string): Promise<void>;
  // Los valores del embudo de una columna en todo el resultado; null si se
  // filtra lo cargado (o la base no pudo): los cuenta el grid.
  columnValues(key: string, column: number): Promise<ColumnValues | null>;
  firstPage(key: string): PageRequest;
  // Algo que ya corrio por otro lado (el agente, en su propia conexion):
  // queda en la Salida y, con filas, en su pestaña.
  external(consoleId: string, run: ExternalRun): Promise<void>;
}

export interface ExternalRun {
  // Quien lo ejecuto, para la Salida.
  source: string;
  sql: string;
  result: QueryExecutionResult;
  page: ResultPage | null;
  // La pestaña que lo muestra; solo se pide si hay filas.
  tab(): string;
}

// Las sentencias que cambian el catalogo: tras ellas se recarga.
const CATALOG_DDL = new Set(["create", "drop", "alter", "rename", "comment"]);

// Un script abre como mucho estas pestañas de resultado.
export const MAX_SCRIPT_RESULT_TABS = 10;

export function createExecutionFlow(
  view: ExecutionView,
  session: ExecutionSession = createExecutionSession(),
  classify: (connection: number | null, consoleId: string, statements: string[]) => Promise<StatementCheck[]> = classifyStatements,
  countRows: (
    connection: number | null,
    consoleId: string,
    sql: string,
    filters?: ColumnFilterRequest[],
    isolated?: boolean,
    executionId?: string,
  ) => Promise<number> = countQueryRows,
  readValues: (
    connection: number | null,
    consoleId: string,
    sql: string,
    filters: ColumnFilterRequest[],
    column: ColumnFilterRequest,
    isolated?: boolean,
  ) => Promise<ServerColumnValues> = columnValues,
  cancelCounting: (executionId: string) => Promise<void> = cancelQuery,
): ExecutionFlow {
  // Los conteos en curso, por pestaña. `of`: el resultado que se cuenta.
  interface Count {
    key: string;
    of: QueryExecutionState;
    executionId: string;
    cancelled: boolean;
    total: Promise<number | null>;
  }
  const counts = new Map<string, Count>();
  // En la pestaña puede haber ya otro resultado, u otros filtros.
  const stillCounts = ({ key, of }: Count) => {
    const now = execution(key);
    return now.resultSql === of.resultSql && now.connection === of.connection && now.columnFilters === of.columnFilters;
  };
  function cancelCount(key: string): boolean {
    const running = counts.get(key);
    if (!running) return false;
    if (!running.cancelled) {
      running.cancelled = true;
      void cancelCounting(running.executionId);
    }
    return true;
  }
  // Con la sesion que hoy sirve a la del resultado (se pudo reconectar).
  const execution = (key: string) => {
    const state = executionForConsole(get(queryConsoles), key);
    const connection = view.session?.(state.connection) ?? state.connection;
    return connection === state.connection ? state : { ...state, connection };
  };
  const outcomeText = (result: QueryExecutionResult, offset: number, elapsedMs: number) =>
    describeOutcome(result, offset, elapsedMs, view.text, view.number);

  // Un resultado cuya conexion se cerro (o paso a otra base) se puede leer,
  // no volver a pedir. El backend lo rechazaria igual; aqui no se pierde lo
  // que se ve.
  function reachable(connection: number | null): boolean {
    if (view.isOpen(connection)) return true;
    view.notifyError(backendText({ key: "query.connectionChanged" }));
    return false;
  }

  // Las consolas con un DDL que quiza espera su COMMIT.
  const uncommittedDdl = new Set<string>();

  // Cancelar tarde no la deshace: cuenta lo que contesto el servidor.
  function changesCatalog(sql: string, result: QueryExecutionResult, key: string): boolean {
    if (result.type === "error") return false;
    const first = sqlTokens(sql, view.lexical(key)).find((token) => token.kind === "word");
    if (!first) return false;
    // Dentro de una transaccion solo lo ve su sesion: el catalogo se lee por
    // otra, y hasta el COMMIT no lo encuentra.
    if (first.text === "commit" || first.text === "end") return uncommittedDdl.delete(key);
    if (!CATALOG_DDL.has(first.text)) return false;
    uncommittedDdl.add(key);
    return true;
  }

  async function refreshAfterDdl(sql: string, result: QueryExecutionResult, connection: number | null, key: string) {
    if (changesCatalog(sql, result, key)) await refreshCatalog(connection);
  }

  async function refreshCatalog(connection: number | null) {
    try {
      await view.refreshCatalog(connection);
    } catch (error) {
      view.notifyError(error);
    }
  }

  // Una ejecucion nueva arranca en la primera pagina, con el tamaño que la
  // consola venia usando (o el predeterminado).
  function firstPage(key: string): PageRequest {
    const current = execution(key).page;
    return { offset: 0, pageSize: current?.pageSize ?? view.defaultPageSize() };
  }

  // Los filtros de la pestaña tal como los pide el backend, si se filtra en
  // la base: la consulta se pagina ahi y sus columnas se nombran sin
  // ambiguedad. Si un filtro ya fallo en la base (localFilters), se sigue
  // filtrando lo cargado.
  function serverFilters(key: string): ColumnFilterRequest[] | undefined {
    const current = execution(key);
    const result = current.result;
    if (current.localFilters || result?.type !== "resultSet" || !canFilterOnServer(result.columns, current.page)) {
      return undefined;
    }
    const requests = filterRequests(result.columns, current.columnFilters);
    return requests.length > 0 ? requests : undefined;
  }

  // Consulta nueva: sin el orden ni los filtros de los encabezados.
  function resetHeaders(key: string, isolated = false) {
    setQueryIsolated(key, isolated);
    setQuerySort(key, []);
    setQueryColumnFilters(key, new Map());
  }

  function applyResponse(
    key: string,
    connection: number | null,
    sql: string,
    response: ExecuteQueryResponse,
    paging: boolean,
  ) {
    if (response.type === "confirmationRequired") {
      requireQueryConfirmation(key, { connection, sql, statement: response.statement, subject: response.subject });
      return;
    }
    // Una pestaña fijada que falla al recargar o paginar conserva lo que
    // mostraba: el error queda en la Salida.
    if (key !== consoleOfKey(key) && response.result.type !== "resultSet") {
      stopQueryExecution(key);
      return;
    }
    finishQueryExecution(key, sql, response.result, response.page ?? null, paging, connection);
    view.resultReady(key, sql, response.result);
  }

  // Unico camino de toda sentencia suelta (Ctrl+Enter, confirmacion, pagina,
  // recarga): ejecuta, deja constancia en la Salida y aplica el resultado.
  // Si el backend pide confirmacion, no se ejecuto nada y no se registra.
  //
  // `key` es la pestaña de resultado que recibe el resultado (la normal de
  // la consola o una fijada); la Salida es siempre la de su consola. Con
  // filas, se muestra esa pestaña; con error o sin filas, la Salida.
  // `record`: ejecucion nueva desde el editor, queda en el historial (Ctrl+Shift+H).
  async function run(
    key: string,
    connection: number | null,
    sql: string,
    confirmed: DestructiveStatement | null,
    requested: PageRequest,
    paging = false,
    record = false,
    // La misma consulta con otro orden, filtro o datos: lo que sigue se ve moverse.
    moving = false,
  ) {
    const consoleId = consoleOfKey(key);
    const page = execution(key).isolated ? { ...requested, isolated: true } : requested;
    const startedAt = Date.now();
    const started = performance.now();
    let { response, cancelled } = await session.run(consoleId, connection, sql, confirmed, page);
    // Un filtro que la base no pudo aplicar (un tipo que no se compara, un
    // nombre que el motor no acepta en una subconsulta): queda en la Salida
    // y la pestaña sigue con la consulta sin filtrar, filtrando lo cargado.
    if (
      page.filters?.length &&
      !cancelled &&
      response.type === "completed" &&
      response.result.type === "error"
    ) {
      appendLog(consoleId, { kind: "query", schema: view.schema(connection), text: sql.trim(), at: startedAt });
      appendLog(consoleId, {
        kind: "error",
        text: view.text("workspace.output.filterFailed", { error: response.result.message }),
      });
      setQueryColumnFilters(key, execution(key).columnFilters, true);
      ({ response, cancelled } = await session.run(consoleId, connection, sql, confirmed, { ...page, filters: undefined }));
    }
    if (response.type === "completed") {
      const elapsed = performance.now() - started;
      appendLog(consoleId, { kind: "query", schema: view.schema(connection), text: sql.trim(), at: startedAt });
      appendLog(consoleId, {
        kind: response.result.type === "error" && !cancelled ? "error" : "info",
        text: cancelled
          ? view.text("workspace.output.cancelled")
          : outcomeText(response.result, response.page?.offset ?? 0, elapsed),
      });
      if (record) {
        recordQuery(view.profileId(connection), {
          sql,
          at: startedAt,
          durationMs: elapsed,
          outcome: cancelled ? "cancelled" : response.result.type === "error" ? "error" : "ok",
        });
      }
    }
    if (moving && response.type === "completed" && !cancelled) await view.leaving?.(key, response.result);
    applyResponse(key, connection, sql, response, paging);
    if (response.type === "completed") {
      view.showTab(consoleId, response.result.type === "resultSet" ? key : OUTPUT_TAB);
      if (moving && !cancelled && response.result.type === "resultSet") view.headersChanged?.(key);
      await refreshAfterDdl(sql, response.result, connection, key);
    }
  }

  // Varias sentencias (una seleccion o "Ejecutar todo"): antes de ejecutar
  // nada se analizan todas; si alguna no se puede analizar, no se ejecuta
  // ninguna, y si alguna pide confirmacion, se confirma una sola vez el
  // script entero (el guard muestra cuantas se ejecutaran). Despues corren
  // en orden, cada una con autocommit, y el script se detiene si falla o al
  // cancelar. Cada SELECT abre su pestaña (desfijada: la proxima ejecucion
  // la reemplaza); la ultima sentencia que corre queda en la pestaña normal.
  async function startScript(consoleId: string, connection: number | null, sql: string, statements: string[]) {
    const checks = await classify(connection, consoleId, statements);
    const invalid = checks.findIndex((check) => check.error !== undefined);
    if (invalid !== -1) {
      appendLog(consoleId, { kind: "query", schema: view.schema(connection), text: statements[invalid].trim(), at: Date.now() });
      const message = view.text("workspace.output.scriptInvalid", {
        index: invalid + 1,
        error: checks[invalid].error ?? "",
      });
      appendLog(consoleId, { kind: "error", text: message });
      finishQueryExecution(consoleId, sql, { type: "error", message }, null, false, connection);
      view.showTab(consoleId, OUTPUT_TAB);
      return;
    }
    const confirmations = checks.map((check) => check.confirmation ?? null);
    const first = confirmations.find((item) => item !== null);
    if (first) {
      requireQueryConfirmation(consoleId, { connection, sql, statement: first, script: { statements, confirmations } });
      return;
    }
    await runScript(consoleId, connection, sql, statements, confirmations);
  }

  async function runScript(
    consoleId: string,
    connection: number | null,
    sql: string,
    statements: string[],
    confirmations: (DestructiveStatement | null)[],
  ) {
    // Lo de la ejecucion anterior se va de entrada: los resultados nuevos
    // aparecen a medida que llegan.
    view.dropUnpinned(consoleId);
    clearQueryResult(consoleId);
    forgetResultEdits(consoleId);
    const startedAt = Date.now();
    const started = performance.now();
    let outcome: HistoryOutcome = "ok";
    let lastResultTab: string | null = null;
    let resultTabs = 0;
    // El catalogo se vuelve a leer una vez, al terminar: leerlo tras cada
    // CREATE hacia esperar a la sentencia siguiente.
    let catalogChanged = false;

    for (let index = 0; index < statements.length; index += 1) {
      const statement = statements[index].trim();
      const statementStarted = performance.now();
      view.markStatement(consoleId, index, "running");
      appendLog(consoleId, { kind: "query", schema: view.schema(connection), text: statement, at: Date.now() });
      const { response, cancelled } = await session.run(consoleId, connection, statement, confirmations[index], firstPage(consoleId));
      // execute_query vuelve a clasificar cada sentencia: si ahora pide una
      // confirmacion distinta, no se ejecuto y el script se detiene.
      const result: QueryExecutionResult =
        response.type === "completed"
          ? response.result
          : { type: "error", message: view.text("workspace.guard.stopped") };
      const page = response.type === "completed" ? (response.page ?? null) : null;
      view.markStatement(consoleId, index, result);
      appendLog(consoleId, {
        kind: result.type === "error" && !cancelled ? "error" : "info",
        text: cancelled
          ? view.text("workspace.output.cancelled")
          : outcomeText(result, page?.offset ?? 0, performance.now() - statementStarted),
      });
      // Siempre se llama: tambien anota el DDL que queda sin confirmar.
      if (changesCatalog(statement, result, consoleId)) catalogChanged = true;

      const stopped = result.type === "error" || cancelled;
      if (stopped || index === statements.length - 1) {
        finishQueryExecution(consoleId, statement, result, page, false, connection);
        view.resultReady(consoleId, statement, result);
        if (result.type === "resultSet") lastResultTab = consoleId;
        if (stopped) {
          outcome = cancelled ? "cancelled" : "error";
          const remaining = statements.length - index - 1;
          if (remaining > 0) {
            appendLog(consoleId, {
              kind: "info",
              text: view.text("workspace.output.scriptStopped", { count: view.number(remaining) }),
            });
          }
        }
        break;
      }
      if (result.type === "resultSet" && resultTabs < MAX_SCRIPT_RESULT_TABS) {
        const key = view.newScriptTab(consoleId);
        finishQueryExecution(key, statement, result, page, false, connection);
        view.resultReady(key, statement, result);
        lastResultTab = key;
        resultTabs += 1;
      }
    }

    recordQuery(view.profileId(connection), { sql, at: startedAt, durationMs: performance.now() - started, outcome });
    view.showTab(consoleId, outcome === "error" || !lastResultTab ? OUTPUT_TAB : lastResultTab);
    if (catalogChanged) await refreshCatalog(connection);
  }

  return {
    cancelling: session.cancelling,
    // Con una consulta esperando a que termine un conteo, los dos. En otra
    // conexion no se esperan: solo lo que se ve, o la consulta.
    cancel(consoleId, shown) {
      const console = consoleOfKey(consoleId);
      const own = [...counts.values()].filter((count) => consoleOfKey(count.key) === console);
      if (!execution(console).isExecuting) {
        for (const { key } of own) cancelCount(key);
        return session.cancel(consoleId) || own.length > 0;
      }
      const elsewhere = (count: Count) => count.of.isolated || count.of.connection !== view.connection(console);
      const seen = own.find((count) => count.key === shown);
      if (seen && elsewhere(seen)) return cancelCount(seen.key);
      for (const count of own) if (!elsewhere(count)) cancelCount(count.key);
      return session.cancel(consoleId);
    },
    firstPage,

    async external(consoleId, { source, sql, result, page, tab }) {
      const connection = view.connection(consoleId);
      appendLog(consoleId, { kind: "query", schema: `${source} ${view.schema(connection)}`, text: sql, at: Date.now() });
      appendLog(consoleId, {
        kind: result.type === "error" ? "error" : "info",
        text: outcomeText(result, page?.offset ?? 0, result.type === "error" ? 0 : result.executionTimeMs),
      });
      if (result.type === "resultSet") {
        const key = tab();
        resetHeaders(key, true);
        finishQueryExecution(key, sql, result, page, false, connection);
        view.resultReady(key, sql, result);
        // Si mira otro resultado, el nuevo espera en su pestaña.
        const shown = view.shownTab(consoleId);
        if (shown === OUTPUT_TAB || execution(shown).result?.type !== "resultSet") view.showTab(consoleId, key);
      }
      await refreshAfterDdl(sql, result, connection, consoleId);
      if (result.type === "command") view.dataChanged?.(sql, connection);
    },

    // Solicita una ejecucion nueva. No hace nada si esa consola ya esta
    // ejecutando. Con una confirmacion pendiente, la ejecucion nueva la
    // reemplaza: confirmar ejecuta siempre lo ultimo que se pidio, nunca un
    // bloque anterior. Nada se confirma por si solo.
    async request(consoleId, requested) {
      const target = view.target(consoleId);
      const database = view.openDatabase?.(consoleId) ?? null;
      if (!(await view.textSettled(consoleId))) return;
      // La conexion de la consola, conectandola si es la primera vez.
      if (!(await view.ensureConnected(consoleId))) return;
      // Mientras se esperaba se cerro o paso a otra base: lo pedido era para la
      // de antes, y nunca corre en otra.
      if (target === null || view.target(consoleId) !== target) return;
      if (database !== null && view.openDatabase?.(consoleId) !== database) return;
      // Antes de preguntar nada: la base elegida al pedirlo.
      const connection = view.connection(consoleId);
      if (!(await view.confirmDiscard(view.replaceableKeys(consoleId)))) return;
      cancelQueryConfirmation(consoleId);
      // Con las reglas del motor: las mismas con que el editor marca cada
      // sentencia del script. Los parametros se reemplazan antes de dividir.
      const lexical = view.lexical(consoleId);
      const sql = await view.fillParameters(requested, lexical);
      if (sql === null || !beginQueryExecution(consoleId)) return;
      resetHeaders(consoleId);
      const statements = splitStatements(sql, lexical).map((range) => sql.slice(range.from, range.to));
      if (statements.length === 0) {
        stopQueryExecution(consoleId);
        return;
      }
      if (statements.length > 1) {
        await startScript(consoleId, connection, sql, statements);
        return;
      }
      await run(consoleId, connection, statements[0], null, firstPage(consoleId), false, true);
      view.dropUnpinned(consoleId);
    },

    // La confirmacion del guard llama aqui. takeQueryConfirmation() retira el
    // pendiente de forma atomica antes del await: un doble click no confirma
    // dos veces.
    async confirmPending(consoleId) {
      const pending = takeQueryConfirmation(consoleId);
      if (!pending || !beginQueryExecution(consoleId)) return;
      resetHeaders(consoleId);
      if (pending.script) {
        await runScript(consoleId, pending.connection, pending.sql, pending.script.statements, pending.script.confirmations);
        return;
      }
      await run(consoleId, pending.connection, pending.sql, pending.statement, firstPage(consoleId), false, true);
      view.dropUnpinned(consoleId);
    },

    cancelPending(consoleId) {
      cancelQueryConfirmation(consoleId);
    },

    // Vuelve a ejecutar la consulta del resultado en la misma pagina, como
    // una ejecucion nueva (el total se vuelve a calcular). Con cambios
    // pendientes pregunta antes de descartarlos.
    async reload(key) {
      const current = execution(key);
      const sql = current.resultSql;
      if (!sql) return;
      // Una tabla se vuelve a abrir en la base de ahora, como desde el explorador.
      const isTable = get(queryConsoles).consoles.some((item) => item.id === key && item.table);
      if (isTable && !(await view.ensureConnected(key))) return;
      const connection = isTable ? view.connection(key) : current.connection;
      if (!reachable(connection) || !(await view.confirmDiscard(key)) || !beginQueryExecution(key)) return;
      const page = current.page ?? firstPage(key);
      await run(key, connection, sql, null, {
        offset: page.offset,
        pageSize: page.pageSize,
        sort: current.sort,
        filters: serverFilters(key),
      }, false, false, true);
    },

    watchRead(key) {
      const current = execution(key);
      const sql = current.resultSql;
      const before = current.result;
      const settled = (read: WatchRead) => ({ done: Promise.resolve(read), cancel: () => {} });
      if (current.isExecuting || current.counting || current.pendingConfirmation) return settled({ type: "skipped" });
      if (!sql || before?.type !== "resultSet") return settled({ type: "skipped" });
      if (!reachable(current.connection)) return settled({ type: "failed", message: view.text("workspace.output.cancelled") });
      const page = current.page ?? firstPage(key);
      const peek = session.peek(consoleOfKey(key), current.connection, sql, {
        offset: page.offset,
        pageSize: page.pageSize,
        sort: current.sort,
        filters: serverFilters(key),
        ...(current.isolated ? { isolated: true } : {}),
        watch: true,
      });
      const read = async (): Promise<WatchRead> => {
        const response = await peek.done;
        if (response.type !== "completed") return { type: "skipped" };
        const result = response.result;
        const now = execution(key);
        // Entretanto ejecuto, pagino u ordeno: esto era de antes.
        if (now.result !== before || now.resultSql !== sql || now.isExecuting) return { type: "skipped" };
        if (result.type === "error") return { type: "failed", message: result.message };
        if (result.type !== "resultSet") return { type: "skipped" };
        if (sameRows(before, result)) return { type: "unchanged" };
        const apply = () => {
          resetResultEdits(key, sql, now.connection);
          finishQueryExecution(key, sql, result, response.page ?? null, false, now.connection);
        };
        if (view.refreshed) view.refreshed(key, before, result, apply);
        else apply();
        return { type: "changed" };
      };
      return { done: read(), cancel: peek.cancel };
    },

    // Otra pagina de la consulta que produjo el resultado vigente (resultSql,
    // no el texto actual del editor, que puede haber cambiado). Paginar
    // conserva el orden elegido en los encabezados: cada pagina es consulta
    // + orden + LIMIT/OFFSET (el backend ordena ANTES de paginar).
    async navigate(key, offset, pageSize) {
      const current = execution(key);
      const sql = current.resultSql;
      if (!sql || !reachable(current.connection)) return;
      if (!(await view.confirmDiscard(key)) || !beginQueryExecution(key)) return;
      await run(key, current.connection, sql, null, { offset, pageSize, sort: current.sort, filters: serverFilters(key) }, true);
    },

    // Clic en un encabezado: nuevo orden, de vuelta a la primera pagina
    // (mismo tamaño). Es la misma consulta, asi que el total se conserva.
    async sort(key, column, additive, direction) {
      const current = execution(key);
      const sql = current.resultSql;
      if (!sql || !current.page?.sortable || !reachable(current.connection)) return;
      if (!(await view.confirmDiscard(key)) || !beginQueryExecution(key)) return;
      const sort = nextSort(current.sort, column, additive, direction);
      setQuerySort(key, sort);
      await run(
        key,
        current.connection,
        sql,
        null,
        { offset: 0, pageSize: current.page.pageSize, sort, filters: serverFilters(key) },
        true,
        false,
        true,
      );
    },

    // Los filtros se ejecutan mientras se arman. Un filtro con error no
    // borra lo que se estaba viendo: el error queda al lado de los filtros
    // y en la Salida. Los del embudo se conservan: son las mismas columnas.
    async table(key, sql, isolated = false, step) {
      const consoleId = consoleOfKey(key);
      // El paso de un resultado solo cambia ese resultado.
      const shown = execution(key);
      const own = step === undefined && !(isolated && shown.resultSql !== null);
      if (own && !(await view.ensureConnected(key))) return undefined;
      const connection = step !== undefined ? step : own ? view.connection(key) : shown.connection;
      if (!reachable(connection)) return undefined;
      const replaced = isolated ? key : view.replaceableKeys(key);
      if (!(await view.confirmDiscard(replaced)) || !beginQueryExecution(key)) {
        return undefined;
      }
      if (!isolated) setQuerySort(key, []);
      const startedAt = Date.now();
      const started = performance.now();
      const { response, cancelled } = await session.run(consoleId, connection, sql, null, {
        ...firstPage(key),
        ...(isolated ? { isolated } : { filters: serverFilters(key) }),
      });
      if (response.type !== "completed") {
        applyResponse(key, connection, sql, response, false);
        return undefined;
      }
      appendLog(consoleId, { kind: "query", schema: view.schema(connection), text: sql, at: startedAt });
      appendLog(consoleId, {
        kind: response.result.type === "error" && !cancelled ? "error" : "info",
        text: cancelled
          ? view.text("workspace.output.cancelled")
          : outcomeText(response.result, response.page?.offset ?? 0, performance.now() - started),
      });
      const hadRows = execution(key).result?.type === "resultSet";
      const error = response.result.type === "error" ? outcomeText(response.result, 0, 0) : null;
      if (error !== null && hadRows) {
        stopQueryExecution(key);
        return error;
      }
      if (isolated) {
        await view.leaving?.(key, response.result);
        resetHeaders(key, true);
      }
      applyResponse(key, connection, sql, response, false);
      view.showTab(consoleId, response.result.type === "resultSet" ? key : OUTPUT_TAB);
      if (!isolated) view.dropUnpinned(consoleId);
      return error;
    },

    count(key) {
      const running = counts.get(key);
      if (running && !running.cancelled && stillCounts(running)) return running.total;
      cancelCount(key);
      const consoleId = consoleOfKey(key);
      const current = execution(key);
      const sql = current.resultSql;
      if (!sql || !reachable(current.connection)) return Promise.resolve(null);
      const filters = serverFilters(key);
      setQueryCounting(key, true);
      const started = performance.now();
      appendLog(consoleId, {
        kind: "query",
        schema: view.schema(current.connection),
        text: `SELECT COUNT(*) FROM (${sql.trim()})${filters ? ` -- ${view.text("workspace.output.filteredSuffix")}` : ""}`,
      });
      const entry: Count = { key, of: current, executionId: crypto.randomUUID(), cancelled: false, total: Promise.resolve(null) };
      // Si otro conteo ya ocupa la pestaña, el giro es suyo.
      const settle = () => {
        if (counts.get(entry.key) === entry && execution(entry.key).counting) setQueryCounting(entry.key, false);
      };
      const read = async (): Promise<number | null> => {
        try {
          const total = await countRows(current.connection, consoleId, sql, filters, current.isolated, entry.executionId);
          if (entry.cancelled) return stopped();
          const valid = stillCounts(entry);
          if (valid) setQueryTotalRows(entry.key, sql, total);
          settle();
          appendLog(consoleId, {
            kind: "info",
            text: view.text(total === 1 ? "workspace.output.totalOne" : "workspace.output.totalOther", {
              count: view.number(total),
              ms: formatMs(performance.now() - started, view.number),
            }),
          });
          return valid ? total : null;
        } catch (error) {
          if (entry.cancelled) return stopped();
          settle();
          appendLog(consoleId, { kind: "error", text: String(error) });
          view.notifyError(error);
          return null;
        } finally {
          if (counts.get(entry.key) === entry) counts.delete(entry.key);
        }
      };
      const stopped = () => {
        settle();
        appendLog(consoleId, { kind: "info", text: view.text("workspace.output.cancelled") });
        return null;
      };
      counts.set(key, entry);
      entry.total = read();
      return entry.total;
    },

    cancelCount: (key) => void cancelCount(key),

    moveCount(from, to) {
      const running = counts.get(from);
      if (!running) return;
      counts.delete(from);
      counts.set(to, running);
      running.key = to;
    },

    // Desmarcar valores en el embudo. En la base es otra consulta (las mismas
    // filas filtradas), asi que el total se vuelve a calcular y se vuelve a
    // la primera pagina; con cambios pendientes, pregunta antes.
    async filter(key, filters) {
      const current = execution(key);
      const sql = current.resultSql;
      const result = current.result;
      const onServer =
        !!sql && !current.localFilters && result?.type === "resultSet" && canFilterOnServer(result.columns, current.page);
      if (!onServer) {
        setQueryColumnFilters(key, filters);
        return;
      }
      if (!reachable(current.connection)) return;
      if (!(await view.confirmDiscard(key)) || !beginQueryExecution(key)) return;
      setQueryColumnFilters(key, filters);
      await run(key, current.connection, sql, null, {
        offset: 0,
        pageSize: current.page?.pageSize ?? view.defaultPageSize(),
        sort: current.sort,
        filters: serverFilters(key),
      }, false, false, true);
    },

    async clearHeaders(key) {
      const current = execution(key);
      const sql = current.resultSql;
      if (!sql || !reachable(current.connection)) return;
      if (!(await view.confirmDiscard(key)) || !beginQueryExecution(key)) return;
      setQuerySort(key, []);
      setQueryColumnFilters(key, new Map());
      await run(key, current.connection, sql, null, firstPage(key), false, false, true);
    },

    async columnValues(key, column) {
      const current = execution(key);
      const sql = current.resultSql;
      const result = current.result;
      if (!sql || current.localFilters || result?.type !== "resultSet" || !canFilterOnServer(result.columns, current.page)) {
        return null;
      }
      const info = result.columns[column];
      if (!info || !view.isOpen(current.connection)) return null;
      try {
        const server = await readValues(current.connection, consoleOfKey(key), sql, serverFilters(key) ?? [], {
          name: info.name,
          dataType: info.type,
          excluded: [],
        }, current.isolated);
        return { values: serverValueCounts(server, current.columnFilters.get(column) ?? NO_FILTER), complete: !server.truncated };
      } catch (error) {
        appendLog(consoleOfKey(key), { kind: "error", text: String(error) });
        return null;
      }
    },
  };
}
