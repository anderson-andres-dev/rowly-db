import { afterEach, describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { mysql } from "$lib/engines/mysql";
import { setCellValue, type ResultEditInfo } from "$lib/results/resultEditing";
import { createQueryConsole, executionForConsole, finishQueryExecution, moveExecutionState, openSurfaceConsole, openTableConsole, queryConsoles } from "$lib/stores/queryConsoles";
import { clearResultPendingEdits, commitResultEdits, editStateFor, redoResultEdit, resetResultEdits, resultEdits, setResultEditInfo, undoResultEdit } from "$lib/stores/resultEdits";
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
  let active: string | null = null;
  let base = 1;
  const readAgain: [string, unknown][] = [];
  const seen: any[] = [];
  const written: string[][] = [];
  const land = (key: string, sql: string, result: QueryExecutionResult) => {
    finishQueryExecution(key, sql, result, null, false, base);
    resetResultEdits(key, sql);
    setResultEditInfo(key, sql, editable, editable ? null : "join");
    data.resultReady(key);
  };
  const port: LivePort = {
    flow: () => ({
      external: async (key, run) => land(key, run.sql, run.result),
      table: async (key, sql, _isolated, connection) => {
        readAgain.push([sql, connection]);
        if (stepError === null) await data.leaving(key, resultSet());
        if (stepError === null) land(key, sql, resultSet());
        return stepError;
      },
    }),
    engine: () => mysql,
    connection: () => base,
    read: async (sql, limit) => (reads.push({ sql, limit }), answer(sql)),
    activeTab: () => active,
    openTab: (title) => openSurfaceConsole(profile, title, "data", true),
    focusTab: () => {},
    tableSql: (key) => executionForConsole(get(queryConsoles), key).resultSql ?? "SELECT * FROM usuarios",
    nameOf: () => "usuarios",
    rewritten: (key, from, to) => void written.push([key, from, to]),
    selectedRows: () => selected,
    reveal: async (_key, range) => void revealed.push(range),
    leave: async (_key, change) => void seen.push({ leave: change }),
    enter: (_key, change) => void seen.push({ enter: change }),
    showColumn: () => {},
    play: (_key, played) => void seen.push({ play: played }),
  };
  const data = createLiveData(port);
  live = data;
  const signal = new AbortController().signal;
  const show = (sql: string, label: string, tabId: string | null = null, after: number | null = null, result = response()) =>
    data.show({ sql, label, tabId, newTab: false, after, response: result }, "claude");
  return {
    readAgain, moveTo: (connection: number) => (base = connection),
    data, seen, written, land, reads, revealed, activate: (id: string | null) => (active = id), selected, signal, show, profile,
    editable: (info: ResultEditInfo | null) => (editable = info),
    failStep: (error: string | null) => (stepError = error),
    pending: (key: string) => editStateFor(get(resultEdits), key).edits,
    labels: (key: string) => data.of(key).steps.map(({ label }) => label),
  };
}

describe("el resultado de una consola", () => {
  const SQL = "SELECT * FROM usuarios";
  const consoleWith = (sql = SQL) => {
    const fixture = setup();
    const id = createQueryConsole(fixture.profile);
    fixture.land(id, sql, resultSet());
    return { ...fixture, id };
  };

  it("sin filas no hay sobre que trabajar", async () => {
    const { data, signal, profile } = setup();
    await expect(data.mark(createQueryConsole(profile), "edad > 30", "mayores", signal)).rejects.toMatchObject({ code: "not_a_grid" });
  });

  it("se afina en su lugar, y la sentencia cambia con el y vuelve con el primer paso", async () => {
    const { data, id, show, labels, written, activate } = consoleWith();
    activate(id);
    const mayores = `${SQL} WHERE edad > 30`;
    expect(await show(mayores, "mayores")).toEqual({ tabId: id, step: 1 });
    expect(labels(id)).toEqual(["usuarios", "mayores"]);
    await data.goTo(id, 0);
    expect(written).toEqual([[id, SQL, mayores], [id, mayores, SQL]]);
    expect(labels(id)).toHaveLength(2);
  });

  it("cada paso se vuelve a leer en la conexion donde se leyo", async () => {
    const { data, id, show, moveTo, readAgain } = consoleWith();
    await show(`${SQL} WHERE edad > 30`, "mayores", id);
    moveTo(2);
    await show(`${SQL} WHERE edad > 40`, "mas", id);
    for (const step of [0, 1, 2]) await data.goTo(id, step);
    expect(readAgain.map(([, connection]) => connection)).toEqual([1, 1, 2]);
  });

  it("propone sobre sus filas; otra consulta del usuario empieza de cero", async () => {
    const { data, id, signal, pending, show, land } = consoleWith();
    await show(`${SQL} WHERE edad > 30`, "mayores", id);
    await data.propose(id, "claude", { where: "edad > 30", set: [{ column: "nombre", value: "X" }] }, signal);
    expect([pending(id).updates.size, data.proposed(id)]).toEqual([2, "claude"]);
    clearResultPendingEdits(id);
    land(id, "SELECT * FROM otra", resultSet());
    expect(data.of(id).steps).toEqual([]);
  });

  it("al fijarlo, sus pasos van con el", async () => {
    const { data, id, show, labels } = consoleWith();
    await show(`${SQL} WHERE edad > 30`, "mayores", id);
    const key = `${id}#pin1`;
    data.renamed(id, key);
    moveExecutionState(id, key);
    expect([labels(id), labels(key)]).toEqual([[], ["usuarios", "mayores"]]);
  });
});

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
    // El agente no sabe que el usuario volvio: se le dice antes de cambiar nada.
    await expect(show("SELECT * FROM usuarios JOIN f WHERE anio", "este año", tabId)).rejects.toMatchObject({ code: "grid_moved", details: { step: "con facturas" } });
    await show("SELECT * FROM usuarios JOIN f WHERE anio", "este año", tabId);
    expect(labels(tabId)).toEqual(["usuarios", "con facturas", "este año"]);
    await show("SELECT * FROM usuarios WHERE id = 1", "Ana", tabId, 0);
    expect(labels(tabId)).toEqual(["usuarios", "Ana"]);
  });

  it("la tabla abierta se transforma en su misma pestaña, y otra se abre solo si se pide", async () => {
    const { show, labels, profile, activate, data } = setup();
    const table = openTableConsole(profile, "s", "usuarios");
    activate(table);
    const { tabId } = await show("SELECT * FROM usuarios WHERE edad > 20", "mayores");
    expect(tabId).toBe(table);
    expect(get(queryConsoles).consoles.find(({ id }) => id === table)).toMatchObject({ table: null, surface: "data", origin: { name: "usuarios" } });
    const apart = await data.show({ sql: "SELECT 1", label: "x", tabId: null, newTab: true, after: null, response: response() }, "claude");
    expect(apart.tabId).not.toBe(table);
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

  it("lo que cambia se muestra: primero sale lo que ya no esta, luego entra lo nuevo", async () => {
    const { show, data, seen } = setup();
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    expect(seen).toEqual([]);
    const next = response(resultSet([["2", "34", "7"], ["3", "52", "0"]], ["id", "edad", "facturas"]));
    expect(await show("SELECT con facturas", "con facturas", tabId, null, next)).toMatchObject({ newColumns: ["facturas"] });
    expect(seen.map((item) => Object.keys(item)[0])).toEqual(["leave", "enter"]);
    expect(seen[1].enter).toEqual({ addedColumns: [2], addedRows: [], changedCells: [], removedColumns: [1], removedRows: [0], rowFrom: [1, 2], colFrom: [0, 2, -1], renamedColumns: [], partial: false });
    expect(data.of(tabId).change).toMatchObject({ names: ["facturas"], rows: [3, 2] });
    await data.goTo(tabId, 0);
    expect(data.of(tabId).change).toMatchObject({ names: [], rows: [2, 3] });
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
    expect(await data.propose(tabId, "claude", { where: "edad > 20", set, delete: false }, signal)).toEqual({ changed: 1, unchanged: 1, pending: 1, missing: [] });
    expect(reads[0]).toMatchObject({ limit: MAX_PROPOSED, sql: expect.stringContaining("edad + 1") });
    expect([...pending(tabId).updates.get(1)!]).toEqual([[2, { kind: "text", value: "35" }], [1, { kind: "text", value: "Eva" }]]);
    expect(data.proposed(tabId)).toBe("claude");
    undoResultEdit(tabId);
    expect([pending(tabId).updates.size, data.proposed(tabId)]).toEqual([0, null]);
  });

  it("cada llamada se suma al mismo borrador, y el agente solo retira lo suyo", async () => {
    const { show, data, pending, selected, reads, seen, signal } = setup(() => ({ rows: [["2"]], truncated: false }));
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    const rename = () => data.propose(tabId, "claude", { where: "id = 2", set: [{ column: "nombre", value: "X" }] }, signal);
    await rename();
    expect(seen.at(-1)).toEqual({ play: { cells: [{ row: 1, col: 1 }], inserted: [], deleted: [] } });
    selected.push(1);
    await data.propose(tabId, "claude", { rows: "selected", delete: true }, signal);
    expect(reads.at(-1)!.sql).toMatch(/id`? = '?2/);
    expect([...pending(tabId).deleted]).toEqual([1]);
    data.withdraw(tabId);
    expect(pending(tabId).deleted.size).toBe(0);

    // Sobre algo del usuario: se suma, y solo puede quitar lo suyo.
    commitResultEdits(tabId, { updates: new Map(), deleted: new Set([0]), inserted: [] }, null);
    expect(() => data.withdraw(tabId)).toThrow(expect.objectContaining({ code: "nothing_to_discard" }));
    await rename();
    expect([[...pending(tabId).deleted], pending(tabId).updates.size, data.proposed(tabId)]).toEqual([[0], 1, "claude"]);
    // Quita lo suyo, y lo del usuario se queda.
    data.withdraw(tabId);
    expect([[...pending(tabId).deleted], pending(tabId).updates.size, data.proposed(tabId)]).toEqual([[0], 0, null]);
  });

  it("agrega una fila, dice que falta y despues la completa", async () => {
    const { show, data, pending, seen, editable, signal } = setup();
    editable({ ...INFO, columns: [{ ...INFO.columns[0]!, defaultValue: "auto" }, { ...INFO.columns[1]!, nullable: false }, INFO.columns[2]] });
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    expect(await data.propose(tabId, "claude", { insert: [{ edad: 20 }] }, signal)).toMatchObject({ changed: 1, pending: 1, missing: ["nombre"] });
    expect(seen.at(-1)).toEqual({ play: { cells: [{ row: 3, col: 2 }], inserted: [3], deleted: [] } });
    expect(await data.propose(tabId, "claude", { rows: "new", set: [{ column: "nombre", value: "Sol" }] }, signal)).toMatchObject({ missing: [] });
    expect(pending(tabId).inserted).toEqual([[{ kind: "default" }, { kind: "text", value: "Sol" }, { kind: "text", value: "20" }]]);
    await expect(data.propose(tabId, "claude", { rows: "new", newRow: 2, delete: true }, signal)).rejects.toMatchObject({ code: "no_rows" });
    await data.propose(tabId, "claude", { rows: "new", newRow: 1, delete: true }, signal);
    expect(pending(tabId).inserted).toHaveLength(0);
  });

  it("el agente se entera de lo que decide el usuario, y no lo retiene si le escribe", async () => {
    const { show, data, revealed, signal } = setup(() => ({ rows: [["2"]], truncated: false }));
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    const propose = () => data.propose(tabId, "claude", { where: "id = 2", set: [{ column: "nombre", value: "X" }] }, signal);
    await propose();
    const open = data.decision(tabId, performance.now(), signal);
    data.typing();
    expect(await open).toEqual({ status: "open" });
    // Escribio mientras se armaba el borrador: no se espera.
    expect(await data.decision(tabId, 0, signal)).toEqual({ status: "open" });

    const saved = data.decision(tabId, performance.now(), signal);
    data.applied(tabId, 1);
    clearResultPendingEdits(tabId);
    // La recarga de despues vuelve a la fila que se guardo.
    data.resultReady(tabId);
    expect(revealed.at(-1)).toMatchObject({ minRow: 1, maxRow: 1 });
    expect([await saved, data.of(tabId).decided]).toEqual([{ status: "applied", rows: 1, retouched: 0 }, "applied"]);

    await propose();
    const dropped = data.decision(tabId, performance.now(), signal);
    undoResultEdit(tabId);
    expect([await dropped, data.of(tabId).decided]).toEqual([{ status: "discarded" }, "discarded"]);
  });

  it("rehacer un borrador deshecho sigue siendo del agente, y se revisa igual", async () => {
    const { data, show, signal, pending } = setup();
    const { tabId } = await show("SELECT * FROM usuarios", "usuarios");
    await data.propose(tabId, "claude", { where: "edad > 30", set: [{ column: "nombre", value: "X" }] }, signal);
    undoResultEdit(tabId);
    expect(data.proposed(tabId)).toBe(null);
    redoResultEdit(tabId);
    expect([data.proposed(tabId), data.shared(tabId), data.of(tabId).decided]).toEqual(["claude", false, null]);
    // Y con un cambio del usuario encima, tambien al ir y volver.
    commitResultEdits(tabId, setCellValue(pending(tabId), ROWS, 1, 1, { kind: "text", value: "Y" }), null);
    undoResultEdit(tabId);
    expect(data.shared(tabId)).toBe(false);
    redoResultEdit(tabId);
    expect(data.shared(tabId)).toBe(true);
    // Ir y volver mientras el agente espera no cuenta como un descarte.
    const waiting = data.decision(tabId, performance.now(), signal);
    undoResultEdit(tabId);
    undoResultEdit(tabId);
    redoResultEdit(tabId);
    redoResultEdit(tabId);
    data.applied(tabId, 2);
    expect(await waiting).toEqual({ status: "applied", rows: 2, retouched: 1 });
    expect(data.of(tabId).saved).toEqual({ rows: 2, retouched: 1 });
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
