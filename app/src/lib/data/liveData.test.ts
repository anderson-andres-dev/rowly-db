import { afterEach, describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { mysql } from "$lib/engines/mysql";
import type { ResultEditInfo } from "$lib/results/resultEditing";
import { executionForConsole, finishQueryExecution, openSurfaceConsole, openTableConsole, queryConsoles } from "$lib/stores/queryConsoles";
import { commitResultEdits, editStateFor, resetResultEdits, resultEdits, setResultEditInfo, undoResultEdit } from "$lib/stores/resultEdits";
import type { ExecuteQueryResponse, QueryExecutionResult, QueryRow } from "$lib/types";
import { MAX_PROPOSED, createLiveData, type LiveData, type LivePort, type Rows } from "./liveData";

const ROWS: QueryRow[] = [["1", "Ana", "19"], ["2", "Luis", "34"], ["3", "Eva", "52"]];
const column = (name: string, dataType: string, isPrimaryKey = false) => ({ name, dataType, nullable: true, isPrimaryKey, defaultValue: null, generated: false });
const INFO: ResultEditInfo = {
  target: { schema: "s", table: "usuarios" },
  columns: [column("id", "int", true), column("nombre", "varchar(20)"), column("edad", "int")],
  keyColumns: ["id"],
};
const resultSet = (rows: QueryRow[] = ROWS, names = ["id", "nombre", "edad"]) =>
  ({ type: "resultSet", columns: names.map((name) => ({ name, type: "" })), rows, truncated: false, executionTimeMs: 1 }) as unknown as QueryExecutionResult;
const response = (result = resultSet()) => ({ type: "completed", result }) as ExecuteQueryResponse;

let live: LiveData | null = null;
afterEach(() => (live?.destroy(), (live = null)));
let counter = 0;

function setup(answer: (sql: string) => Rows | Promise<Rows> = () => ({ rows: [["2"], ["3"]], truncated: false })) {
  const profile = `perfil-${++counter}`;
  const reads: { sql: string; limit: number }[] = [];
  const revealed: unknown[] = [];
  const selected: number[] = [];
  let editable: ResultEditInfo | null = INFO;
  let stepError: string | null = null;
  const land = (key: string, sql: string, result: QueryExecutionResult) => {
    finishQueryExecution(key, sql, result);
    resetResultEdits(key, sql);
    setResultEditInfo(key, sql, editable, editable ? null : "join");
    data.resultReady(key);
  };
  const port: LivePort = {
    flow: () => ({
      external: async (key, run) => land(key, run.sql, run.result),
      table: async (key, sql) => {
        if (stepError === null) land(key, sql, resultSet());
        return stepError;
      },
    }),
    engine: () => mysql,
    read: async (sql, limit) => (reads.push({ sql, limit }), answer(sql)),
    openTab: (title) => openSurfaceConsole(profile, title, "data", true),
    focusTab: () => {},
    tableSql: () => "SELECT * FROM usuarios",
    selectedRows: () => selected,
    reveal: (_key, range) => revealed.push(range),
  };
  const data = createLiveData(port);
  live = data;
  const signal = new AbortController().signal;
  const show = (sql: string, label: string, tabId: string | null = null, after: number | null = null, result = response()) =>
    data.show({ sql, label, tabId, after, response: result }, "claude");
  return {
    data, reads, revealed, selected, signal, show, profile,
    editable: (info: ResultEditInfo | null) => (editable = info),
    failStep: (error: string | null) => (stepError = error),
    pending: (key: string) => editStateFor(get(resultEdits), key).edits,
    labels: (key: string) => data.of(key).steps.map(({ label }) => label),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("pasos de una pestaña de datos", () => {
  it("afinar sigue en la misma pestaña; desde un paso anterior, lo que habia despues se cambia", async () => {
    const { show, labels, data } = setup();
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    expect(await show("SELECT * FROM usuarios JOIN f", "con facturas", tabId)).toEqual({ tabId, step: 1 });
    await show("SELECT * FROM usuarios JOIN f WHERE mes", "este mes", tabId);
    expect(labels(tabId)).toEqual(["usuarios", "con facturas", "este mes"]);
    await data.goTo(tabId, 1);
    expect([data.of(tabId).at, labels(tabId).length]).toEqual([1, 3]);
    await show("SELECT * FROM usuarios JOIN f WHERE anio", "este año", tabId);
    expect(labels(tabId)).toEqual(["usuarios", "con facturas", "este año"]);
    await show("SELECT * FROM usuarios WHERE id = 1", "Ana", tabId, 0);
    expect(labels(tabId)).toEqual(["usuarios", "Ana"]);
  });

  it("desde una tabla abre otra pestaña con la tabla como primer paso", async () => {
    const { show, labels, profile } = setup();
    const table = openTableConsole(profile, "s", "usuarios");
    const { tabId } = await show("SELECT * FROM usuarios WHERE edad > 20", "mayores", table);
    expect(tabId).not.toBe(table);
    expect(labels(tabId)).toEqual(["usuarios", "mayores"]);
  });

  it("volver a un paso que ahora falla deja la grilla y el paso como estaban", async () => {
    const { show, data, failStep } = setup();
    const { tabId } = await show("SELECT 1", "uno");
    await show("SELECT 2", "dos", tabId);
    failStep("sin conexión");
    expect(await data.goTo(tabId, 0)).toBe("sin conexión");
    expect(data.of(tabId).at).toBe(1);
    expect(executionForConsole(get(queryConsoles), tabId).resultSql).toBe("SELECT 2");
  });

  it("no pisa cambios sin aplicar ni acepta columnas repetidas", async () => {
    const { show, data } = setup();
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    await expect(show("SELECT a.id, b.ID", "x", tabId, null, response(resultSet([["1", "1"]], ["id", "ID"])))).rejects.toMatchObject({ code: "repeated_columns", details: { columns: ["ID"] } });
    commitResultEdits(tabId, { updates: new Map([[0, new Map([[1, { kind: "text", value: "X" }]])]]), deleted: new Set(), inserted: [] }, null);
    await expect(show("SELECT 2", "dos", tabId)).rejects.toMatchObject({ code: "pending_changes" });
    expect(data.of(tabId).steps).toHaveLength(1);
  });
});

describe("resaltar filas", () => {
  it("marca las que cumplen, cuenta las que no se ven y va a la primera", async () => {
    const { show, data, reads, revealed, signal } = setup(() => ({ rows: [["2"], ["3"], ["80"]], truncated: false }));
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    expect(await data.mark(tabId, "edad > 20", "mayores de 20", signal)).toEqual({ matches: 3, inSight: 2 });
    expect([...data.of(tabId).mark!.rows]).toEqual([1, 2]);
    expect(reads[0].sql).toContain("edad > 20");
    expect(revealed).toEqual([{ minRow: 1, maxRow: 1, minCol: 0, maxCol: 2 }]);
    data.unmark(tabId);
    expect(data.of(tabId).mark).toBeNull();
  });

  it("con otras filas en la grilla se vuelve a evaluar, y sobra si ya son todas", async () => {
    let matches: QueryRow[] = [["2"], ["3"]];
    const { show, data, signal } = setup(() => ({ rows: matches, truncated: false }));
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    await data.mark(tabId, "edad > 20", "mayores", signal);
    matches = [["1"]];
    await show("SELECT * FROM usuarios ORDER BY edad", "por edad", tabId);
    await settle();
    expect([...data.of(tabId).mark!.rows]).toEqual([0]);
    matches = [["1"], ["2"], ["3"]];
    await show("SELECT * FROM usuarios WHERE edad > 1", "solo esos", tabId);
    await settle();
    expect(data.of(tabId).mark).toBeNull();
  });

  it("una respuesta que llega tarde no marca filas de otra consulta", async () => {
    let release = (_: Rows) => {};
    const { show, data, signal } = setup(() => new Promise<Rows>((resolve) => (release = resolve)));
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    const marking = data.mark(tabId, "edad > 20", "mayores", signal);
    const late = release;
    await show("SELECT * FROM otra", "otra", tabId);
    late({ rows: [["2"]], truncated: false });
    await expect(marking).rejects.toMatchObject({ code: expect.stringMatching(/cancelled|conflict/) });
    expect(data.of(tabId).mark).toBeNull();
  });
});

describe("cambios propuestos", () => {
  it("quedan en la grilla como un borrador que se deshace de una vez, sin escribir nada", async () => {
    const { show, data, pending, reads, signal } = setup(() => ({ rows: [["2", "35"], ["3", "52"]], truncated: false }));
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    const set = [{ column: "EDAD", expression: "edad + 1" }, { column: "nombre", value: "Eva" }];
    // La fila 3 ya tenia esos valores.
    expect(await data.propose(tabId, "claude", { where: "edad > 20", set, delete: false }, signal)).toEqual({ rows: 1, unchanged: 1 });
    expect(reads[0]).toMatchObject({ limit: MAX_PROPOSED, sql: expect.stringContaining("edad + 1") });
    expect([...pending(tabId).updates.get(1)!]).toEqual([[2, { kind: "text", value: "35" }], [1, { kind: "text", value: "Eva" }]]);
    expect(data.proposed(tabId)).toBe("claude");
    undoResultEdit(tabId);
    expect([pending(tabId).updates.size, data.proposed(tabId)]).toEqual([0, null]);
  });

  it("otra propuesta reemplaza la anterior, y descartar solo quita la suya", async () => {
    const { show, data, pending, selected, reads, signal } = setup(() => ({ rows: [["2"]], truncated: false }));
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    await data.propose(tabId, "claude", { where: "id = 2", set: [{ column: "nombre", value: "X" }], delete: false }, signal);
    selected.push(1);
    await data.propose(tabId, "claude", { rows: "selected", set: [], delete: true }, signal);
    expect(reads.at(-1)!.sql).toMatch(/id`? = '?2/);
    expect([pending(tabId).updates.size, [...pending(tabId).deleted]]).toEqual([0, [1]]);
    data.withdraw(tabId);
    expect(pending(tabId).deleted.size).toBe(0);
    commitResultEdits(tabId, { updates: new Map(), deleted: new Set([0]), inserted: [] }, null);
    expect(() => data.withdraw(tabId)).toThrow(expect.objectContaining({ code: "nothing_to_discard" }));
    await expect(data.propose(tabId, "claude", { where: "id = 2", set: [], delete: true }, signal)).rejects.toMatchObject({ code: "pending_changes" });
    expect([...pending(tabId).deleted]).toEqual([0]);
  });

  it("lo que el usuario retoco ya no lo toca el agente, y sigue siendo una propuesta", async () => {
    const { show, data, pending, signal } = setup(() => ({ rows: [["2"]], truncated: false }));
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    const propose = () => data.propose(tabId, "claude", { where: "id = 2", set: [{ column: "nombre", value: "X" }], delete: false }, signal);
    await propose();
    commitResultEdits(tabId, { ...pending(tabId), deleted: new Set([0]) }, null);
    await expect(propose()).rejects.toMatchObject({ code: "pending_changes" });
    expect(() => data.withdraw(tabId)).toThrow(expect.objectContaining({ code: "pending_changes" }));
    expect([[...pending(tabId).deleted], data.proposed(tabId)]).toEqual([[0], "claude"]);
  });

  it("no deja a medias lo que no se puede ver entero", async () => {
    let answer: Rows = { rows: [["2"], ["80"]], truncated: false };
    const { show, data, pending, editable, signal } = setup(() => answer);
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    const propose = (set = [{ column: "edad", value: 1 as number | string }]) => data.propose(tabId, "claude", { where: "x", set, delete: false }, signal);
    await expect(propose()).rejects.toMatchObject({ code: "rows_not_loaded", details: { matches: 2, inGrid: 1 } });
    answer = { rows: [["2"]], truncated: true };
    await expect(propose()).rejects.toMatchObject({ code: "too_many" });
    answer = { rows: [], truncated: false };
    await expect(propose()).rejects.toMatchObject({ code: "no_rows" });
    answer = { rows: [["2"]], truncated: false };
    await expect(propose([{ column: "edad", value: "vieja" }])).rejects.toMatchObject({ code: "invalid_value", details: { columns: ["edad"] } });
    await expect(propose([{ column: "saldo", value: 1 }])).rejects.toMatchObject({ code: "not_editable" });
    await expect(propose([{ column: "edad", value: 34 }])).rejects.toMatchObject({ code: "no_change" });
    await expect(data.propose(tabId, "claude", { rows: "marked", set: [], delete: true }, signal)).rejects.toMatchObject({ code: "no_rows" });
    expect(pending(tabId).updates.size).toBe(0);
    editable(null);
    await show("SELECT * FROM usuarios JOIN f", "con facturas", tabId);
    await expect(propose()).rejects.toMatchObject({ code: "not_editable", details: { reason: "join" } });
  });
});
