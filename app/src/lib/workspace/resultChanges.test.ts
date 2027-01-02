import { describe, expect, it } from "vitest";
import { get } from "svelte/store";
import type { CellValue, EditableColumn, ResultChanges, ResultEditInfo } from "$lib/results/resultEditing";
import { executionLog } from "$lib/stores/executionLog";
import { finishQueryExecution } from "$lib/stores/queryConsoles";
import {
  clearResultPendingEdits,
  commitResultEdits,
  editStateFor,
  resetResultEdits,
  resultEdits,
  setResultEditInfo,
} from "$lib/stores/resultEdits";
import type { QueryExecutionResult } from "$lib/types";
import { createResultChanges, type ChangesBackend, type ChangesView } from "./resultChanges";
import { editorSettings } from "$lib/stores/editorSettings";

const SQL = "SELECT id, name FROM t";
const column = (name: string, dataType: string, isPrimaryKey = false): EditableColumn => ({
  name,
  dataType,
  nullable: true,
  isPrimaryKey,
  defaultValue: null,
  generated: false,
});
const INFO: ResultEditInfo = {
  target: { schema: "core", table: "t" },
  columns: [column("id", "int", true), column("name", "varchar(20)")],
  keyColumns: ["id"],
};
const RESULT = {
  type: "resultSet",
  columns: [{ name: "id" }, { name: "name" }],
  rows: [["1", "uno"]],
  truncated: false,
  executionTimeMs: 1,
} as unknown as QueryExecutionResult;

let counter = 0;

// Una pestaña con el resultado de SQL, editable, y `cell` cambiada en la fila 0.
function fixture(options: { production?: boolean; proposed?: boolean; session?: () => number; cell?: [number, CellValue]; apply?: () => Promise<number>; after?: QueryExecutionResult } = {}) {
  const key = `changes-${++counter}`;
  finishQueryExecution(key, SQL, RESULT, null, false, 1);
  resetResultEdits(key, SQL, 1);
  setResultEditInfo(key, SQL, INFO, null);
  const [col, value] = options.cell ?? [1, { kind: "text", value: "UNO" }];
  commitResultEdits(key, { updates: new Map([[0, new Map([[col, value]])]]), deleted: new Set(), inserted: [] }, null);
  const applied: boolean[] = [];
  const reloaded: string[] = [];
  const errors: unknown[] = [];
  const saves: [number, boolean][] = [];
  const failures: string[] = [];
  const gone: { gone: number; paged: boolean }[] = [];
  const sent: ResultChanges[] = [];
  const sentTo: (number | null)[] = [];
  const analyzed: (number | null)[] = [];
  const view: ChangesView = {
    text: (message, params) => (params ? `${message} ${JSON.stringify(params)}` : message),
    number: (value) => String(value),
    schema: () => "core",
    production: () => options.production ?? false,
    proposed: () => options.proposed ?? false,
    session: options.session,
    notifyError: (error) => errors.push(error),
    reload: (reload) => {
      reloaded.push(reload);
      if (options.after) finishQueryExecution(key, SQL, options.after);
    },
    saved: (affected, restore, _restored, left) => (left ? gone.push(left) : saves.push([affected, restore !== null])),
    failed: (_key, error) => failures.push(error.message),
  };
  const backend: ChangesBackend = {
    info: async (connection) => (analyzed.push(connection), INFO),
    preview: async () => ["UPDATE core.t SET name = 'UNO' WHERE id = 1"],
    apply: async (connection, _target, changes, confirmed) => {
      sentTo.push(connection);
      sent.push(changes);
      applied.push(confirmed);
      return options.apply ? options.apply() : 1;
    },
  };
  const controller = createResultChanges(view, backend);
  return {
    key,
    controller,
    applied,
    reloaded,
    errors,
    saves,
    failures,
    gone,
    sent,
    sentTo,
    analyzed,
    pending: () => controller.pendingCount(key),
    log: () => (get(executionLog)[key] ?? []).map((entry) => `${entry.kind}: ${entry.text}`),
  };
}

describe("createResultChanges", () => {
  it("applies, logs the SQL it ran, clears the pending edits and reloads the result", async () => {
    const changes = fixture();
    expect(changes.pending()).toBe(1);
    await changes.controller.submit(changes.key);
    expect(changes.applied).toEqual([false]);
    expect(changes.log()).toEqual([
      "query: UPDATE core.t SET name = 'UNO' WHERE id = 1",
      expect.stringMatching(/^info: workspace\.output\.appliedOne/),
    ]);
    expect(changes.pending()).toBe(0);
    expect(changes.reloaded).toEqual([changes.key]);
    expect(get(changes.controller.applying)).toBe(false);
  });

  it("in production the shortcut opens the preview and applies nothing until it is confirmed there", async () => {
    editorSettings.update((settings) => ({ ...settings, formatterLineWidth: 20 }));
    const changes = fixture({ production: true });
    await changes.controller.submit(changes.key);
    await Promise.resolve();
    expect(changes.applied).toEqual([]);
    // Con el formateador y los ajustes del editor.
    expect(get(changes.controller.preview)?.statements[0]).toMatch(/^UPDATE core\.t\s*\nSET[\s\S]*\nWHERE/);
    await changes.controller.submit(changes.key, true);
    expect(changes.applied).toEqual([true]);
    expect(get(changes.controller.preview)?.dismiss).toBe(true);
  });

  it("removing a change from the preview takes it out of the draft, and the last one closes it", async () => {
    const changes = fixture();
    commitResultEdits(changes.key, { updates: new Map([[0, new Map([[1, { kind: "text", value: "UNO" }]])]]), deleted: new Set(), inserted: [[{ kind: "default" }, { kind: "text", value: "nueva" }]] }, null);
    await changes.controller.openPreview(changes.key);
    await changes.controller.revert("inserts", 0);
    expect(get(changes.controller.preview)?.changes.inserts).toEqual([]);
    expect(changes.pending()).toBe(1);
    await changes.controller.revert("updates", 0);
    expect([changes.pending(), get(changes.controller.preview)?.dismiss]).toEqual([0, true]);
  });

  it("after reconnecting to the same place, it applies on the session that is open now", async () => {
    const changes = fixture({ session: () => 7 });
    await changes.controller.submit(changes.key);
    expect(changes.sentTo).toEqual([7]);
  });

  it("deleting rows always goes through the review, because it cannot be put back", async () => {
    const changes = fixture();
    commitResultEdits(changes.key, { updates: new Map(), deleted: new Set([0]), inserted: [] }, null);
    await changes.controller.submit(changes.key);
    expect(changes.applied).toEqual([]);
    expect(get(changes.controller.preview)?.changes.deletes).toHaveLength(1);
    await changes.controller.submit(changes.key, true);
    expect([changes.applied, changes.saves]).toEqual([[true], [[1, false]]]);
  });

  it("a failure applies nothing: the edits stay pending and the preview shows the error", async () => {
    const changes = fixture({
      apply: () => Promise.reject({ statementIndex: 0, message: "duplicate key", code: "1062" }),
    });
    await changes.controller.submit(changes.key);
    await new Promise((resolve) => setTimeout(resolve));
    expect(changes.pending()).toBe(1);
    expect(get(changes.controller.error)).toEqual({ statementIndex: 0, message: "duplicate key", code: "1062" });
    expect(get(changes.controller.preview)).not.toBeNull();
    expect(changes.log().at(-1)).toBe('error: workspace.output.applyFailedAt {"index":1,"message":"duplicate key"}');
    expect(changes.reloaded).toEqual([]);
  });

  it("a value that does not fit its column sends nothing, not even the preview", async () => {
    const changes = fixture({ cell: [0, { kind: "text", value: "not a number" }] });
    await changes.controller.submit(changes.key);
    await changes.controller.openPreview(changes.key);
    expect(changes.applied).toEqual([]);
    expect(get(changes.controller.preview)).toBeNull();
    // Un aviso por intento: aplicar y ver el SQL.
    expect(changes.errors).toEqual(Array(2).fill('results.invalidAt {"row":"1","column":"id","problem":"grid.type.integer"}'));
  });

  it("what was saved is put back without asking again", async () => {
    const changes = fixture();
    await changes.controller.submit(changes.key);
    expect(changes.saves).toEqual([[1, true]]);
    expect(await changes.controller.openRestore(changes.key)).toBe(true);
    expect(get(changes.controller.preview)).toBeNull();
    expect(changes.applied).toEqual([false, false]);
    const [first, second] = changes.sent.map(({ updates }) => updates[0]);
    expect([second.key, second.set, second.was]).toEqual([first.key, first.was, first.set]);
  });

  it("in production, putting it back is confirmed too", async () => {
    const changes = fixture({ production: true });
    await changes.controller.submit(changes.key, true);
    expect(await changes.controller.openRestore(changes.key)).toBe(true);
    expect(get(changes.controller.preview)).toMatchObject({ restore: true });
    expect(changes.sent).toHaveLength(1);
    await changes.controller.submit(changes.key, true);
    expect(changes.sent[1].updates[0].set).toEqual(changes.sent[0].updates[0].was);
  });

  it("if putting it back fails, it is shown with its error and can be tried again", async () => {
    let fails = false;
    const changes = fixture({ apply: () => (fails ? Promise.reject({ statementIndex: 0, message: "locked", code: null }) : Promise.resolve(1)) });
    await changes.controller.submit(changes.key);
    fails = true;
    await changes.controller.openRestore(changes.key);
    await new Promise((resolve) => setTimeout(resolve));
    expect(get(changes.controller.preview)).toMatchObject({ restore: true });
    expect(get(changes.controller.error)?.message).toBe("locked");
    fails = false;
    await changes.controller.submit(changes.key, true);
    expect(changes.sent[2]).toEqual(changes.sent[1]);
  });

  it("says when a saved row no longer matches the query, and keeps quiet when it does", async () => {
    const without = fixture({ after: { ...RESULT, rows: [["2", "dos"]] } as QueryExecutionResult });
    await without.controller.submit(without.key);
    await new Promise((resolve) => setTimeout(resolve));
    expect(without.gone).toEqual([{ gone: 1, paged: false }]);
    const still = fixture({ after: { ...RESULT, rows: [["1", "UNO"]] } as QueryExecutionResult });
    await still.controller.submit(still.key);
    await new Promise((resolve) => setTimeout(resolve));
    expect(still.gone).toEqual([]);
  });

  it("a catalog change asks again what can be edited, except where there are pending edits", async () => {
    const idle = fixture();
    clearResultPendingEdits(idle.key);
    const busy = fixture();
    for (const { key } of [idle, busy]) setResultEditInfo(key, SQL, null, "no primary key");
    idle.controller.recheck();
    await new Promise((resolve) => setTimeout(resolve));
    expect(editStateFor(get(resultEdits), idle.key).info).toEqual(INFO);
    expect(editStateFor(get(resultEdits), busy.key).blockedReason).toBe("no primary key");
  });

  it("a new edit is not lost by putting back the last save", async () => {
    const changes = fixture();
    await changes.controller.submit(changes.key);
    commitResultEdits(changes.key, { updates: new Map([[0, new Map([[1, { kind: "text", value: "x" }]])]]), deleted: new Set(), inserted: [] }, null);
    expect(await changes.controller.openRestore(changes.key)).toBe(false);
  });

  it("a rejection of the database is told, and the draft stays", async () => {
    const changes = fixture({ apply: () => Promise.reject({ message: "foreign key", code: "1451", statementIndex: 0 }) });
    await changes.controller.submit(changes.key);
    expect(changes.failures).toEqual(["foreign key"]);
    expect([changes.pending(), changes.saves]).toEqual([1, []]);
  });

  it("asks once for every tab with pending edits, and keeps them if the user says no", async () => {
    const first = fixture();
    const second = fixture();
    const clean = `changes-clean-${counter}`;
    const keep = first.controller.confirmDiscard([first.key, second.key, clean]);
    get(first.controller.discardPrompt)!.resolve(false);
    expect(await keep).toBe(false);
    expect([first.pending(), second.pending()]).toEqual([1, 1]);
    const discard = first.controller.confirmDiscard([first.key, second.key]);
    get(first.controller.discardPrompt)!.resolve(true);
    expect(await discard).toBe(true);
    expect([first.pending(), second.pending()]).toEqual([0, 0]);
    expect(get(first.controller.discardPrompt)).toBeNull();
    expect(await first.controller.confirmDiscard(clean)).toBe(true);
  });

  it("a result that is not a row set forgets the edits of its tab", () => {
    const changes = fixture();
    changes.controller.prepare(changes.key, "UPDATE t SET x = 1", {
      type: "command",
      affectedRows: 1,
      executionTimeMs: 1,
    } as unknown as QueryExecutionResult);
    expect(editStateFor(get(resultEdits), changes.key).info).toBeNull();
  });

  it("lo que propuso el agente no se aplica sin ver antes el SQL, sea o no produccion", async () => {
    const { key, controller, applied, pending } = fixture({ proposed: true });
    await controller.submit(key, false);
    expect([applied.length, pending(), get(controller.preview)?.consoleId]).toEqual([0, 1, key]);
    await controller.submit(key, true);
    expect([applied.length, pending()]).toEqual([1, 0]);
  });
});

describe("la conexion del resultado", () => {
  it("aplica en la conexion que dio las filas, no en la de la ventana", async () => {
    const changes = fixture();
    await changes.controller.submit(changes.key);
    expect(changes.sentTo).toEqual([1]);
  });

  it("deshacer lo guardado vuelve a la misma, aunque el resultado ya sea de otra", async () => {
    const changes = fixture();
    await changes.controller.submit(changes.key);
    await Promise.resolve();
    finishQueryExecution(changes.key, SQL, RESULT, null, false, 2);
    changes.controller.prepare(changes.key, SQL, RESULT);
    expect(await changes.controller.openRestore(changes.key)).toBe(true);
    expect(changes.sentTo).toEqual([1, 1]);
  });

  it("la misma consulta en otra base se vuelve a analizar", () => {
    const changes = fixture();
    changes.controller.prepare(changes.key, SQL, RESULT);
    expect(changes.analyzed).toEqual([]);
    finishQueryExecution(changes.key, SQL, RESULT, null, false, 2);
    changes.controller.prepare(changes.key, SQL, RESULT);
    expect(changes.analyzed).toEqual([2]);
  });
});
