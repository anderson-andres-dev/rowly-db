// Trabajar sobre las filas con el agente: los pasos de una pestaña de datos,
// las filas resaltadas y los cambios que propone. Las filas siguen siendo de
// stores/queryConsoles y el borrador de stores/resultEdits; aqui vive lo que
// los une. Nada de esto escribe en la base: aplicar es del usuario
// (workspace/resultChanges.ts).
import { get, writable, type Readable } from "svelte/store";
import { AGENT_NAMES, AgentActionError, type AgentKind } from "$lib/agent/bridge";
import type { SqlProfile } from "$lib/engines";
import { invalidCells } from "$lib/results/cellTypes";
import { EMPTY_EDITS, pendingCount, sameValue, originalValue, type CellValue, type PendingEdits, type RowRange } from "$lib/results/resultEditing";
import type { DatasetFailure } from "$lib/report/surfaces";
import { executionForConsole, hasOwnGrid, queryConsoles } from "$lib/stores/queryConsoles";
import { clearResultPendingEdits, commitResultEdits, editStateFor, resultEdits } from "$lib/stores/resultEdits";
import type { ExecuteQueryResponse, QueryColumn, QueryRow } from "$lib/types";
import type { ExecutionFlow } from "$lib/workspace/executionSession";
import { identity, keysWhere, locate, matchingSql, storedValue } from "./liveSql";

export interface DataStep {
  label: string;
  sql: string;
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
}

export interface SetColumn {
  column: string;
  value?: string | number | boolean | null;
  expression?: string;
}

export type Rows = { rows: QueryRow[]; truncated: boolean };

export interface LivePort {
  flow(): Pick<ExecutionFlow, "external" | "table">;
  engine(): SqlProfile | null;
  // Una lectura aislada (services/report_query.rs).
  read(sql: string, limit: number, signal: AbortSignal): Promise<Rows | DatasetFailure>;
  openTab(title: string): string;
  focusTab(id: string): void;
  tableSql(id: string): string;
  selectedRows(key: string): number[];
  reveal(key: string, range: RowRange): void;
}

const EMPTY: LiveTab = { steps: [], at: 0, mark: null, proposal: null };
const MAX_STEPS = 20;
// La pagina mas grande que muestra una grilla.
const MAX_MARKED = 10_000;
export const MAX_PROPOSED = 500;
const EDIT_INFO_WAIT_MS = 3000;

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
  const untouched = (key: string) => live(key).proposal !== null && drafts.get(key) === edits(key).edits;

  const stops = [
    // Aplicado, descartado o deshecho por el usuario: ya no hay propuesta.
    resultEdits.subscribe((state) => {
      for (const [key, tab] of Object.entries(get(tabs))) {
        if (tab.proposal && pendingCount(editStateFor(state, key).edits) === 0) patch(key, { proposal: null });
      }
    }),
    queryConsoles.subscribe(({ consoles }) => {
      const open = new Set(consoles.map((item) => item.id));
      const closed = Object.keys(get(tabs)).filter((key) => !open.has(key));
      if (closed.length === 0) return;
      for (const key of closed) {
        marking.get(key)?.abort();
        drafts.delete(key);
      }
      tabs.update((all) => Object.fromEntries(Object.entries(all).filter(([key]) => open.has(key))));
    }),
  ];

  function gridTab(id: string) {
    const tab = get(queryConsoles).consoles.find((item) => item.id === id);
    if (!tab) throw new AgentActionError("not_found", "No tab with that id is open. Read the context again.", true);
    if (!hasOwnGrid(tab)) {
      throw new AgentActionError("not_a_grid", "That tab is not a data or table tab. Show the rows with show_data first.", true);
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
    const engine = port.engine();
    if (!engine) throw new AgentActionError("no_connection", "This window has no database connection.", true);
    const before = shown(key);
    const picked = identity(before.columns, edits(key).info);
    const read = await port.read(matchingSql(before.sql, before.columns, picked, where, expressions, engine), limit, signal);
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

  return {
    tabs: { subscribe: tabs.subscribe } as Readable<Record<string, LiveTab>>,
    unmark,

    // Un paso mas. Lo leyo Rust: si fallo no se llega aqui y la grilla sigue
    // como estaba.
    async show(
      request: { sql: string; label: string; tabId: string | null; after: number | null; response: ExecuteQueryResponse },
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
      let id = request.tabId;
      let steps: DataStep[] = [];
      if (id !== null) {
        const tab = gridTab(id);
        if (tab.table) {
          // La tabla sigue en su pestaña y es el primer paso de esta.
          steps = [{ label: tab.table.name, sql: port.tableSql(id) }];
          id = null;
        } else {
          assertNothingPending(id);
          if (execution(id).isExecuting) throw new AgentActionError("not_ready", "That grid is loading. Try again.", true);
          const current = live(id);
          steps = current.steps.slice(0, (request.after ?? current.at) + 1);
        }
      }
      if (steps.length > 0 && flat(steps.at(-1)!.sql) === flat(sql)) steps = steps.slice(0, -1);
      steps = [...steps, { label, sql }];
      if (steps.length > MAX_STEPS) steps = [steps[0], ...steps.slice(1 - MAX_STEPS)];
      if (id === null) id = port.openTab(steps[0].label);
      else port.focusTab(id);
      const key = id;
      patch(key, { steps, at: steps.length - 1 });
      await port.flow().external(key, { source: AGENT_NAMES[agent], sql, result: response.result, page: response.page ?? null, tab: () => key });
      return { tabId: key, step: steps.length - 1 };
    },

    // Volver a un paso (o avanzar): los de despues siguen ahi hasta que otro
    // los reemplace.
    async goTo(key: string, index: number) {
      const step = live(key).steps[index];
      if (!step) return;
      const error = await port.flow().table(key, step.sql, true);
      if (error === null) patch(key, { at: index });
      return error;
    },

    // Otras filas en la grilla (un paso, otra pagina, una recarga): lo
    // resaltado se vuelve a evaluar sobre ellas.
    resultReady(key: string) {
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
      patch(key, { mark: next });
      port.focusTab(key);
      if (next.rows.size > 0) port.reveal(key, { ...wholeRows(key, next.rows), maxRow: Math.min(...next.rows) });
      return { matches: next.total, inSight: next.rows.size };
    },

    async propose(
      key: string,
      agent: AgentKind,
      request: { where?: string; rows?: "marked" | "selected"; set: SetColumn[]; delete: boolean },
      signal: AbortSignal,
    ) {
      gridTab(key);
      if (!untouched(key)) assertNothingPending(key);
      if (request.delete === request.set.length > 0) {
        throw new AgentActionError("invalid_arguments", "Send either set or delete.", true);
      }
      const { columns, rows } = shown(key);
      const info = await editable(key, signal);
      const engine = port.engine();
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
      const targets = request.set.map((item) => {
        const index = columns.findIndex((column) => column.name.toLowerCase() === item.column.toLowerCase());
        const column = info.columns[index];
        if (!column || column.generated) {
          throw new AgentActionError("not_editable", `The column ${item.column} is not in that grid or cannot be edited.`, true, {
            columns: info.columns.flatMap((candidate) => (candidate && !candidate.generated ? [candidate.name] : [])),
          });
        }
        if ((item.expression === undefined) === (item.value === undefined)) {
          throw new AgentActionError("invalid_arguments", `Send value or expression for ${item.column}.`, true);
        }
        // Un booleano se escribe distinto en cada motor: que lo diga la base.
        const expression = item.expression ?? (typeof item.value === "boolean" ? (item.value ? "TRUE" : "FALSE") : null);
        const computed = expression === null ? null : expressions.push(expression) - 1;
        const fixed: CellValue = item.value === null || item.value === undefined ? { kind: "null" } : { kind: "text", value: String(item.value) };
        return { index, column, computed, fixed };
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

      const updates = new Map<number, Map<number, CellValue>>();
      if (!request.delete) {
        for (const [row, values] of found) {
          const changed = new Map<number, CellValue>();
          for (const target of targets) {
            const value = target.computed === null ? target.fixed : storedValue(values[target.computed], target.column);
            if (!sameValue(value, originalValue(rows[row][target.index]))) changed.set(target.index, value);
          }
          if (changed.size > 0) updates.set(row, changed);
        }
      }
      const next: PendingEdits = request.delete ? { ...EMPTY_EDITS, deleted: new Set(found.keys()) } : { ...EMPTY_EDITS, updates };
      const count = pendingCount(next);
      if (count === 0) throw new AgentActionError("no_change", "Those rows already have those values. Tell the user.", true);
      const invalid = invalidCells(next, info, rows);
      if (invalid.length > 0) {
        throw new AgentActionError("invalid_value", "Nothing was drafted: a value does not fit its column.", true, {
          columns: [...new Set(invalid.map(({ col }) => columns[col].name))],
        });
      }
      // Entre medias el usuario pudo editar.
      if (!untouched(key)) assertNothingPending(key);
      else clearResultPendingEdits(key);
      const touched = request.delete ? found.keys() : updates.keys();
      const range = wholeRows(key, touched);
      commitResultEdits(key, next, range);
      drafts.set(key, next);
      patch(key, { proposal: agent });
      port.focusTab(key);
      port.reveal(key, { ...range, maxRow: range.minRow });
      return { rows: count, unchanged: found.size - count };
    },

    // La pide el agente; el usuario descarta lo que haya, suyo o no.
    withdraw(key: string) {
      gridTab(key);
      if (!live(key).proposal) throw new AgentActionError("nothing_to_discard", "You have no draft in that grid.");
      if (!untouched(key)) throw new AgentActionError("pending_changes", "The user edited your draft: only they can discard it.");
      clearResultPendingEdits(key);
    },

    proposed: (key: string) => live(key).proposal,
    of: live,
    destroy() {
      for (const stop of stops) stop();
      for (const control of marking.values()) control.abort();
    },
  };
}

function tooMany() {
  return new AgentActionError(
    "too_many",
    `Over ${MAX_PROPOSED} rows: too many to review in the grid. Tell the user, and offer to narrow them or to run it with run_query and skipPreview, which asks them with the exact count.`,
    true,
  );
}
