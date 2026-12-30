// Trabajar sobre las filas con el agente: los pasos de una pestaña de datos,
// las filas resaltadas y los cambios que propone. Las filas siguen siendo de
// stores/queryConsoles y el borrador de stores/resultEdits; aqui vive lo que
// los une. Nada de esto escribe en la base: aplicar es del usuario
// (workspace/resultChanges.ts).
import { get, writable, type Readable } from "svelte/store";
import { AGENT_NAMES, AgentActionError, type AgentKind } from "$lib/agent/bridge";
import type { SqlProfile } from "$lib/engines";
import { invalidCells } from "$lib/results/cellTypes";
import {
  addRow,
  deleteRows,
  pendingCount,
  setCellValue,
  type CellValue,
  type EditableColumn,
  type PendingEdits,
  type ResultEditInfo,
  type RowRange,
} from "$lib/results/resultEditing";
import type { DatasetFailure } from "$lib/report/surfaces";
import { executionForConsole, hasOwnGrid, queryConsoles, turnIntoData } from "$lib/stores/queryConsoles";
import { consoleOfKey } from "$lib/stores/pinnedResults";
import { clearResultPendingEdits, commitResultEdits, editStateFor, resultEdits } from "$lib/stores/resultEdits";
import type { ExecuteQueryResponse, QueryColumn, QueryExecutionResult, QueryRow } from "$lib/types";
import type { ExecutionFlow } from "$lib/workspace/executionSession";
import { motionOf, outOfOrder } from "./motion";
import { transition, type Page, type Transition } from "./transition";
import { identity, keysWhere, locate, matchingSql, storedValue } from "./liveSql";

export interface DataStep {
  label: string;
  sql: string;
  // La conexion donde se leyo.
  connection: number | null;
}

export interface RowMark {
  label: string;
  where: string;
  // Consulta para la que se evaluo.
  sql: string;
  // Las que estan a la vista, y cuantas hay en toda la consulta.
  rows: ReadonlySet<number>;
  total: number;
}

export interface LiveTab {
  // Vacio en una pestaña de tabla.
  steps: DataStep[];
  at: number;
  mark: RowMark | null;
  // Quien propuso el borrador que hay en la grilla.
  proposal: AgentKind | null;
  // Lo que cambio con el ultimo paso: columnas nuevas, y cuantas filas habia.
  change: { columns: ReadonlySet<number>; names: string[]; rows: [number, number] | null } | null;
  // Que decidio el usuario sobre el ultimo borrador del agente.
  decided: "applied" | "discarded" | "failed" | null;
  // Lo que se guardo de el, y cuantas filas habia cambiado el usuario.
  saved: { rows: number; retouched: number } | null;
  // Lo que el agente esta consultando para esta grilla, con su nombre.
  reading: string | null;
  // Ya llego y lo reemplaza casi todo, o cambia las filas: se anuncia con el
  // cargador aunque la consulta fuera inmediata.
  loading: boolean;
}

// `open`: el usuario volvio a escribirle al agente, o no contesto a tiempo.
// `retouched`: filas que el usuario cambio por su cuenta antes de guardar.
export type Decision = { status: "applied"; rows: number; retouched: number } | { status: "failed"; error: string } | { status: "discarded" | "open" };

export interface EditRequest {
  where?: string;
  rows?: "marked" | "selected" | "new";
  newRow?: number;
  set?: SetColumn[];
  insert?: Record<string, unknown>[];
  delete?: boolean;
}

// Lo que se ve cambiar en la grilla al dejar un borrador.
export interface Played {
  cells: { row: number; col: number }[];
  inserted: number[];
  deleted: number[];
}

export interface SetColumn {
  column: string;
  value?: string | number | boolean | null;
  expression?: string;
}

export type Rows = { rows: QueryRow[]; truncated: boolean };

export interface LivePort {
  flow(): Pick<ExecutionFlow, "external" | "table">;
  // El motor y la conexion de la pestaña de esa grilla.
  engine(key: string): SqlProfile | null;
  connection(key: string): number | null;
  // Una lectura aislada (services/report_query.rs).
  read(sql: string, limit: number, signal: AbortSignal, key: string): Promise<Rows | DatasetFailure>;
  // La pestaña con grilla que el usuario tiene delante.
  // La de esa conexion (un perfil); con otra a la vista, ninguna.
  activeTab(connection?: string | null): string | null;
  openTab(title: string, connection?: string | null): string;
  focusTab(id: string): void;
  tableSql(id: string): string;
  // El nombre de lo que muestra una grilla.
  nameOf(key: string): string;
  // El resultado de una consola sale ahora de otra consulta: la escribe en la
  // sentencia que lo produjo.
  rewritten(key: string, from: string, to: string): void;
  selectedRows(key: string): number[];
  reveal(key: string, range: RowRange): Promise<void>;
  leave(key: string, change: Transition): Promise<void>;
  // Termina cuando todo esta en su sitio.
  enter(key: string, change: Transition): Promise<void> | void;
  play(key: string, played: Played): void;
  showColumn(key: string, column: number): void;
}

const EMPTY: LiveTab = { steps: [], at: 0, mark: null, proposal: null, change: null, decided: null, saved: null, reading: null, loading: false };
const MAX_STEPS = 20;
// La pagina mas grande que muestra una grilla.
const MAX_MARKED = 10_000;
export const MAX_PROPOSED = 500;
const EDIT_INFO_WAIT_MS = 3000;
// Quien lo pidio mira la terminal: menos que esto y las filas cambiarian sin
// que se note que fue a buscar datos.
const LOADING_MIN_MS = 350;
// Las filas que caben en una pantalla, para saber que se va a mover.
const SCREEN_ROWS = 30;
// Menos que lo que espera Rust (agent_tools.rs, DECISION_TIMEOUT).
const DECISION_WAIT_MS = 720_000;
const MAX_NEW_ROWS = 50;
// Lo que se espera a que el usuario rehaga un borrador que deshizo.
const REDO_WAIT_MS = 4000;

const failed = (result: Rows | DatasetFailure): result is DatasetFailure => "agent" in result;
const flat = (sql: string) => sql.replace(/\s+/g, " ").trim();
const base = (sql: string) => sql.trim().replace(/;\s*$/, "");

export type LiveData = ReturnType<typeof createLiveData>;

export function createLiveData(port: LivePort) {
  const tabs = writable<Record<string, LiveTab>>({});
  const live = (key: string) => get(tabs)[key] ?? EMPTY;
  const patch = (key: string, change: Partial<LiveTab>) => tabs.update((all) => ({ ...all, [key]: { ...(all[key] ?? EMPTY), ...change } }));
  const execution = (key: string) => executionForConsole(get(queryConsoles), key);
  const edits = (key: string) => editStateFor(get(resultEdits), key);
  const pending = (key: string) => pendingCount(edits(key).edits);
  // La ultima evaluacion pedida por pestaña: las anteriores llegan tarde.
  const marking = new Map<string, AbortController>();
  // El borrador tal como lo dejo el agente. Si el usuario lo retoco, ya es suyo
  // tambien: ni se reemplaza ni lo descarta el agente.
  const drafts = new Map<string, PendingEdits>();
  // Lo que puso el agente en cada borrador, para poder quitar solo eso.
  const authored = new Map<string, PendingEdits>();
  // Cada estado del borrador con lo que era del agente: deshacer y rehacer
  // vuelven a uno de ellos, y sigue siendo suyo.
  const known = new WeakMap<PendingEdits, { agent: AgentKind; authored: PendingEdits | undefined; whole: boolean }>();
  // Las pestañas donde el usuario fue a otro paso sin que el agente lo sepa, y
  // las que cerro.
  const moved = new Set<string>();
  const closedByUser = new Set<string>();
  // Volver a un paso no agrega nada: sus columnas no son nuevas.
  const revisiting = new Set<string>();
  // La columna de la que trata el paso que esta llegando.
  const focusing = new Map<string, string>();
  // La consulta de cada resultado de una consola: si el usuario ejecuta otra,
  // sus pasos y lo resaltado ya no son de estas filas.
  const sources = new Map<string, string>();
  // Lo que habia en la grilla antes del resultado que esta llegando.
  const before = new Map<string, Page>();
  // Se aplico una fila nueva: la recarga va a ella, al final.
  const saved = new Set<string>();
  // Quien espera a que el usuario decida, por pestaña.
  const waiting = new Map<string, Set<(decision: Decision) => void>>();
  let typedAt = -1;
  function settle(key: string, decision: Decision) {
    for (const resolve of waiting.get(key) ?? []) resolve(decision);
    waiting.delete(key);
    if (decision.status === "open") return;
    patch(key, { decided: decision.status, saved: decision.status === "applied" ? { rows: decision.rows, retouched: decision.retouched } : null });
  }

  function page(key: string): Page | null {
    const { result } = execution(key);
    return result?.type === "resultSet" ? result : null;
  }

  // Lo que se va sale de la grilla antes de que llegue lo nuevo.
  async function leaving(key: string, result: QueryExecutionResult) {
    const old = page(key);
    before.delete(key);
    if (!old || result.type !== "resultSet") return;
    before.set(key, old);
    const change = transition(old, result);
    if (change) await port.leave(key, change);
  }

  // Y lo que llega se muestra llegando.
  function arrived(key: string) {
    const old = before.get(key);
    before.delete(key);
    const now = page(key);
    const change = old && now ? transition(old, now) : null;
    // Ordenar o filtrar a mano se ve igual, sin pasos que contar.
    if (!get(tabs)[key]) return change ? port.enter(key, change) : undefined;
    if (!old || !now || !change) return patch(key, { change: null });
    const added = revisiting.has(key) ? [] : change.addedColumns;
    patch(key, {
      change: {
        columns: new Set(added),
        names: added.map((index) => now.columns[index].name),
        // Con mas filas que las cargadas, contarlas diria otra cosa.
        rows: old.truncated || now.truncated || old.rows.length === now.rows.length ? null : [old.rows.length, now.rows.length],
      },
    });
    // Si cambiaron las columnas, la vista ya va a ellas.
    const asked = change.addedColumns.length > 0 || outOfOrder(change.colFrom).size > 0 ? undefined : focusing.get(key);
    void Promise.resolve(port.enter(key, change)).then(() => {
      const column = asked === undefined || page(key) !== now ? -1 : now.columns.findIndex(({ name }) => name.toLowerCase() === asked.toLowerCase());
      if (column >= 0) port.showColumn(key, column);
    });
  }

  function doneReading(key: string) {
    const { reading, loading } = live(key);
    if (reading !== null || loading) patch(key, { reading: null, loading: false });
  }

  const untouched = (key: string) => live(key).proposal !== null && drafts.get(key) === edits(key).edits;

  function remember(key: string, agent: AgentKind) {
    known.set(edits(key).edits, { agent, authored: authored.get(key), whole: untouched(key) });
  }

  function forget(key: string) {
    marking.get(key)?.abort();
    drafts.delete(key);
    before.delete(key);
    saved.delete(key);
    moved.delete(key);
    sources.delete(key);
  }

  const stops = [
    // Aplicado, descartado o deshecho por el usuario: ya no hay propuesta.
    resultEdits.subscribe((state) => {
      for (const [key, tab] of Object.entries(get(tabs))) {
        const now = editStateFor(state, key).edits;
        if (pendingCount(now) > 0) {
          const was = known.get(now);
          if (was) {
            if (was.authored) authored.set(key, was.authored);
            if (was.whole) drafts.set(key, now);
            if (!tab.proposal) patch(key, { proposal: was.agent, decided: null });
          } else if (tab.proposal) remember(key, tab.proposal);
          continue;
        }
        if (!tab.proposal) continue;
        patch(key, { proposal: null });
        if (tab.decided === "applied") continue;
        // Deshecho, todavia se puede rehacer: no es un descarte hasta que pasa
        // un momento.
        if (editStateFor(state, key).undone.length === 0) settle(key, { status: "discarded" });
        else setTimeout(() => pending(key) === 0 && live(key).decided === null && settle(key, { status: "discarded" }), REDO_WAIT_MS);
      }
    }),
    queryConsoles.subscribe(({ consoles, executionByConsole }) => {
      const open = new Set(consoles.map((item) => item.id));
      const closed = Object.keys(get(tabs)).filter((key) => !open.has(consoleOfKey(key)) || (!open.has(key) && !executionByConsole[key]));
      if (closed.length === 0) return;
      for (const key of closed) {
        forget(key);
        closedByUser.add(key);
        settle(key, { status: "discarded" });
      }
      tabs.update((all) => Object.fromEntries(Object.entries(all).filter(([key]) => open.has(key))));
    }),
  ];

  const gridOf = (key: string) => get(queryConsoles).consoles.find((item) => item.id === consoleOfKey(key)) ?? { table: null, surface: undefined };

  // La pestaña de una grilla: la propia (una tabla, datos) o la consola de un
  // resultado, cuya clave es la de la consola o la de su pestaña fijada.
  function gridTab(key: string) {
    const tab = get(queryConsoles).consoles.find((item) => item.id === consoleOfKey(key));
    if (closedByUser.has(key) && (!tab || !page(key))) {
      throw new AgentActionError("closed_by_user", "The user closed that tab, and its steps are gone. Do not rebuild it: ask whether they still want it.");
    }
    if (!tab || (key !== tab.id && !get(queryConsoles).executionByConsole[key])) {
      throw new AgentActionError("not_found", "No tab with that id is open. Read the context again.", true);
    }
    if (!hasOwnGrid(tab) && !page(key)) {
      throw new AgentActionError("not_a_grid", "That tab shows no rows. Show them with show_data first.", true);
    }
    return tab;
  }

  function shown(key: string): { sql: string; columns: QueryColumn[]; rows: QueryRow[] } {
    const { result, resultSql, isExecuting } = execution(key);
    if (isExecuting || (!result && !resultSql)) throw new AgentActionError("not_ready", "The rows of that tab are still loading.", true);
    if (result?.type !== "resultSet" || !resultSql) throw new AgentActionError("not_ready", "That tab shows no rows.", true);
    return { sql: base(resultSql), columns: result.columns, rows: result.rows };
  }

  // Cambios sin aplicar: una consulta nueva los perderia.
  function assertNothingPending(key: string) {
    if (pending(key) === 0) return;
    throw new AgentActionError(
      "pending_changes",
      untouched(key)
        ? "Your draft is still in the grid. Ask the user to apply or discard it, or drop it with discard_changes."
        : "The user has unapplied edits in that grid. Ask them to apply or discard those first.",
      true,
    );
  }

  // Que filas de la consulta cumplen `where`, y cuales de esas se ven.
  async function evaluate(key: string, where: string, expressions: string[], limit: number, signal: AbortSignal) {
    const engine = port.engine(key);
    if (!engine) throw new AgentActionError("no_connection", "This window has no database connection.", true);
    const before = shown(key);
    const picked = identity(before.columns, edits(key).info);
    const read = await port.read(matchingSql(before.sql, before.columns, picked, where, expressions, engine), limit, signal, key);
    if (signal.aborted) throw new AgentActionError("cancelled", "It was stopped.");
    if (failed(read)) throw new AgentActionError(read.agent.code, read.agent.message, true, read.agent.details);
    if (execution(key).result?.type !== "resultSet" || shown(key).rows !== before.rows) {
      throw new AgentActionError("conflict", "The grid changed meanwhile. Try again.", true);
    }
    return { ...before, found: locate(before.rows, picked, read.rows), total: read.rows.length, truncated: read.truncated };
  }

  async function mark(key: string, where: string, label: string, signal?: AbortSignal) {
    marking.get(key)?.abort();
    const control = new AbortController();
    marking.set(key, control);
    const stop = () => control.abort();
    signal?.addEventListener("abort", stop, { once: true });
    try {
      const { sql, rows, found, total, truncated } = await evaluate(key, where, [], MAX_MARKED, control.signal);
      if (truncated) {
        throw new AgentActionError("too_many", `Over ${MAX_MARKED} rows match. Narrow the rows with show_data first.`, true);
      }
      const next: RowMark = { label, where, sql, rows: new Set(found.keys()), total };
      return { mark: next, all: rows.length > 0 && found.size === rows.length };
    } finally {
      signal?.removeEventListener("abort", stop);
      if (marking.get(key) === control) marking.delete(key);
    }
  }

  function unmark(key: string) {
    marking.get(key)?.abort();
    if (live(key).mark) patch(key, { mark: null });
  }

  const wholeRows = (key: string, rows: Iterable<number>): RowRange => {
    const list = [...rows];
    const { columns } = shown(key);
    return { minRow: list.reduce((a, b) => Math.min(a, b)), maxRow: list.reduce((a, b) => Math.max(a, b)), minCol: 0, maxCol: columns.length - 1 };
  };

  // La editabilidad se analiza al llegar el resultado: puede faltar un instante.
  async function editable(key: string, signal: AbortSignal) {
    for (const deadline = Date.now() + EDIT_INFO_WAIT_MS; Date.now() < deadline && !signal.aborted; ) {
      const { info, blockedReason } = edits(key);
      if (info) return info;
      if (blockedReason !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new AgentActionError(
      "not_editable",
      "These rows cannot be edited; reason says why. Usually it takes a SELECT of one table with its primary key and no joins: show those rows with show_data and propose there. A table without a primary key needs run_query.",
      true,
      { reason: edits(key).blockedReason },
    );
  }

  // Cambios sobre filas que ya existen: cuales son y que valores quedan lo
  // dice la base.
  async function savedRows(key: string, info: ResultEditInfo, request: EditRequest, signal: AbortSignal) {
    const { columns, rows } = shown(key);
    const engine = port.engine(key);
    if (!engine) throw new AgentActionError("no_connection", "This window has no database connection.", true);
    let where = request.where?.trim();
    if (request.rows === "marked") where = live(key).mark?.where;
    if (request.rows === "selected") {
      const chosen = port.selectedRows(key).filter((row) => row < rows.length);
      if (chosen.length > MAX_PROPOSED) throw tooMany();
      where = keysWhere(rows, chosen, columns, identity(columns, info), engine);
    }
    if (!where) {
      throw new AgentActionError(
        request.rows ? "no_rows" : "invalid_arguments",
        request.rows ? `No rows are ${request.rows} in that grid. Ask the user which ones.` : "Say which rows: where, or rows.",
        true,
      );
    }
    // Cada columna: un valor fijo o algo que calcula la base por fila.
    const expressions: string[] = [];
    const targets = (request.set ?? []).map((item) => {
      const { index, column } = columnFor(info, item.column);
      if ((item.expression === undefined) === (item.value === undefined)) {
        throw new AgentActionError("invalid_arguments", `Send value or expression for ${item.column}.`, true);
      }
      // Un booleano se escribe distinto en cada motor: que lo diga la base.
      const expression = item.expression ?? (typeof item.value === "boolean" ? (item.value ? "TRUE" : "FALSE") : null);
      const computed = expression === null ? null : expressions.push(expression) - 1;
      return { index, column, computed, fixed: fixedValue(item.value, column) };
    });

    const { found, total, truncated } = await evaluate(key, where, expressions, MAX_PROPOSED, signal);
    if (truncated) throw tooMany();
    if (total === 0) throw new AgentActionError("no_rows", "No row meets that. Tell the user.", true);
    if (found.size < total) {
      throw new AgentActionError(
        "rows_not_loaded",
        "Not all of those rows are in the grid. Show just them with show_data (same table, that condition) and propose again.",
        true,
        { matches: total, inGrid: found.size },
      );
    }
    const changes = (current: PendingEdits) => {
      let next = current;
      for (const [row, values] of found) {
        if (request.delete) {
          next = deleteRows(next, rows.length, [{ minRow: row, maxRow: row, minCol: 0, maxCol: columns.length - 1 }]);
          continue;
        }
        for (const target of targets) {
          const value = target.computed === null ? target.fixed : storedValue(values[target.computed], target.column);
          next = setCellValue(next, rows, row, target.index, value);
        }
      }
      return next;
    };
    return { changes, matched: found.size };
  }

  return {
    tabs: { subscribe: tabs.subscribe } as Readable<Record<string, LiveTab>>,
    unmark,

    // Un paso mas. Lo leyo Rust: si fallo no se llega aqui y la grilla sigue
    // como estaba.
    async show(
      request: { sql: string; label: string; tabId: string | null; newTab: boolean; after: number | null; focus?: string | null; connection?: string | null; response: ExecuteQueryResponse },
      agent: AgentKind,
    ) {
      const { sql, response } = request;
      if (response.type !== "completed" || response.result.type !== "resultSet") {
        throw new AgentActionError("not_a_read", "That returned no rows to show.", true);
      }
      const seen = new Set<string>();
      const repeated = response.result.columns.filter(({ name }) => {
        const known = seen.has(name.toLowerCase());
        seen.add(name.toLowerCase());
        return known;
      });
      if (repeated.length > 0) {
        throw new AgentActionError("repeated_columns", "Nothing changed. Give each of these columns an alias of its own.", true, {
          columns: [...new Set(repeated.map(({ name }) => name))].slice(0, 20),
        });
      }
      const label = request.label.trim() || sql.slice(0, 40);
      let id = request.newTab ? null : (request.tabId ?? port.activeTab(request.connection));
      let steps: DataStep[] = [];
      let dropped: string[] = [];
      if (id !== null) {
        const tab = gridTab(id);
        assertNothingPending(id);
        if (execution(id).isExecuting) throw new AgentActionError("not_ready", "That grid is loading. Try again.", true);
        const current = live(id);
        // Lo que escribio parte de otras filas: que lo sepa antes de cambiarlas.
        if (moved.delete(id) && request.after === null) {
          const { label: name, sql: from } = current.steps[current.at];
          throw new AgentActionError("grid_moved", "Nothing changed. The user went back to another step: start from the rows and columns they see now, and send it again.", true, { step: name, sql: from });
        }
        // La tabla abierta es el primer paso de su propia pestaña.
        // Y la consulta del usuario, el de su resultado.
        const first = tab.table !== null || current.steps.length === 0;
        const from = first ? 0 : (request.after ?? current.at);
        dropped = current.steps.slice(from + 1).map(({ label: name }) => name);
        steps = first ? [{ label: tab.table?.name ?? port.nameOf(id), sql: port.tableSql(id), connection: execution(id).connection }] : current.steps.slice(0, from + 1);
      }
      if (steps.length > 0 && flat(steps.at(-1)!.sql) === flat(sql)) steps = steps.slice(0, -1);
      if (id === null) id = port.openTab(steps[0]?.label ?? label, request.connection);
      else port.focusTab(id);
      steps = [...steps, { label, sql, connection: port.connection(id) }];
      if (steps.length > MAX_STEPS) steps = [steps[0], ...steps.slice(1 - MAX_STEPS)];
      const key = id;
      const own = hasOwnGrid(gridOf(key));
      const source = own ? "" : port.tableSql(key);
      const old = page(key);
      const next = old && transition(old, response.result);
      const motion = next ? motionOf(next, SCREEN_ROWS) : "none";
      // Mover columnas se entiende solo; si cambian las filas, se dice que fue
      // a buscarlas.
      if (live(key).reading !== null && motion !== "columns" && motion !== "none") {
        patch(key, { loading: true });
        await new Promise((resolve) => setTimeout(resolve, LOADING_MIN_MS));
      }
      await leaving(key, response.result);
      // Mientras salia lo anterior, el usuario pudo editarlo o cerrarlo.
      gridTab(key);
      assertNothingPending(key);
      turnIntoData(key);
      patch(key, { steps, at: steps.length - 1 });
      doneReading(key);
      if (request.focus) focusing.set(key, request.focus);
      if (!own) sources.set(key, base(sql));
      await port.flow().external(consoleOfKey(key), { source: AGENT_NAMES[agent], sql, result: response.result, page: response.page ?? null, tab: () => key });
      focusing.delete(key);
      if (!own) port.rewritten(key, source, sql);
      const change = live(key).change;
      return { tabId: key, step: steps.length - 1, ...(dropped.length > 0 ? { replacedSteps: dropped } : {}), ...(change && change.names.length > 0 ? { newColumns: change.names } : {}) };
    },

    // Al fijar un resultado cambia su clave: lo que se sabe de el va con ella.
    renamed(from: string, to: string) {
      const tab = get(tabs)[from];
      if (!tab) return;
      for (const map of [drafts, authored, sources] as Map<string, unknown>[]) {
        if (map.has(from)) map.set(to, map.get(from));
        map.delete(from);
      }
      for (const wait of waiting.get(from) ?? []) waiting.set(to, (waiting.get(to) ?? new Set()).add(wait));
      waiting.delete(from);
      if (moved.delete(from)) moved.add(to);
      tabs.update(({ [from]: _moved, ...rest }) => ({ ...rest, [to]: tab }));
    },

    // El agente salio a consultar para esa grilla (sin id, la que se ve). Lo
    // que devuelve lo da por terminado, haya traido filas o no.
    reading({ tabId, label }: { tabId: string | null; label: string }): () => void {
      const key = tabId ?? port.activeTab();
      if (!key || !page(key)) return () => {};
      patch(key, { reading: label.trim() });
      return () => doneReading(key);
    },

    // Volver a un paso (o avanzar): los de despues siguen ahi hasta que otro
    // los reemplace.
    async goTo(key: string, index: number) {
      const { steps, at } = live(key);
      const step = steps[index];
      if (!step) return;
      const own = hasOwnGrid(gridOf(key));
      const source = sources.get(key);
      if (!own) sources.set(key, base(step.sql));
      revisiting.add(key);
      try {
        const error = await port.flow().table(key, step.sql, true, step.connection);
        if (error === null) {
          patch(key, { at: index });
          moved.add(key);
          if (!own) port.rewritten(key, steps[at].sql, step.sql);
        } else if (source !== undefined) sources.set(key, source);
        return error;
      } finally {
        revisiting.delete(key);
      }
    },

    // Otras filas en la grilla (un paso, otra pagina, una recarga): lo
    // resaltado se vuelve a evaluar sobre ellas.
    leaving,
    resultReady(key: string) {
      if (get(tabs)[key] && !hasOwnGrid(gridOf(key))) {
        const now = base(execution(key).resultSql ?? "");
        const known = sources.get(key);
        sources.set(key, now);
        if (known !== undefined && known !== now) {
          forget(key);
          sources.set(key, now);
          tabs.update(({ [key]: _gone, ...rest }) => rest);
        }
      }
      if (get(tabs)[key] || before.has(key)) arrived(key);
      const now = saved.delete(key) ? execution(key).result : null;
      if (now?.type === "resultSet" && now.rows.length > 0 && !now.truncated) {
        const row = now.rows.length - 1;
        void port.reveal(key, { minRow: row, maxRow: row, minCol: 0, maxCol: now.columns.length - 1 });
      }
      const previous = live(key).mark;
      marking.get(key)?.abort();
      if (!previous) return;
      patch(key, { mark: { ...previous, rows: new Set() } });
      const { result, resultSql } = execution(key);
      if (result?.type !== "resultSet" || !resultSql) return patch(key, { mark: null });
      const moved = base(resultSql) !== previous.sql;
      mark(key, previous.where, previous.label).then(
        // Un paso que ya dejo solo esas filas no necesita resaltarlas.
        ({ mark: next, all }) => patch(key, { mark: moved && all ? null : next }),
        (error) => {
          if (!(error instanceof AgentActionError && ["cancelled", "conflict"].includes(error.code))) patch(key, { mark: null });
        },
      );
    },

    async mark(key: string, where: string, label: string, signal: AbortSignal) {
      gridTab(key);
      const { mark: next } = await mark(key, where, label, signal);
      sources.set(key, next.sql);
      patch(key, { mark: next });
      port.focusTab(key);
      if (next.rows.size > 0) void port.reveal(key, { ...wholeRows(key, next.rows), maxRow: Math.min(...next.rows) });
      return { matches: next.total, inSight: next.rows.size };
    },

    // Un cambio mas en el borrador de la grilla, encima de lo que ya tenga.
    async propose(key: string, agent: AgentKind, request: EditRequest, signal: AbortSignal) {
      gridTab(key);
      const { set = [], insert = [], rows: which } = request;
      if ([set.length > 0, insert.length > 0, request.delete === true].filter(Boolean).length !== 1) {
        throw new AgentActionError("invalid_arguments", "Send one of insert, set or delete.", true);
      }
      const { rows } = shown(key);
      const info = await editable(key, signal);
      const mine = untouched(key) || pending(key) === 0;
      const now = edits(key).edits;
      let next: PendingEdits;
      let unchanged = 0;
      if (insert.length > 0) next = withNewRows(now, rows, info, insert);
      else if (which === "new") next = onNewRows(now, rows, info, request);
      else {
        const { changes, matched } = await savedRows(key, info, request, signal);
        // Entre medias el usuario pudo editar: va sobre lo que haya ahora.
        next = changes(edits(key).edits);
        unchanged = matched - touchedRows(edits(key).edits, next, rows.length).size;
      }
      const previous = edits(key).edits;
      const touched = [...touchedRows(previous, next, rows.length)];
      if (touched.length === 0) throw new AgentActionError("no_change", "Those rows already have those values. Tell the user.", true);
      const invalid = invalidCells(next, info, rows);
      if (invalid.length > 0) {
        throw new AgentActionError("invalid_value", "Nothing was drafted: a value does not fit its column.", true, {
          columns: [...new Set(invalid.map(({ col }) => info.columns[col]?.name))],
        });
      }
      const range = { ...wholeRows(key, touched) };
      port.focusTab(key);
      // Primero se llega a la celda; asi el cambio se ve ocurrir.
      const first = Math.min(...touched);
      const cols = [...(next.updates.get(first)?.keys() ?? [])];
      const [minCol, maxCol] = cols.length > 0 ? [Math.min(...cols), Math.min(...cols)] : [range.minCol, range.maxCol];
      if (first < rows.length) await port.reveal(key, { minRow: first, maxRow: first, minCol, maxCol });
      if (edits(key).edits !== previous) throw new AgentActionError("conflict", "The user edited the grid meanwhile. Try again.", true);
      commitResultEdits(key, next, range);
      authored.set(key, addedBy(previous, next, live(key).proposal ? authored.get(key) : undefined));
      if (mine) drafts.set(key, next);
      else drafts.delete(key);
      sources.set(key, base(execution(key).resultSql ?? ""));
      patch(key, { proposal: agent, decided: null });
      remember(key, agent);
      port.play(key, played(previous, next, rows.length));
      return { changed: touched.length, unchanged, pending: pendingCount(next), missing: [...new Set(missingIn(next, info, rows.length).map(({ name }) => name))] };
    },

    // Lo que decide el usuario sobre el borrador. Si vuelve a escribirle al
    // agente, se le atiende: el borrador sigue en la grilla.
    decision(key: string, since: number, signal: AbortSignal): Promise<Decision> {
      if (typedAt > since) return Promise.resolve({ status: "open" });
      return new Promise((resolve) => {
        const done = (decision: Decision) => {
          clearTimeout(timer);
          signal.removeEventListener("abort", stop);
          waiting.get(key)?.delete(done);
          resolve(decision);
        };
        const stop = () => done({ status: "open" });
        const timer = setTimeout(stop, DECISION_WAIT_MS);
        signal.addEventListener("abort", stop, { once: true });
        waiting.set(key, (waiting.get(key) ?? new Set()).add(done));
      });
    },

    typing() {
      typedAt = performance.now();
      for (const key of [...waiting.keys()]) settle(key, { status: "open" });
    },

    applied(key: string, rows: number) {
      if (!live(key).proposal) return;
      const now = edits(key).edits;
      if (now.inserted.length > 0) saved.add(key);
      const retouched = untouched(key) ? 0 : pendingCount(without(now, authored.get(key)));
      settle(key, { status: "applied", rows, retouched });
    },

    // La base rechazo el borrador, que sigue en la grilla.
    failed(key: string, error: string) {
      if (live(key).proposal) settle(key, { status: "failed", error });
    },

    // Lo pide el agente y quita solo lo suyo; el usuario descarta todo.
    withdraw(key: string) {
      gridTab(key);
      if (!live(key).proposal) throw new AgentActionError("nothing_to_discard", "You have no draft in that grid.");
      const theirs = without(edits(key).edits, authored.get(key));
      if (untouched(key) || pendingCount(theirs) === 0) return clearResultPendingEdits(key);
      // Lo que el usuario puso o corrigio se queda, y ya es solo suyo.
      commitResultEdits(key, theirs, null);
      known.delete(theirs);
      patch(key, { proposal: null, decided: "discarded" });
    },

    // El agente leyo en que paso esta: ya no hace falta avisarle.
    seen: (key: string) => void moved.delete(key),
    proposed: (key: string) => live(key).proposal,
    // El borrador del agente, retocado por el usuario.
    shared: (key: string) => live(key).proposal !== null && !untouched(key),
    // De quien es una celda cambiada; null si en ese borrador no hubo agente.
    authorOf(key: string, row: number, col: number): AgentKind | "user" | null {
      const { proposal } = live(key);
      if (!proposal) return null;
      if (untouched(key)) return proposal;
      const put = authored.get(key)?.updates.get(row)?.get(col);
      return put && sameCell(put, edits(key).edits.updates.get(row)?.get(col)) ? proposal : "user";
    },
    of: live,
    destroy() {
      for (const stop of stops) stop();
      for (const control of marking.values()) control.abort();
    },
  };
}

const sameCell = (a: CellValue | undefined, b: CellValue | undefined) =>
  a?.kind === b?.kind && (a?.kind !== "text" || a.value === (b as { value: string }).value);

// Lo que `next` agrega sobre `base`, junto a lo que ya habia puesto.
function addedBy(base: PendingEdits, next: PendingEdits, earlier: PendingEdits = { updates: new Map(), deleted: new Set(), inserted: [] }): PendingEdits {
  const updates = new Map([...earlier.updates].map(([row, cells]) => [row, new Map(cells)]));
  for (const [row, cells] of next.updates) {
    for (const [col, value] of cells) {
      if (sameCell(base.updates.get(row)?.get(col), value)) continue;
      updates.set(row, (updates.get(row) ?? new Map()).set(col, value));
    }
  }
  return {
    updates,
    deleted: new Set([...earlier.deleted, ...[...next.deleted].filter((row) => !base.deleted.has(row))]),
    inserted: [...earlier.inserted, ...next.inserted.filter((row) => !base.inserted.includes(row))],
  };
}

function without(edits: PendingEdits, added: PendingEdits | undefined): PendingEdits {
  if (!added) return edits;
  const updates = new Map(
    [...edits.updates].flatMap(([row, cells]) => {
      const kept = new Map([...cells].filter(([col, value]) => !added.updates.get(row)?.has(col) || !sameCell(added.updates.get(row)!.get(col), value)));
      return kept.size > 0 ? [[row, kept] as const] : [];
    }),
  );
  return {
    updates,
    deleted: new Set([...edits.deleted].filter((row) => !added.deleted.has(row))),
    // Una fila nueva que el usuario retoco ya no es la misma: se queda.
    inserted: edits.inserted.filter((row) => !added.inserted.includes(row)),
  };
}

function columnFor(info: ResultEditInfo, name: string) {
  const index = info.columns.findIndex((column) => column?.name.toLowerCase() === name.toLowerCase());
  const column = info.columns[index];
  if (!column || column.generated) {
    throw new AgentActionError("not_editable", `The column ${name} is not in that grid or cannot be edited.`, true, {
      columns: info.columns.flatMap((candidate) => (candidate && !candidate.generated ? [candidate.name] : [])),
    });
  }
  return { index, column };
}

function fixedValue(value: unknown, column: EditableColumn): CellValue {
  if (value === null || value === undefined) return { kind: "null" };
  // Donde un booleano es un numero, se escribe como numero.
  if (typeof value === "boolean" && /^(tinyint|bit)/i.test(column.dataType)) return { kind: "text", value: value ? "1" : "0" };
  return { kind: "text", value: typeof value === "object" ? JSON.stringify(value) : String(value) };
}

function withNewRows(edits: PendingEdits, rows: readonly QueryRow[], info: ResultEditInfo, insert: Record<string, unknown>[]): PendingEdits {
  if (insert.length > MAX_NEW_ROWS) throw new AgentActionError("too_many", `Add at most ${MAX_NEW_ROWS} rows per call.`, true);
  let next = edits;
  for (const values of insert) {
    next = addRow(next, info);
    const row = rows.length + next.inserted.length - 1;
    for (const [name, value] of Object.entries(values)) {
      const { index, column } = columnFor(info, name);
      next = setCellValue(next, rows, row, index, fixedValue(value, column));
    }
  }
  return next;
}

// Las filas agregadas en este borrador: todas, o una.
function onNewRows(edits: PendingEdits, rows: readonly QueryRow[], info: ResultEditInfo, request: EditRequest): PendingEdits {
  const chosen = edits.inserted.map((_, index) => index).filter((index) => request.newRow === undefined || index === request.newRow - 1);
  if (chosen.length === 0) throw new AgentActionError("no_rows", "There is no such new row in the draft. Add it with insert.", true);
  let next = edits;
  for (const index of chosen.reverse()) {
    const row = rows.length + index;
    if (request.delete) next = deleteRows(next, rows.length, [{ minRow: row, maxRow: row, minCol: 0, maxCol: 0 }]);
    for (const item of request.set ?? []) {
      if (item.expression !== undefined) throw new AgentActionError("invalid_arguments", "A new row takes value, not expression.", true);
      const { index, column } = columnFor(info, item.column);
      next = setCellValue(next, rows, row, index, fixedValue(item.value, column));
    }
  }
  return next;
}

const differs = (value: CellValue | undefined, other: CellValue | undefined) => JSON.stringify(value) !== JSON.stringify(other);

// Que se ve cambiar de un borrador al siguiente.
function played(before: PendingEdits, after: PendingEdits, rowCount: number): Played {
  const cells: Played["cells"] = [];
  for (const row of new Set([...before.updates.keys(), ...after.updates.keys()])) {
    const was = before.updates.get(row);
    const now = after.updates.get(row);
    for (const col of new Set([...(was?.keys() ?? []), ...(now?.keys() ?? [])])) if (differs(was?.get(col), now?.get(col))) cells.push({ row, col });
  }
  const inserted: number[] = [];
  if (after.inserted.length >= before.inserted.length) {
    after.inserted.forEach((values, index) => {
      const was = before.inserted[index];
      if (!was) inserted.push(rowCount + index);
      values.forEach((value, col) => {
        if (was ? differs(was[col], value) : value.kind === "text") cells.push({ row: rowCount + index, col });
      });
    });
  }
  return { cells, inserted, deleted: [...after.deleted].filter((row) => !before.deleted.has(row)) };
}

function touchedRows(before: PendingEdits, after: PendingEdits, rowCount: number): Set<number> {
  const { cells, inserted, deleted } = played(before, after, rowCount);
  const rows = new Set([...cells.map(({ row }) => row), ...inserted, ...deleted]);
  // Quitar una fila nueva: su lugar.
  if (after.inserted.length < before.inserted.length) rows.add(rowCount + after.inserted.length);
  return rows;
}

// Obligatorias de las filas nuevas que nadie lleno: hay que preguntarlas.
export function missingIn(edits: PendingEdits, info: ResultEditInfo, rowCount: number): { row: number; col: number; name: string }[] {
  return edits.inserted.flatMap((values, index) =>
    info.columns.flatMap((column, col) => (column && !column.nullable && !column.generated && values[col].kind === "null" ? [{ row: rowCount + index, col, name: column.name }] : [])),
  );
}

function tooMany() {
  return new AgentActionError(
    "too_many",
    `Over ${MAX_PROPOSED} rows: too many to review in the grid. Tell the user, and offer to narrow them or to run it with run_query and skipPreview, which asks them with the exact count.`,
    true,
  );
}
