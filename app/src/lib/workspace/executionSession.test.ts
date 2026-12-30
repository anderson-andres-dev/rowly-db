import { describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import type { ExecuteQueryResponse, QueryExecutionResult } from "$lib/types";
import {
  createExecutionFlow,
  createExecutionSession,
  type ExecutionBackend,
  type ExecutionView,
} from "./executionSession";
import { OUTPUT_TAB } from "./resultTabs";
import { NULL_KEY, allBut } from "$lib/results/columnFilters";
import type { PageRequest, StatementCheck } from "$lib/queryExecution";
import type { ColumnFilterRequest, ServerColumnValues } from "$lib/results/columnFilters";
import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import { executionLog } from "$lib/stores/executionLog";
import { queryHistory } from "$lib/stores/queryHistory";
import { executionForConsole, moveExecutionState, openTableConsole, queryConsoles } from "$lib/stores/queryConsoles";

const page = { offset: 0, pageSize: 100 };
const done: ExecuteQueryResponse = {
  type: "completed",
  result: { type: "command", affectedRows: 0, executionTimeMs: 1 },
} as unknown as ExecuteQueryResponse;

function fakeBackend() {
  const pending = new Map<string, (response: ExecuteQueryResponse) => void>();
  const calls: { sql: string; confirmed: unknown; executionId: string }[] = [];
  const cancels: string[] = [];
  let next = 0;
  return {
    calls,
    cancels,
    finish(executionId: string) {
      pending.get(executionId)!(done);
    },
    backend: {
      execute: (_connection: number | null, _console: string, sql: string, confirmed: unknown, _page: unknown, executionId: string) => {
        calls.push({ sql, confirmed, executionId });
        return new Promise<ExecuteQueryResponse>((resolve) => pending.set(executionId, resolve));
      },
      cancel: async (executionId: string) => {
        cancels.push(executionId);
      },
      newId: () => `e${++next}`,
    },
  };
}

describe("createExecutionSession", () => {
  it("passes the SQL, the confirmation and a fresh execution id to the backend", async () => {
    const fake = fakeBackend();
    const session = createExecutionSession(fake.backend);
    const running = session.run("c1", 1, "DELETE FROM t", "deleteWithoutWhere", page);
    expect(fake.calls).toEqual([{ sql: "DELETE FROM t", confirmed: "deleteWithoutWhere", executionId: "e1" }]);
    fake.finish("e1");
    expect(await running).toEqual({ response: done, cancelled: false });
  });

  it("cancels the running execution once, reports it as cancelled and then forgets it", async () => {
    const fake = fakeBackend();
    const session = createExecutionSession(fake.backend);
    const running = session.run("c1", 1, "SELECT SLEEP(10)", null, page);
    expect(session.cancel("c1")).toBe(true);
    expect(session.cancel("c1")).toBe(true);
    expect(fake.cancels).toEqual(["e1"]);
    expect(get(session.cancelling)).toEqual({ c1: true });
    fake.finish("e1");
    expect((await running).cancelled).toBe(true);
    expect(get(session.cancelling)).toEqual({});
    expect(session.cancel("c1")).toBe(false);
  });

  it("has nothing to cancel in a console that is not running", () => {
    const session = createExecutionSession(fakeBackend().backend);
    expect(session.cancel("c1")).toBe(false);
  });

  it("an old execution that ends late does not erase the newer one of its console", async () => {
    const fake = fakeBackend();
    const session = createExecutionSession(fake.backend);
    const first = session.run("c1", 1, "SELECT 1", null, page);
    const second = session.run("c1", 1, "SELECT 2", null, page);
    fake.finish("e1");
    await first;
    expect(session.cancel("c1")).toBe(true);
    expect(fake.cancels).toEqual(["e2"]);
    fake.finish("e2");
    expect((await second).cancelled).toBe(true);
  });
});

describe("one path to execute SQL", () => {
  it("only the execution session calls executeQuery, and only queryExecution invokes execute_query", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join, relative } = await import("node:path");
    const root = new URL("../..", import.meta.url).pathname;
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        // Rutas de pruebas locales, fuera de git.
        if (entry.name === "dev-preview") continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.(ts|svelte)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) files.push(path);
      }
    };
    walk(root);
    const callers = files
      .filter((path) => /\bexecuteQuery\(/.test(readFileSync(path, "utf8")))
      .map((path) => relative(root, path));
    const invokers = files
      .filter((path) => /["']execute_query["']/.test(readFileSync(path, "utf8")))
      .map((path) => relative(root, path));
    const importers = files
      .filter((path) => /import\s*\{[^}]*\bexecuteQuery\b[^}]*\}\s*from/.test(readFileSync(path, "utf8")))
      .map((path) => relative(root, path));
    // La definicion es la unica llamada textual; el unico que la importa es la sesion.
    expect(callers).toEqual(["lib/queryExecution.ts"]);
    expect(importers).toEqual(["lib/workspace/executionSession.ts"]);
    expect(invokers).toEqual(["lib/queryExecution.ts"]);
  });
});

// --- Flujo de ejecucion ------------------------------------------------------

type Answer = ExecuteQueryResponse | ((sql: string) => ExecuteQueryResponse | Promise<ExecuteQueryResponse>);
const rows = (count: number): ExecuteQueryResponse =>
  ({
    type: "completed",
    result: {
      type: "resultSet",
      columns: [{ name: "id" }],
      rows: Array.from({ length: count }, (_, i) => [String(i)]),
      truncated: false,
      executionTimeMs: 1,
    },
    page: { offset: 0, pageSize: 100, pageable: true, sortable: true },
  }) as unknown as ExecuteQueryResponse;
const command = (affectedRows: number): ExecuteQueryResponse =>
  ({ type: "completed", result: { type: "command", affectedRows, executionTimeMs: 1 } }) as unknown as ExecuteQueryResponse;
const failure = (message: string): ExecuteQueryResponse =>
  ({ type: "completed", result: { type: "error", message } }) as unknown as ExecuteQueryResponse;
const needsConfirmation = (statement: string): ExecuteQueryResponse =>
  ({ type: "confirmationRequired", statement }) as unknown as ExecuteQueryResponse;

let consoleCounter = 0;

// Un flujo con la vista y el backend falsos; los stores son los reales, con
// una consola nueva por prueba.
function flowFixture(
  answers: Record<string, Answer> = {},
  options: {
    classify?: StatementCheck[];
    count?: (sql: string, filters?: ColumnFilterRequest[], executionId?: string) => Promise<number>;
    values?: (sql: string, filters: ColumnFilterRequest[], column: ColumnFilterRequest) => Promise<ServerColumnValues>;
  } = {},
) {
  const consoleId = `flow-${++consoleCounter}`;
  const executed: { sql: string; confirmed: unknown }[] = [];
  const pages: PageRequest[] = [];
  // A que conexion fue cada pedido, y en cual esta la ventana.
  const sentTo: (number | null)[] = [];
  const errors: unknown[] = [];
  let connection = 1;
  const shown: string[] = [];
  const ready: string[] = [];
  const marks: string[] = [];
  const refreshed: string[] = [];
  let discard = true;
  let parameters: string | null | undefined;
  let tab = 0;
  let target: string | null = "base-a";
  let database: string | null = null;
  let settled: () => Promise<boolean> = async () => true;
  const view: ExecutionView = {
    target: () => target,
    openDatabase: () => database,
    textSettled: () => settled(),
    profileId: () => `profile-${consoleId}`,
    connection: () => connection,
    ensureConnected: async () => true,
    isOpen: (id) => id === connection,
    schema: () => "core",
    lexical: () => STANDARD_LEXICAL,
    text: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
    number: (value) => String(value),
    defaultPageSize: () => 100,
    showTab: (_consoleId, key) => shown.push(key),
    shownTab: () => shown.at(-1) ?? OUTPUT_TAB,
    resultReady: (key) => ready.push(key),
    confirmDiscard: async () => discard,
    replaceableKeys: (id) => [id],
    dropUnpinned: () => {},
    newScriptTab: (id) => `${id}#tab${++tab}`,
    fillParameters: async (sql) => (parameters === undefined ? sql : parameters),
    markStatement: (_id, index, outcome) => marks.push(`${index}:${outcome === "running" ? "running" : outcome.type}`),
    refreshCatalog: async () => {
      refreshed.push("catalog");
    },
    notifyError: (error) => errors.push(error),
  };
  const backend: ExecutionBackend = {
    execute: async (connection, _console, sql, confirmed, page) => {
      sentTo.push(connection);
      executed.push({ sql, confirmed });
      pages.push(page);
      const answer = answers[sql.trim()] ?? rows(1);
      return typeof answer === "function" ? answer(sql) : answer;
    },
    cancel: async () => {},
    newId: () => crypto.randomUUID(),
  };
  const classify = async (_connection: number | null, _console: string, statements: string[]) => options.classify ?? statements.map(() => ({}));
  const count = async (
    to: number | null,
    _console: string,
    sql: string,
    filters?: ColumnFilterRequest[],
    _isolated?: boolean,
    executionId?: string,
  ) => (sentTo.push(to), (options.count ?? (async () => 0))(sql, filters, executionId));
  const cancelledCounts: string[] = [];
  const values = async (to: number | null, _console: string, sql: string, filters: ColumnFilterRequest[], column: ColumnFilterRequest) => (
    sentTo.push(to), (options.values ?? (async () => ({ values: [], truncated: false })))(sql, filters, column)
  );
  const flow = createExecutionFlow(view, createExecutionSession(backend), classify, count, values, async (id) => {
    cancelledCounts.push(id);
  });
  return {
    consoleId,
    flow,
    executed,
    cancelledCounts,
    pages,
    sentTo,
    errors,
    moveTo: (next: number) => (connection = next),
    shown,
    ready,
    marks,
    refreshed,
    log: () => (get(executionLog)[consoleId] ?? []).map((entry) => `${entry.kind}: ${entry.text}`),
    history: () => get(queryHistory)[`profile-${consoleId}`] ?? [],
    state: (key = consoleId) => executionForConsole(get(queryConsoles), key),
    refuseDiscard: () => (discard = false),
    cancelParameters: () => (parameters = null),
    // Lo que tarda en leerse su archivo, y a donde apunta la consola.
    settling: (wait: () => Promise<boolean>) => (settled = wait),
    retarget: (to: string | null) => (target = to),
    reopen: (to: string | null) => (database = to),
  };
}

describe("createExecutionFlow", () => {
  it("lo pedido para una base nunca corre en otra: cambiarla o cerrar mientras se espera lo cancela", async () => {
    for (const to of ["base-b", null]) {
      const fixture = flowFixture({ "INSERT INTO demo VALUES (7)": rows(1) });
      let ready: (value: boolean) => void = () => {};
      fixture.settling(() => new Promise((resolve) => (ready = resolve)));
      const asked = fixture.flow.request(fixture.consoleId, "INSERT INTO demo VALUES (7)");
      fixture.retarget(to);
      ready(true);
      await asked;
      expect(fixture.executed).toEqual([]);
    }
  });

  it("otra ventana ya eligio la base nueva: cuenta la de la conexion abierta", async () => {
    for (const [from, to, runs] of [["a", "b", 0], ["a", "a", 1], [null, "b", 1]] as const) {
      const fixture = flowFixture({ "SELECT 1": rows(1) });
      fixture.reopen(from);
      fixture.settling(async () => (fixture.reopen(to), true));
      await fixture.flow.request(fixture.consoleId, "SELECT 1");
      expect(fixture.executed).toHaveLength(runs);
    }
  });

  it("cancelar tarde un CREATE que el servidor si hizo relee el catalogo", async () => {
    const fixture: ReturnType<typeof flowFixture> = flowFixture({
      "CREATE TABLE a (id int);": () => (fixture.flow.cancel(fixture.consoleId), command(0)),
    });
    await fixture.flow.request(fixture.consoleId, "CREATE TABLE a (id int); SELECT 1");
    expect(fixture.executed).toHaveLength(1);
    expect(fixture.refreshed).toEqual(["catalog"]);
  });

  it("no corre un texto que cambio en el disco sin verse", async () => {
    const fixture = flowFixture({ "SELECT 1": rows(1) });
    fixture.settling(async () => false);
    await fixture.flow.request(fixture.consoleId, "SELECT 1");
    expect(fixture.executed).toEqual([]);
  });

  it("runs one statement, logs it with its outcome, keeps it in the history and shows its rows", async () => {
    const fixture = flowFixture({ "SELECT id FROM t": rows(2) });
    await fixture.flow.request(fixture.consoleId, "SELECT id FROM t");
    expect(fixture.executed).toEqual([{ sql: "SELECT id FROM t", confirmed: null }]);
    expect(fixture.log()[0]).toBe("query: SELECT id FROM t");
    expect(fixture.log()[1]).toMatch(/^info: workspace\.output\.fetchedOther/);
    expect(fixture.history().map((entry) => [entry.sql, entry.outcome])).toEqual([["SELECT id FROM t", "ok"]]);
    expect(fixture.shown).toEqual([fixture.consoleId]);
    expect(fixture.ready).toEqual([fixture.consoleId]);
    expect(fixture.state().isExecuting).toBe(false);
    expect(fixture.state().resultSql).toBe("SELECT id FROM t");
  });

  it("an error goes to the Output tab and to the history as an error", async () => {
    const fixture = flowFixture({ "SELECT nope": failure("unknown column") });
    await fixture.flow.request(fixture.consoleId, "SELECT nope");
    expect(fixture.log()[1]).toBe("error: unknown column");
    expect(fixture.shown).toEqual([OUTPUT_TAB]);
    expect(fixture.history()[0].outcome).toBe("error");
  });

  it("when the backend asks for confirmation nothing ran: nothing is logged and it waits for the user", async () => {
    const fixture = flowFixture({ "DELETE FROM t": needsConfirmation("deleteWithoutWhere") });
    await fixture.flow.request(fixture.consoleId, "DELETE FROM t");
    expect(fixture.log()).toEqual([]);
    expect(fixture.history()).toEqual([]);
    expect(fixture.state().pendingConfirmation).toEqual({ connection: 1, sql: "DELETE FROM t", statement: "deleteWithoutWhere" });
  });

  it("confirming runs the pending statement with its confirmation, once even on a double confirm", async () => {
    const answers: Record<string, Answer> = { "DELETE FROM t": needsConfirmation("deleteWithoutWhere") };
    const fixture = flowFixture(answers);
    await fixture.flow.request(fixture.consoleId, "DELETE FROM t");
    answers["DELETE FROM t"] = command(3);
    await Promise.all([fixture.flow.confirmPending(fixture.consoleId), fixture.flow.confirmPending(fixture.consoleId)]);
    expect(fixture.executed).toEqual([
      { sql: "DELETE FROM t", confirmed: null },
      { sql: "DELETE FROM t", confirmed: "deleteWithoutWhere" },
    ]);
    expect(fixture.state().pendingConfirmation).toBeNull();
    expect(fixture.log()[1]).toMatch(/^info: workspace\.output\.affectedOther/);
  });

  it("a new request replaces a pending confirmation: confirming never runs an older statement", async () => {
    const fixture = flowFixture({ "DELETE FROM t": needsConfirmation("deleteWithoutWhere") });
    await fixture.flow.request(fixture.consoleId, "DELETE FROM t");
    await fixture.flow.request(fixture.consoleId, "SELECT 1");
    await fixture.flow.confirmPending(fixture.consoleId);
    expect(fixture.executed.map((call) => call.sql)).toEqual(["DELETE FROM t", "SELECT 1"]);
  });

  it("cancelling the confirmation runs nothing", async () => {
    const fixture = flowFixture({ "DELETE FROM t": needsConfirmation("deleteWithoutWhere") });
    await fixture.flow.request(fixture.consoleId, "DELETE FROM t");
    fixture.flow.cancelPending(fixture.consoleId);
    await fixture.flow.confirmPending(fixture.consoleId);
    expect(fixture.executed).toHaveLength(1);
  });

  it("does nothing when the user keeps the pending edits or cancels the parameters", async () => {
    const kept = flowFixture();
    kept.refuseDiscard();
    await kept.flow.request(kept.consoleId, "SELECT 1");
    const cancelled = flowFixture();
    cancelled.cancelParameters();
    await cancelled.flow.request(cancelled.consoleId, "SELECT :id");
    expect([kept.executed, cancelled.executed]).toEqual([[], []]);
    expect([kept.state().isExecuting, cancelled.state().isExecuting]).toEqual([false, false]);
  });

  it("refreshes the catalog after DDL, not after a query", async () => {
    const fixture = flowFixture({ "CREATE TABLE x (id INT)": command(0) });
    await fixture.flow.request(fixture.consoleId, "SELECT 1");
    expect(fixture.refreshed).toEqual([]);
    await fixture.flow.request(fixture.consoleId, "CREATE TABLE x (id INT)");
    expect(fixture.refreshed).toEqual(["catalog"]);
  });

  it("reads the catalog again when a transaction with DDL commits, and only then", async () => {
    const fixture = flowFixture({ BEGIN: command(0), "CREATE TABLE x (id INT)": command(0), COMMIT: command(0) });
    for (const sql of ["COMMIT", "BEGIN", "CREATE TABLE x (id INT)"]) await fixture.flow.request(fixture.consoleId, sql);
    expect(fixture.refreshed).toEqual(["catalog"]);
    for (const sql of ["COMMIT", "COMMIT"]) await fixture.flow.request(fixture.consoleId, sql);
    expect(fixture.refreshed).toEqual(["catalog", "catalog"]);
  });

  it("a script that commits and creates again still owes a refresh to the next commit", async () => {
    const script = ["COMMIT;", "BEGIN;", "CREATE TABLE b (id INT);"];
    const fixture = flowFixture(Object.fromEntries(["CREATE TABLE a (id INT)", "COMMIT", ...script].map((sql) => [sql, command(0)])));
    await fixture.flow.request(fixture.consoleId, "CREATE TABLE a (id INT)");
    await fixture.flow.request(fixture.consoleId, script.join(" "));
    expect(fixture.refreshed).toEqual(["catalog", "catalog"]);
    await fixture.flow.request(fixture.consoleId, "COMMIT");
    expect(fixture.refreshed).toEqual(["catalog", "catalog", "catalog"]);
  });

  it("a script runs in order, opens a tab per SELECT and stops at the first error", async () => {
    const fixture = flowFixture({ "SELECT 2;": failure("boom") });
    await fixture.flow.request(fixture.consoleId, "SELECT 1; SELECT 2; SELECT 3");
    expect(fixture.executed.map((call) => call.sql)).toEqual(["SELECT 1;", "SELECT 2;"]);
    expect(fixture.marks).toEqual(["0:running", "0:resultSet", "1:running", "1:error"]);
    expect(fixture.log().at(-1)).toBe('info: workspace.output.scriptStopped {"count":"1"}');
    expect(fixture.ready).toEqual([`${fixture.consoleId}#tab1`, fixture.consoleId]);
    expect(fixture.history().map((entry) => [entry.sql, entry.outcome])).toEqual([["SELECT 1; SELECT 2; SELECT 3", "error"]]);
    expect(fixture.shown).toEqual([OUTPUT_TAB]);
  });

  it("a script reads the catalog once, after its last statement, even if it stops halfway", async () => {
    const done = flowFixture({});
    await done.flow.request(done.consoleId, "CREATE TABLE a (id INT); CREATE TABLE b (id INT); SELECT 1");
    expect(done.executed).toHaveLength(3);
    expect(done.refreshed).toEqual(["catalog"]);

    const stopped = flowFixture({ "SELECT bad;": failure("no") });
    await stopped.flow.request(stopped.consoleId, "CREATE TABLE a (id INT); SELECT bad; CREATE TABLE b (id INT)");
    expect(stopped.executed).toHaveLength(2);
    expect(stopped.refreshed).toEqual(["catalog"]);

    const plain = flowFixture({});
    await plain.flow.request(plain.consoleId, "SELECT 1; SELECT 2");
    expect(plain.refreshed).toEqual([]);
  });

  it("a script with a statement the guard cannot read runs nothing", async () => {
    const fixture = flowFixture({}, { classify: [{}, { error: "parse error" }] });
    await fixture.flow.request(fixture.consoleId, "SELECT 1; SELEC 2");
    expect(fixture.executed).toEqual([]);
    expect(fixture.log()).toEqual(["query: SELEC 2", 'error: workspace.output.scriptInvalid {"index":2,"error":"parse error"}']);
  });

  it("a script that needs confirmation asks once, then runs every statement with its own confirmation", async () => {
    const fixture = flowFixture({}, { classify: [{}, { confirmation: "deleteWithoutWhere" }] });
    await fixture.flow.request(fixture.consoleId, "SELECT 1; DELETE FROM t");
    expect(fixture.executed).toEqual([]);
    expect(fixture.state().pendingConfirmation?.statement).toBe("deleteWithoutWhere");
    await fixture.flow.confirmPending(fixture.consoleId);
    expect(fixture.executed).toEqual([
      { sql: "SELECT 1;", confirmed: null },
      { sql: "DELETE FROM t", confirmed: "deleteWithoutWhere" },
    ]);
  });

  it("paging and sorting run the query that produced the result, not the editor text", async () => {
    const fixture = flowFixture({ "SELECT id FROM t": rows(2) });
    await fixture.flow.request(fixture.consoleId, "SELECT id FROM t");
    await fixture.flow.navigate(fixture.consoleId, 100, 100);
    await fixture.flow.sort(fixture.consoleId, 0, false);
    await fixture.flow.reload(fixture.consoleId);
    expect(fixture.executed.map((call) => call.sql)).toEqual(Array(4).fill("SELECT id FROM t"));
    expect(fixture.state().sort).toEqual([{ column: 0, descending: false }]);
    // Solo la ejecucion nueva queda en el historial.
    expect(fixture.history()).toHaveLength(1);
  });

  it("watching reads the same query silently and only replaces rows that changed", async () => {
    const answers: Record<string, Answer> = { "SELECT id FROM t": rows(2) };
    const fixture = flowFixture(answers);
    await fixture.flow.request(fixture.consoleId, "SELECT id FROM t");
    const first = fixture.state().result;
    const logged = fixture.log().length;

    expect(await fixture.flow.watchRead(fixture.consoleId).done).toEqual({ type: "unchanged" });
    expect(fixture.state().result).toBe(first);
    expect(fixture.pages.at(-1)).toMatchObject({ watch: true, offset: 0 });

    answers["SELECT id FROM t"] = rows(3);
    expect(await fixture.flow.watchRead(fixture.consoleId).done).toEqual({ type: "changed" });
    expect(fixture.state().result).toMatchObject({ rows: [["0"], ["1"], ["2"]] });
    // Ni en la Salida ni en el historial.
    expect(fixture.log()).toHaveLength(logged);
    expect(fixture.history()).toHaveLength(1);

    answers["SELECT id FROM t"] = failure("gone");
    expect(await fixture.flow.watchRead(fixture.consoleId).done).toEqual({ type: "failed", message: "gone" });
    expect(fixture.state().result).toMatchObject({ type: "resultSet" });
  });

  it("counts the rows of the query that produced the result and keeps the total; a failure is logged", async () => {
    const counted: string[] = [];
    const fixture = flowFixture(
      { "SELECT id FROM t": rows(2) },
      {
        count: async (sql) => {
          counted.push(sql);
          if (counted.length > 1) throw new Error("timeout");
          return 1234;
        },
      },
    );
    await fixture.flow.request(fixture.consoleId, "SELECT id FROM t");
    expect(await fixture.flow.count(fixture.consoleId)).toBe(1234);
    expect(fixture.state().totalRows).toBe(1234);
    expect(fixture.log().slice(-2)).toEqual([
      "query: SELECT COUNT(*) FROM (SELECT id FROM t)",
      expect.stringMatching(/^info: workspace\.output\.totalOther/),
    ]);
    expect(await fixture.flow.count(fixture.consoleId)).toBeNull();
    expect(fixture.state().counting).toBe(false);
    expect(fixture.log().at(-1)).toBe("error: Error: timeout");
    expect(counted).toEqual(["SELECT id FROM t", "SELECT id FROM t"]);
  });

  it("cancelling a count interrupts it on the server, is no error and leaves the total as it was", async () => {
    const running: { id: string; fail: (error: Error) => void }[] = [];
    const fixture = flowFixture(
      { "SELECT id FROM t": rows(2) },
      { count: (_sql, _filters, id) => new Promise((_resolve, fail) => running.push({ id: id!, fail })) },
    );
    const { flow, consoleId } = fixture;
    await flow.request(consoleId, "SELECT id FROM t");
    expect(flow.cancel(consoleId)).toBe(false);

    // Desde su boton. Pedido dos veces mientras cuenta, es un solo conteo.
    const total = flow.count(consoleId);
    expect(flow.count(consoleId)).toBe(total);
    expect(fixture.state().counting).toBe(true);
    flow.cancelCount(consoleId);
    flow.cancelCount(consoleId);
    expect(fixture.cancelledCounts).toEqual([running[0].id]);
    running[0].fail(new Error("canceling statement due to user request"));
    expect(await total).toBeNull();
    expect(fixture.state().counting).toBe(false);
    // El que ya se conocia, no el de un conteo a medias.
    expect(fixture.state().totalRows).toBe(2);
    expect(fixture.errors).toEqual([]);
    expect(fixture.log().at(-1)).toBe("info: workspace.output.cancelled");

    // Con Esc, el de su consola; terminado, no hay nada que cancelar.
    const again = flow.count(consoleId);
    expect(flow.cancel(consoleId)).toBe(true);
    expect(fixture.cancelledCounts).toEqual(running.map((count) => count.id));
    running[1].fail(new Error("canceling statement due to user request"));
    expect(await again).toBeNull();
    expect(flow.cancel(consoleId)).toBe(false);
  });

  it("a count belongs to its result: with another one it gives no total, and pinning takes it along", async () => {
    const running: { id: string; done: (total: number) => void }[] = [];
    const fixture = flowFixture(
      { "SELECT id FROM t": rows(2), "SELECT id FROM u": rows(3) },
      { count: (_sql, _filters, id) => new Promise((done) => running.push({ id: id!, done })) },
    );
    const { flow, consoleId } = fixture;
    await flow.request(consoleId, "SELECT id FROM t");
    const old = flow.count(consoleId);
    await flow.request(consoleId, "SELECT id FROM u");
    // El de otro resultado no sirve: se cancela y se cuenta el nuevo.
    const fresh = flow.count(consoleId);
    expect(fresh).not.toBe(old);
    expect(fixture.cancelledCounts).toEqual([running[0].id]);
    running[0].done(50000);
    expect(await old).toBeNull();
    expect(fixture.state().counting).toBe(true);

    const pinned = `${consoleId}#pin1`;
    moveExecutionState(consoleId, pinned);
    flow.moveCount(consoleId, pinned);
    const moved = () => executionForConsole(get(queryConsoles), pinned);
    expect(moved().counting).toBe(true);
    running[1].done(77);
    expect(await fresh).toBe(77);
    expect(moved()).toMatchObject({ counting: false, totalRows: 77 });

    const again = flow.count(pinned);
    flow.cancelCount(pinned);
    expect(fixture.cancelledCounts.at(-1)).toBe(running[2].id);
    running[2].done(1);
    expect(await again).toBeNull();
    expect(moved()).toMatchObject({ counting: false, totalRows: 77 });
  });

  it("Esc on a count of another connection leaves the running query alone", async () => {
    const counts: ((total: number) => void)[] = [];
    let finish = () => {};
    const fixture: ReturnType<typeof flowFixture> = flowFixture(
      { "SELECT id FROM t": rows(2), "SELECT 2": () => new Promise((resolve) => (finish = () => resolve(rows(1)))) },
      { count: () => new Promise((done) => counts.push(done)) },
    );
    const { flow, consoleId } = fixture;
    await flow.request(consoleId, "SELECT id FROM t");
    const pinned = `${consoleId}#pin1`;
    moveExecutionState(consoleId, pinned);
    const total = flow.count(pinned);
    fixture.moveTo(2);
    const query = flow.request(consoleId, "SELECT 2");
    await vi.waitFor(() => expect(fixture.state().isExecuting).toBe(true));

    expect(flow.cancel(consoleId, consoleId)).toBe(true);
    expect(fixture.cancelledCounts).toEqual([]);
    expect(flow.cancel(consoleId, pinned)).toBe(true);
    expect(fixture.cancelledCounts).toHaveLength(1);
    counts[0](1);
    expect(await total).toBeNull();
    finish();
    await query;
  });

  it("a table tab keeps the rows it showed when a filter fails, and reports the error", async () => {
    const answers: Record<string, Answer> = { "SELECT * FROM t": rows(2) };
    const fixture = flowFixture(answers);
    expect(await fixture.flow.table(fixture.consoleId, "SELECT * FROM t")).toBeNull();
    answers["SELECT * FROM t WHERE x"] = failure("bad filter");
    expect(await fixture.flow.table(fixture.consoleId, "SELECT * FROM t WHERE x")).toBe("bad filter");
    expect(fixture.state().result?.type).toBe("resultSet");
    expect(fixture.state().resultSql).toBe("SELECT * FROM t");
    expect(fixture.state().isExecuting).toBe(false);
  });

  it("a column filter runs in the database from the first page, and paging, sorting and counting keep it", async () => {
    const filtered = rows(1) as Extract<ExecuteQueryResponse, { type: "completed" }>;
    const answers: Record<string, Answer> = { "SELECT id FROM t": rows(2) };
    const counted: (ColumnFilterRequest[] | undefined)[] = [];
    const fixture = flowFixture(answers, {
      count: async (_sql, filters) => {
        counted.push(filters);
        return 7;
      },
    });
    await fixture.flow.request(fixture.consoleId, "SELECT id FROM t");
    answers["SELECT id FROM t"] = { ...filtered, page: { ...filtered.page!, filtered: true } };
    await fixture.flow.navigate(fixture.consoleId, 100, 100);
    await fixture.flow.filter(fixture.consoleId, new Map([[0, allBut(["1", NULL_KEY])]]));
    const request = [{ name: "id", dataType: undefined, excluded: ["1", null] }];
    expect(fixture.pages.at(-1)).toEqual({ offset: 0, pageSize: 100, sort: [], filters: request });
    expect(fixture.state().totalRows).toBe(1);
    await fixture.flow.navigate(fixture.consoleId, 100, 100);
    await fixture.flow.sort(fixture.consoleId, 0, true);
    await fixture.flow.reload(fixture.consoleId);
    expect(fixture.pages.slice(-3).map((page) => page.filters)).toEqual([request, request, request]);
    expect(await fixture.flow.count(fixture.consoleId)).toBe(7);
    expect(counted).toEqual([request]);
    expect(fixture.log().at(-2)).toBe("query: SELECT COUNT(*) FROM (SELECT id FROM t) -- workspace.output.filteredSuffix");
    // Una consulta nueva arranca sin filtros.
    await fixture.flow.request(fixture.consoleId, "SELECT id FROM t");
    expect(fixture.state().columnFilters.size).toBe(0);
    expect(fixture.pages.at(-1)?.filters).toBeUndefined();
  });

  it("a filter the database cannot apply is logged and the tab filters the loaded rows from then on", async () => {
    const answers: Record<string, Answer> = { "SELECT id FROM t": rows(2) };
    const fixture = flowFixture(answers);
    await fixture.flow.request(fixture.consoleId, "SELECT id FROM t");
    answers["SELECT id FROM t"] = () => (fixture.pages.at(-1)?.filters ? failure("no such column") : rows(2));
    await fixture.flow.filter(fixture.consoleId, new Map([[0, allBut(["1"])]]));
    expect(fixture.pages.slice(-2).map((page) => page.filters?.length ?? 0)).toEqual([1, 0]);
    expect(fixture.log()).toContain('error: workspace.output.filterFailed {"error":"no such column"}');
    expect(fixture.state().result?.type).toBe("resultSet");
    expect(fixture.state().localFilters).toBe(true);
    expect(fixture.state().columnFilters.get(0)).toEqual(allBut(["1"]));
    // Lo que sigue ya no lo pide a la base: ni la pagina ni el embudo.
    const before = fixture.pages.length;
    await fixture.flow.filter(fixture.consoleId, new Map([[0, allBut(["0"])]]));
    expect(fixture.pages.length).toBe(before);
    expect(await fixture.flow.columnValues(fixture.consoleId, 0)).toBeNull();
  });

  it("a query the database cannot page (or with repeated column names) filters the loaded rows", async () => {
    const unpaged = rows(2) as Extract<ExecuteQueryResponse, { type: "completed" }>;
    const fixture = flowFixture({ "SHOW TABLES": { ...unpaged, page: { ...unpaged.page!, pageable: false } } });
    await fixture.flow.request(fixture.consoleId, "SHOW TABLES");
    await fixture.flow.filter(fixture.consoleId, new Map([[0, allBut(["1"])]]));
    expect(fixture.executed).toHaveLength(1);
    expect(fixture.state().columnFilters.size).toBe(1);
    expect(await fixture.flow.columnValues(fixture.consoleId, 0)).toBeNull();
  });

  it("the funnel values come from the whole result, with the other columns' filters", async () => {
    const asked: { filters: ColumnFilterRequest[]; column: string }[] = [];
    const fixture = flowFixture(
      {},
      {
        values: async (_sql, filters, column) => {
          asked.push({ filters, column: column.name });
          return { values: [{ value: "b", remaining: 2, rows: 3 }, { value: null, remaining: 1, rows: 1 }], truncated: false };
        },
      },
    );
    await fixture.flow.request(fixture.consoleId, "SELECT id FROM t");
    await fixture.flow.filter(fixture.consoleId, new Map([[0, allBut(["zz"])]]));
    expect(await fixture.flow.columnValues(fixture.consoleId, 0)).toEqual({ complete: true, values: [
      { key: NULL_KEY, value: null, count: 1 },
      { key: "b", value: "b", count: 2 },
      // Desmarcado pero fuera de los que vinieron: sigue en la lista.
      { key: "zz", value: "zz", count: 0 },
    ] });
    expect(asked).toEqual([{ filters: [{ name: "id", dataType: undefined, excluded: ["zz"] }], column: "id" }]);
  });

  it("what ran elsewhere is logged with its source, shows its rows and refreshes the catalog after DDL", async () => {
    const fixture = flowFixture({});
    const run = { source: "Codex", page: null, tab: () => `${fixture.consoleId}#pin7` };
    const read = (rows(1) as unknown as { result: QueryExecutionResult }).result;
    await fixture.flow.external(fixture.consoleId, { ...run, sql: "SELECT 1", result: read });
    expect(fixture.shown).toEqual([`${fixture.consoleId}#pin7`]);
    expect(executionForConsole(get(queryConsoles), `${fixture.consoleId}#pin7`).resultSql).toBe("SELECT 1");

    // Otra pagina se lee donde corrio: fuera de la sesion de la consola.
    await fixture.flow.navigate(`${fixture.consoleId}#pin7`, 100, 100);
    expect(fixture.pages.at(-1)).toMatchObject({ offset: 100, isolated: true });
    // Mirando un resultado, otro nuevo no lo quita.
    await fixture.flow.external(fixture.consoleId, { ...run, sql: "SELECT 2", result: read, tab: () => `${fixture.consoleId}#pin8` });
    expect(fixture.shown.at(-1)).toBe(`${fixture.consoleId}#pin7`);
    fixture.executed.length = 0;
    fixture.shown.length = 1;

    // Sin filas no se mueve nada de lo que el usuario mira.
    const command = { type: "command", affectedRows: 0, executionTimeMs: 1 } as const;
    await fixture.flow.external(fixture.consoleId, { ...run, sql: "CREATE TABLE a (id int)", result: command });
    expect(fixture.shown).toHaveLength(1);
    expect(fixture.refreshed).toEqual(["catalog"]);
    expect(fixture.executed).toEqual([]);
    const queries = get(executionLog)[fixture.consoleId].filter((entry) => entry.kind === "query");
    expect([queries[0], queries.at(-1)]).toMatchObject([
      { schema: "Codex core", text: "SELECT 1" },
      { schema: "Codex core", text: "CREATE TABLE a (id int)" },
    ]);
  });
});

describe("the connection of each execution", () => {
  const SQL = "SELECT id FROM t";

  it("everything asked from a result goes to the connection that gave it", async () => {
    const fixture = flowFixture({ [SQL]: rows(2) });
    const { flow, consoleId } = fixture;
    await flow.request(consoleId, SQL);
    await flow.navigate(consoleId, 100, 100);
    await flow.sort(consoleId, 0, false);
    await flow.reload(consoleId);
    await flow.clearHeaders(consoleId);
    await flow.count(consoleId);
    expect(fixture.sentTo).toEqual([1, 1, 1, 1, 1, 1]);
    expect(fixture.state().connection).toBe(1);
  });

  it("after moving to another database an old result stays readable and asks nothing", async () => {
    const fixture = flowFixture({ [SQL]: rows(2) });
    const { flow, consoleId } = fixture;
    await flow.request(consoleId, SQL);
    const before = fixture.state().result;
    fixture.moveTo(2);
    await flow.navigate(consoleId, 100, 100);
    await flow.sort(consoleId, 0, false);
    await flow.reload(consoleId);
    await flow.clearHeaders(consoleId);
    expect(await flow.count(consoleId)).toBeNull();
    expect(await flow.table(consoleId, SQL, true)).toBeUndefined();
    expect(fixture.sentTo).toEqual([1]);
    expect(fixture.errors).toHaveLength(6);
    expect(fixture.state().result).toBe(before);
    expect(fixture.state().sort).toEqual([]);
    expect(fixture.state().isExecuting).toBe(false);
    // Ejecutar de nuevo desde el editor es de la base de ahora.
    await flow.request(consoleId, SQL);
    expect(fixture.sentTo).toEqual([1, 2]);
    expect(fixture.state().connection).toBe(2);
  });

  it("a late confirmation goes to the connection that was asked, and so does a script", async () => {
    const fixture = flowFixture({ "DELETE FROM t": needsConfirmation("deleteWithoutWhere") });
    await fixture.flow.request(fixture.consoleId, "DELETE FROM t");
    fixture.moveTo(2);
    await fixture.flow.confirmPending(fixture.consoleId);
    expect(fixture.sentTo).toEqual([1, 1]);

    const script = flowFixture({}, { classify: [{ confirmation: "dropTable" }, {}] });
    await script.flow.request(script.consoleId, "DROP TABLE a; SELECT 1");
    script.moveTo(2);
    await script.flow.confirmPending(script.consoleId);
    expect(script.sentTo).toEqual([1, 1]);
  });

  it("a table tab is reopened in the current database", async () => {
    const fixture = flowFixture({ [SQL]: rows(2) });
    const id = openTableConsole("p", "core", "t");
    await fixture.flow.table(id, SQL);
    fixture.moveTo(2);
    await fixture.flow.reload(id);
    expect(fixture.sentTo).toEqual([1, 2]);
    expect(fixture.errors).toEqual([]);
  });
});
