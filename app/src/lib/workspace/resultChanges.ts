// Cambios hechos en el grid de un resultado: preparar la edicion de cada
// resultado nuevo, preguntar antes de descartar lo pendiente, la vista previa
// del SQL y aplicarlo. El borrador es de stores/resultEdits y el resultado de
// stores/queryConsoles: aqui solo vive lo efimero de la vista previa.
//
// En produccion, si borra filas o si lo propuso el agente, nada se aplica sin revisarlo antes: aplicar desde la vista
// previa confirma, y el backend lo vuelve a exigir (apply_result_changes).

import { get, writable, type Readable } from "svelte/store";
import { invalidCells } from "$lib/results/cellTypes";
import {
  applyChanges,
  buildChanges,
  inverseOf,
  rowsGone,
  fetchEditInfo,
  pendingCount,
  previewChanges,
  withoutRow,
  type ChangeError,
  type ChangeKind,
  type EditTarget,
  type ResultChanges,
  type ResultEditInfo,
} from "$lib/results/resultEditing";
import { formatSqlText } from "$lib/editor/formatter";
import { standardSql } from "$lib/engines";
import { engineOf, openConnection, profileOfConnection, spaceConnections } from "$lib/stores/connection";
import { editorSettings } from "$lib/stores/editorSettings";
import { appendLog } from "$lib/stores/executionLog";
import { consoleOfKey } from "$lib/stores/pinnedResults";
import { executionForConsole, queryConsoles } from "$lib/stores/queryConsoles";
import {
  clearResultPendingEdits,
  commitResultEdits,
  editStateFor,
  forgetResultEdits,
  resetResultEdits,
  resultEdits,
  setResultEditInfo,
} from "$lib/stores/resultEdits";
import type { MessageKey, MessageParams } from "$lib/i18n";
import type { QueryExecutionResult } from "$lib/types";
import { formatMs } from "./executionSession";

export interface ChangesBackend {
  info(connection: number | null, sql: string, columnNames: string[]): Promise<ResultEditInfo>;
  preview(connection: number | null, target: EditTarget, changes: ResultChanges): Promise<string[]>;
  apply(connection: number | null, target: EditTarget, changes: ResultChanges, confirmed: boolean): Promise<number>;
}

// El de la app: los comandos de result_editing.
export const tauriChangesBackend: ChangesBackend = {
  info: fetchEditInfo,
  preview: previewChanges,
  apply: applyChanges,
};

export interface ChangesView {
  text(key: MessageKey, params?: MessageParams): string;
  number(value: number): string;
  // Prefijo de las entradas "query" de la Salida.
  schema(connection: number | null): string;
  // La conexion del resultado, no la de la consola.
  production(connection: number | null): boolean;
  // El borrador lo propuso el agente: nunca se aplica sin ver antes el SQL.
  proposed?(key: string): boolean;
  // Aplicados: `affected` filas. Antes de vaciar el borrador.
  applied?(key: string, affected: number): void;
  // La celda que hay que corregir.
  showCell?(key: string, row: number, col: number): void;
  // La base lo rechazo: el borrador sigue.
  failed?(key: string, error: ChangeError): void;
  // La sesion abierta que hoy sirve a la de un resultado: tras reconectar al
  // mismo servidor, base y usuario es otra.
  session?(connection: number | null): number | null;
  // Quedo guardado; `restore` lo devuelve, si se puede. Se repite tras
  // recargar si `gone` filas guardadas ya no estan a la vista (`paged`: la
  // consulta tiene mas filas que las cargadas).
  saved?(affected: number, restore: (() => void) | null, restored: boolean, left?: { gone: number; paged: boolean }): void;
  notifyError(error: unknown): void;
  // Recarga el resultado tras aplicar: trae ids generados, defaults y lo que
  // haya cambiado un trigger.
  reload(key: string): Promise<void> | void;
}

// Un cambio y la conexion del resultado sobre el que se hizo.
type Draft = Pick<ChangesPreview, "connection" | "target" | "changes">;

export interface ChangesPreview {
  consoleId: string;
  connection: number | null;
  target: EditTarget;
  changes: ResultChanges;
  statements: string[];
  // Devuelve lo ultimo guardado, en vez de aplicar el borrador.
  restore: boolean;
  // Pide al modal que se cierre (animado); lo quita su onclose.
  dismiss: boolean;
}

export interface DiscardPrompt {
  resolve(discard: boolean): void;
}

export interface ResultChangesController {
  preview: Readable<ChangesPreview | null>;
  applying: Readable<boolean>;
  error: Readable<ChangeError | null>;
  discardPrompt: Readable<DiscardPrompt | null>;
  // Cada resultado nuevo arranca sin cambios pendientes; si es otra
  // consulta, se pregunta al backend si (y como) se puede editar.
  prepare(key: string, sql: string, result: QueryExecutionResult): void;
  pendingCount(key: string): number;
  // El catalogo cambio: se vuelve a preguntar que se puede editar en los
  // resultados sin cambios pendientes.
  recheck(): void;
  // Acepta varias claves y pregunta UNA vez por todas; false = no descartar.
  confirmDiscard(keys: string | string[]): Promise<boolean>;
  // El SQL de lo pendiente, para leerlo.
  statements(key: string): Promise<string[]>;
  openPreview(key: string, error?: ChangeError | null): Promise<void>;
  submit(key: string, confirmed?: boolean): Promise<void>;
  closePreview(): void;
  // Quita del borrador un cambio de la vista previa.
  revert(kind: ChangeKind, index: number): Promise<void>;
  // Lo ultimo guardado que se puede devolver, por clave.
  restorable: Readable<ReadonlySet<string>>;
  openRestore(key: string): Promise<boolean>;
}

export function asChangeError(error: unknown): ChangeError {
  if (error && typeof error === "object" && "message" in error) {
    const value = error as Partial<ChangeError>;
    return { statementIndex: value.statementIndex ?? null, message: String(value.message), code: value.code ?? null };
  }
  return { statementIndex: null, message: String(error), code: null };
}

export function createResultChanges(
  view: ChangesView,
  backend: ChangesBackend = tauriChangesBackend,
): ResultChangesController {
  const preview = writable<ChangesPreview | null>(null);
  const applying = writable(false);
  let reverting = false;
  // Guardado, y su recarga aun no llega.
  const saving = new Set<string>();
  const error = writable<ChangeError | null>(null);
  const discardPrompt = writable<DiscardPrompt | null>(null);
  // Lo contrario de lo ultimo guardado en cada pestaña. No sobrevive a la app.
  const inverses = new Map<string, Draft>();
  const restorable = writable<ReadonlySet<string>>(new Set());
  function remember(key: string, inverse: Draft | null) {
    if (inverse) inverses.set(key, inverse);
    else inverses.delete(key);
    restorable.set(new Set(inverses.keys()));
  }

  // La vista previa se lee como lo que escribe el editor: su formateador y
  // sus ajustes, con el dialecto de la conexion.
  const readable = async ({ connection, target, changes }: Draft) => {
    const statements = await backend.preview(connection, target, changes);
    const profile = profileOfConnection(get(spaceConnections), connection);
    const engine = engineOf((profile ? openConnection(profile)?.explorer : null) ?? null) ?? standardSql;
    const { formatterLineWidth, formatterAlignColumns, indentStyle, indentSize, autoUppercaseKeywords } = get(editorSettings);
    return Promise.all(
      statements.map(async (statement) => (await formatSqlText(statement, engine, formatterLineWidth, formatterAlignColumns, indentStyle, indentSize, autoUppercaseKeywords)).text),
    );
  };

  // Quien pulsa Deshacer ya lo pidio: va directo. En produccion se confirma,
  // como cualquier cambio.
  async function openRestore(key: string): Promise<boolean> {
    const kept = inverses.get(key);
    if (!kept || count(key) > 0 || get(preview)) return false;
    const inverse = { ...kept, connection: session(kept.connection) };
    try {
      if (!view.production(inverse.connection)) {
        await write(key, inverse, true, false);
        return true;
      }
      const statements = await readable(inverse);
      error.set(null);
      preview.set({ consoleId: key, ...inverse, statements, restore: true, dismiss: false });
      return true;
    } catch (cause) {
      view.notifyError(cause);
      return false;
    }
  }

  const session = (connection: number | null) => view.session?.(connection) ?? connection;
  const editState = (key: string) => editStateFor(get(resultEdits), key);
  const shownResult = (key: string) => executionForConsole(get(queryConsoles), key).result;
  const count = (key: string) => pendingCount(editState(key).edits);

  // Antes de aplicar (o de ver el SQL): si algun valor no encaja en su
  // columna (results/cellTypes.ts), no se manda nada; las celdas ya estan en rojo.
  function blockedByInvalidValues(key: string): boolean {
    const state = editState(key);
    const result = shownResult(key);
    if (!state.info || result?.type !== "resultSet") return false;
    const invalid = invalidCells(state.edits, state.info, result.rows);
    if (invalid.length === 0) return false;
    // Cual es y por que, y la grilla va a ella: puede estar 500 filas arriba.
    const { row, col, problem } = invalid[0];
    view.notifyError(
      view.text("results.invalidAt", {
        row: view.number(row + 1),
        column: state.info.columns[col]?.name ?? "",
        problem: view.text(`grid.${problem.key}`, problem.params),
      }),
    );
    view.showCell?.(key, row, col);
    return true;
  }

  function currentChanges(key: string): Draft | null {
    const state = editState(key);
    const result = shownResult(key);
    if (!state.info || result?.type !== "resultSet") return null;
    return { connection: session(state.connection), target: state.info.target, changes: buildChanges(state.edits, state.info, result.rows) };
  }

  // El SQL se pide ANTES de abrir: el modal aparece ya completo, sin un
  // instante vacio ni contenido que salta al llegar.
  async function openPreview(key: string, failure: ChangeError | null = null, restore: Draft | null = null) {
    if (!failure && blockedByInvalidValues(key)) return;
    const current = restore ?? currentChanges(key);
    if (!current) return;
    try {
      const statements = await readable(current);
      error.set(failure);
      preview.set({ consoleId: key, connection: current.connection, target: current.target, changes: current.changes, statements, restore: restore !== null, dismiss: false });
    } catch (cause) {
      view.notifyError(cause);
    }
  }

  // Escribe un borrador, o lo contrario de lo ultimo guardado (`restoring`).
  async function write(key: string, current: Draft | null, restoring: boolean, confirmed: boolean) {
    const consoleId = consoleOfKey(key);
    if (!current || get(applying) || saving.has(key)) return;
    applying.set(true);
    // El error anterior sigue a la vista mientras se reintenta: si vuelve a
    // fallar, la vista previa lo "golpea" en vez de borrarlo y redibujarlo.
    // Las mismas sentencias que muestra la vista previa, para la Salida.
    const statements = await backend.preview(current.connection, current.target, current.changes).catch(() => [] as string[]);
    const startedAt = Date.now();
    const started = performance.now();
    const logStatements = () => {
      for (const statement of statements) {
        appendLog(consoleId, { kind: "query", schema: view.schema(current.connection), text: statement, at: startedAt });
      }
    };
    try {
      const affected = await backend.apply(current.connection, current.target, current.changes, confirmed);
      logStatements();
      appendLog(consoleId, {
        kind: "info",
        text: view.text(affected === 1 ? "workspace.output.appliedOne" : "workspace.output.appliedOther", {
          count: view.number(affected),
          ms: formatMs(performance.now() - started, view.number),
        }),
      });
      error.set(null);
      view.applied?.(key, affected);
      const inverse = inverseOf(current.changes);
      remember(key, inverse && { connection: current.connection, target: current.target, changes: inverse });
      const restore = inverse ? () => void openRestore(key) : null;
      view.saved?.(affected, restore, restoring);
      const { info } = editState(key);
      // Lo guardado sigue a la vista hasta que llega de la base: sin esto
      // reapareceria un instante el valor de antes.
      const kept = editState(key).edits;
      saving.add(key);
      // El modal (si estaba abierto) se cierra animado; lo quita su onclose.
      preview.update((value) => (value ? { ...value, dismiss: true } : value));
      const reloaded = Promise.resolve(view.reload(key)).finally(() => {
        saving.delete(key);
        if (editState(key).edits === kept) clearResultPendingEdits(key);
      });
      void reloaded.then(() => {
        const result = shownResult(key);
        if (!info || result?.type !== "resultSet") return;
        const gone = rowsGone(current.changes.updates, info, result.rows);
        const offset = executionForConsole(get(queryConsoles), key).page?.offset ?? 0;
        if (gone > 0) view.saved?.(affected, restore, restoring, { gone, paged: result.truncated || offset > 0 });
      });
    } catch (cause) {
      applying.set(false);
      const changeError = asChangeError(cause);
      logStatements();
      appendLog(consoleId, {
        kind: "error",
        text:
          changeError.statementIndex !== null
            ? view.text("workspace.output.applyFailedAt", {
                index: changeError.statementIndex + 1,
                message: changeError.message,
              })
            : view.text("workspace.output.applyFailed", { message: changeError.message }),
      });
      if (get(preview)) error.set(changeError);
      else void openPreview(key, changeError, restoring ? current : null);
      view.failed?.(key, changeError);
      return;
    }
    applying.set(false);
  }

  function analyze(key: string, sql: string, result: Extract<QueryExecutionResult, { type: "resultSet" }>) {
    backend
      .info(
        executionForConsole(get(queryConsoles), key).connection,
        sql,
        result.columns.map((column) => column.name),
      )
      .then((info) => setResultEditInfo(key, sql, info, null))
      .catch((reason) => setResultEditInfo(key, sql, null, String(reason)));
  }

  return {
    preview: { subscribe: preview.subscribe },
    applying: { subscribe: applying.subscribe },
    error: { subscribe: error.subscribe },
    discardPrompt: { subscribe: discardPrompt.subscribe },
    pendingCount: count,
    openPreview,
    async statements(key) {
      const current = currentChanges(key);
      return current ? readable(current) : [];
    },
    restorable: { subscribe: restorable.subscribe },
    openRestore,

    // Es un analisis local (AST + catalogo en memoria), no va a la base.
    prepare(key, sql, result) {
      if (result.type !== "resultSet") {
        forgetResultEdits(key);
        return;
      }
      if (resetResultEdits(key, sql, executionForConsole(get(queryConsoles), key).connection)) return;
      analyze(key, sql, result);
    },

    recheck() {
      for (const [key, { sql, edits }] of Object.entries(get(resultEdits))) {
        const result = shownResult(key);
        if (sql !== null && pendingCount(edits) === 0 && result?.type === "resultSet") analyze(key, sql, result);
      }
    },

    // Cambiar de pagina, re-ejecutar o cerrar con cambios sin aplicar pide
    // confirmacion: los cambios son sobre las filas visibles y se perderian.
    confirmDiscard(keys) {
      const list = (Array.isArray(keys) ? keys : [keys]).filter((key) => count(key) > 0 && !saving.has(key));
      if (list.length === 0) return Promise.resolve(true);
      return new Promise((resolve) => {
        discardPrompt.set({
          resolve: (discard) => {
            discardPrompt.set(null);
            if (discard) for (const key of list) clearResultPendingEdits(key);
            resolve(discard);
          },
        });
      });
    },

    // Aplica todo en una transaccion. Si falla no queda nada aplicado: los
    // cambios siguen pendientes y el error se muestra en la vista previa. En
    // produccion, si borra (no se puede devolver) o si lo propuso el agente, el
    // atajo lleva a la vista previa: aplicar desde ella confirma.
    async submit(key, confirmed = false) {
      if (blockedByInvalidValues(consoleOfKey(key))) return;
      if ((view.production(session(executionForConsole(get(queryConsoles), key).connection)) || view.proposed?.(key) || editState(key).edits.deleted.size > 0) && !confirmed) {
        await openPreview(key);
        return;
      }
      const asked = get(preview);
      const restoring = asked?.restore === true && asked.consoleId === key;
      await write(key, restoring ? asked : currentChanges(key), restoring, confirmed);
    },

    async revert(kind, index) {
      const shown = get(preview);
      // Mientras la lista se rehace, sus indices son los de antes.
      if (!shown || shown.restore || get(applying) || reverting) return;
      const key = shown.consoleId;
      const { edits } = editState(key);
      const result = shownResult(key);
      if (result?.type !== "resultSet") return;
      // El mismo orden en que buildChanges arma la lista.
      const ascending = (rows: Iterable<number>) => [...rows].sort((a, b) => a - b);
      const row = {
        deletes: () => ascending(edits.deleted)[index],
        updates: () => ascending(edits.updates.keys()).filter((item) => !edits.deleted.has(item))[index],
        inserts: () => result.rows.length + index,
      }[kind]();
      commitResultEdits(key, withoutRow(edits, result.rows.length, row), { minRow: row, maxRow: row, minCol: 0, maxCol: result.columns.length - 1 });
      const current = count(key) > 0 ? currentChanges(key) : null;
      if (!current) return preview.update((value) => (value ? { ...value, dismiss: true } : value));
      reverting = true;
      try {
        const statements = await readable(current);
        error.set(null);
        preview.update((value) => (value ? { ...value, ...current, statements } : value));
      } catch (cause) {
        view.notifyError(cause);
      } finally {
        reverting = false;
      }
    },

    closePreview() {
      preview.set(null);
      error.set(null);
    },
  };
}
