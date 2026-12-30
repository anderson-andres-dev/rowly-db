import { describe, expect, it, vi } from "vitest";
import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import type { Dataset } from "./data";
import { reportContent, rowsOf } from "./fixtures";
import { Interrupted, PENDING_MS, ReadFailed, createSurfaces, findingOf, isEmpty, type BoundValue, type DatasetFailure } from "./surfaces";
import { readDefinition } from "./validate";

const clients = (total: string) => rowsOf(["name", "total"], ["Ana", total], ["Luz", "5"]);
const offline: DatasetFailure = { message: "sin red", offline: true, agent: { code: "sql_error", message: "x" } };

function setup() {
  // Lo que contesta la base: por mes, o lo que se le diga.
  const answers = new Map<string, Dataset | DatasetFailure | Promise<Dataset>>();
  const read = vi.fn(async (sql: string, params: Record<string, BoundValue>, _signal: AbortSignal): Promise<Dataset | DatasetFailure> => {
    if (sql.includes("monthly")) return rowsOf(["month", "total"], ["2025-12", "90"], ["2026-01", "100"]);
    if (sql.includes("customers")) return rowsOf(["city"], ["Quito"], ["Lima"]);
    const from = params.month_from as { value: string };
    return answers.get(from.value.slice(0, 7)) ?? clients("100");
  });
  const connection = { id: 1 };
  const count = vi.fn(async (_sql: string, _params: Record<string, BoundValue>, _signal: AbortSignal): Promise<number | null> => 1240);
  const tabs = { open: vi.fn(() => "s1"), close: vi.fn(), rename: vi.fn() };
  const surfaces = createSurfaces({ connect: () => ({ source: connection.id, read, count }), lexical: () => STANDARD_LEXICAL }, tabs, () => 1000);
  return { answers, connection, count, read, tabs, surfaces, create: () => surfaces.create(readDefinition("report", reportContent(), STANDARD_LEXICAL)), now: () => surfaces.find("s1")! };
}
const months = (read: ReturnType<typeof setup>["read"]) =>
  read.mock.calls.flatMap(([sql, params]) => (sql.includes("pay") ? [(params.month_from as { value: string }).value.slice(0, 7)] : []));

describe("crear", () => {
  it("lee cada dataset con sus parametros y el mes anterior de la cifra", async () => {
    const { create, read, now } = setup();
    await create();
    expect(read.mock.calls.find(([sql]) => sql.includes("pay"))![1]).toEqual({
      month_from: { type: "date", value: "2026-01-01" }, month_to: { type: "date", value: "2026-02-01" }, city: { type: "null" },
    });
    expect(months(read).sort()).toEqual(["2025-12", "2026-01"]);
    expect(now()).toMatchObject({ busy: null, revision: 1, at: 1000, values: { month: "2026-01", city: null } });
  });

  it("si una lectura falla no queda pestaña", async () => {
    const { create, answers, tabs, surfaces } = setup();
    answers.set("2026-01", offline);
    await expect(create()).rejects.toBeInstanceOf(ReadFailed);
    expect(tabs.close).toHaveBeenCalledWith("s1");
    expect(surfaces.find("s1")).toBeUndefined();
  });

  it("sin el mes anterior solo falta la variacion", async () => {
    const { create, answers, now } = setup();
    answers.set("2025-12", offline);
    await create();
    expect(now().previous).toEqual({});
  });

  it("detenerla cancela las lecturas y cierra la pestaña", async () => {
    const { create, answers, surfaces, read, tabs } = setup();
    answers.set("2026-01", new Promise(() => {}));
    const creating = create();
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    // La lectura nunca contesta: se sigue sin esperarla.
    answers.clear();
    surfaces.cancel("s1");
    expect(read.mock.calls[0][2].aborted).toBe(true);
    void creating.catch(() => {});
    surfaces.forget("s1");
    expect(surfaces.find("s1")).toBeUndefined();
    expect(tabs.open).toHaveBeenCalledOnce();
  });
});

describe("cuantas filas hay en lo que llego cortado", () => {
  const cut = (): Dataset => ({ ...clients("100"), truncated: true });

  it("se ve sin esperar la cuenta, y la cuenta no cambia los datos dibujados", async () => {
    const { create, answers, count, now, surfaces } = setup();
    const data = cut();
    answers.set("2026-01", data);
    let answer!: (total: number) => void;
    count.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await create();
    expect(now().busy).toBeNull();
    expect(now().data.clients.total).toBeNull();
    const before = now();
    answer(1240);
    await surfaces.counted("s1");
    expect(now()).not.toBe(before);
    expect(now().data.clients).toBe(data);
    expect(now().data.clients.total).toBe(1240);
    expect(count).toHaveBeenCalledOnce();
    expect(count.mock.calls[0][1]).toMatchObject({ month_from: { value: "2026-01-01" } });
  });

  it("si no se pudo contar no se insiste con cada cambio", async () => {
    const { create, answers, count, surfaces } = setup();
    answers.set("2026-01", cut());
    count.mockResolvedValue(null);
    await create();
    await surfaces.counted("s1");
    await surfaces.update("s1", [{ op: "setTitle", title: "Caja" }]);
    await surfaces.counted("s1");
    expect(count).toHaveBeenCalledOnce();
  });

  it("deshacer retoma la cuenta que se corto al pedir otros datos", async () => {
    const { create, answers, count, now, surfaces } = setup();
    answers.set("2026-01", cut());
    count.mockImplementationOnce(() => new Promise(() => {}));
    await create();
    await surfaces.setValues("s1", { values: { month: "2026-02" } });
    surfaces.undo("s1");
    await surfaces.counted("s1");
    expect(now().data.clients.total).toBe(1240);
  });

  it("quien la espera puede dejarlo sin cortarla", async () => {
    const { create, answers, count, surfaces } = setup();
    answers.set("2026-01", cut());
    count.mockImplementation(() => new Promise(() => {}));
    await create();
    const waiting = new AbortController();
    const left = surfaces.counted("s1", waiting.signal);
    waiting.abort();
    await left;
    await surfaces.counted("s1", waiting.signal);
    expect(count.mock.calls[0][2].aborted).toBe(false);
  });

  it("cerrarla o pedir otros datos cancela la cuenta", async () => {
    const { create, answers, count, surfaces } = setup();
    answers.set("2026-01", cut());
    count.mockImplementation(() => new Promise(() => {}));
    await create();
    await surfaces.setValues("s1", { values: { month: "2026-02" } });
    expect(count.mock.calls[0][2].aborted).toBe(true);
    await surfaces.setValues("s1", { values: { month: "2026-01" } });
    surfaces.forget("s1");
    expect(count.mock.calls.at(-1)![2].aborted).toBe(true);
  });
});

describe("dibujar una pieza de otra forma", () => {
  it("no consulta, conserva los datos y se puede deshacer", async () => {
    const { create, surfaces, read, now } = setup();
    await create();
    const [reads, before] = [read.mock.calls.length, now()];
    surfaces.redraw("s1", { id: "rank", type: "chart", kind: "donut", label: "Clientes", dataset: "clients", fields: { category: "name", value: "total" } });
    expect(now().definition.nodes.map((node) => node.type)).toEqual(["metric", "lineChart", "chart"]);
    expect(now().revision).toBe(before.revision + 1);
    expect(now().data).toBe(before.data);
    expect(read).toHaveBeenCalledTimes(reads);
    surfaces.undo("s1");
    expect(now().definition).toEqual(before.definition);
  });
});

describe("la conclusion", () => {
  const concluded = (surfaces: ReturnType<typeof setup>["surfaces"]) => surfaces.create(readDefinition("report", { ...reportContent(), finding: "Ana paga casi todo." }, STANDARD_LEXICAL));

  it("solo se ve con los valores con que se escribio", async () => {
    const { surfaces, now } = setup();
    await concluded(surfaces);
    expect(findingOf(now())).toEqual({ text: "Ana paga casi todo.", since: null });
    await surfaces.setValues("s1", { values: { month: "2026-02" } });
    expect(findingOf(now())).toBeNull();
    await surfaces.setValues("s1", { values: { month: "2026-01" } });
    expect(findingOf(now())?.text).toBe("Ana paga casi todo.");
  });

  it("leida otro dia, dice de cuando es", async () => {
    const { surfaces, now } = setup();
    await concluded(surfaces);
    expect(findingOf({ ...now(), at: 1000 + 3 * 86_400_000 })?.since?.getTime()).toBe(1000);
  });

  it("si cambian los datos se va, y puede reescribirse", async () => {
    const { surfaces, now } = setup();
    await concluded(surfaces);
    const dataset = { id: "months", sql: "SELECT month, total FROM monthly WHERE total > 0" };
    await surfaces.update("s1", [{ op: "putDataset", dataset }]);
    expect(now().definition).not.toHaveProperty("finding");
    await surfaces.update("s1", [{ op: "setText", finding: "Enero cierra en 100.", notes: "Sin anuladas." }]);
    expect(findingOf(now())?.text).toBe("Enero cierra en 100.");
    // Un cambio que no toca los datos la conserva.
    await surfaces.update("s1", [{ op: "setTitle", title: "Caja" }]);
    expect(findingOf(now())?.text).toBe("Enero cierra en 100.");
  });

  it("repetida con otro filtro, sigue hablando del que tenia", async () => {
    const { surfaces, now } = setup();
    await concluded(surfaces);
    await surfaces.setValues("s1", { values: { month: "2026-02" } });
    await surfaces.update("s1", [{ op: "putDataset", dataset: { id: "extra", sql: "SELECT month, total FROM monthly" } }, { op: "setText", finding: "Ana paga casi todo." }]).catch(() => {});
    expect(findingOf(now())).toBeNull();
    await surfaces.setValues("s1", { values: { month: "2026-01" } });
    expect(findingOf(now())?.text).toBe("Ana paga casi todo.");
  });

  it("dice que pieza es nueva, para llevar alli la vista", async () => {
    const { surfaces, now } = setup();
    await concluded(surfaces);
    await surfaces.update("s1", [
      { op: "putNode", node: { id: "rank", type: "barList", label: "Deudores", dataset: "clients", category: "name", value: "total" } },
      { op: "putNode", node: { id: "extra", type: "figures", label: "Cifras", items: [{ label: "Meses", dataset: "months", aggregate: "count" }] } },
    ]);
    expect(now().added).toBe("extra");
  });
});

describe("una sola conexion", () => {
  it("cada carga lee entera de la misma, y otra conexion no reutiliza lo leido", async () => {
    const { create, surfaces, read, answers, connection, now } = setup();
    await create();
    expect(now().source).toBe(1);
    read.mockClear();
    connection.id = 2;
    answers.set("2026-02", clients("200"));
    await surfaces.setValues("s1", { values: { month: "2026-02" } });
    // Tambien la tendencia y las ciudades, que no dependen del mes.
    expect(read.mock.calls.some(([sql]) => sql.includes("monthly"))).toBe(true);
    expect(read.mock.calls.some(([sql]) => sql.includes("customers"))).toBe(true);
    expect(now().source).toBe(2);
  });
});

it("detenerla mientras se prepara el dibujo tampoco deja pestaña", async () => {
  const { surfaces, tabs } = setup();
  const creating = surfaces.create(readDefinition("report", reportContent(), STANDARD_LEXICAL), { prepare: () => new Promise(() => {}) });
  await vi.waitFor(() => expect(surfaces.find("s1")!.busy!.drawing).toBe(true));
  surfaces.cancel("s1");
  await expect(creating).rejects.toBeInstanceOf(Interrupted);
  expect(tabs.close).toHaveBeenCalledWith("s1");
});

it("el cambio del usuario no arrastra lo que pedia el agente", async () => {
  const { create, surfaces, now } = setup();
  await create();
  const agent = surfaces.update("s1", [{ op: "setParameters", values: { month: "2026-02" } }]);
  const user = surfaces.setValues("s1", { values: { city: "Lima" } });
  await expect(agent).rejects.toBeInstanceOf(Interrupted);
  await user;
  expect(now()).toMatchObject({ values: { month: "2026-01", city: "Lima" }, revision: 1 });
});

describe("cambiar un parametro", () => {
  it("vuelve a leer solo lo que depende de el y deja ver lo anterior mientras", async () => {
    const { create, surfaces, read, answers, now } = setup();
    await create();
    read.mockClear();
    answers.set("2026-02", clients("200"));
    const changing = surfaces.setValues("s1", { values: { month: "2026-02" } });
    expect(now()).toMatchObject({ values: { month: "2026-01" }, busy: { nodes: ["paid", "rank"], values: { month: "2026-02" } } });
    await changing;
    expect(now()).toMatchObject({ values: { month: "2026-02", city: null }, busy: null, revision: 1 });
    expect(read.mock.calls.every(([sql]) => sql.includes("pay"))).toBe(true);
    expect(now().data.clients.rows[0][1]).toBe("200");
  });

  it("si falla queda lo que habia, con su aviso, y reintentar pide lo mismo", async () => {
    const { create, surfaces, answers, now } = setup();
    await create();
    answers.set("2026-02", offline);
    await surfaces.setValues("s1", { values: { month: "2026-02" } });
    expect(now()).toMatchObject({ values: { month: "2026-01" }, notice: { kind: "offline", values: { month: "2026-02" } } });
    answers.set("2026-02", { ...offline, offline: false });
    surfaces.retry("s1");
    await vi.waitFor(() => expect(now().notice?.kind).toBe("failed"));
    answers.delete("2026-02");
    surfaces.retry("s1");
    await vi.waitFor(() => expect(now()).toMatchObject({ notice: null, values: { month: "2026-02" } }));
  });

  it("el ultimo cambio gana aunque el anterior llegue despues", async () => {
    const { create, surfaces, answers, now } = setup();
    await create();
    let late!: (data: Dataset) => void;
    answers.set("2026-02", new Promise((resolve) => (late = resolve)));
    const first = surfaces.setValues("s1", { values: { month: "2026-02" } });
    const second = surfaces.setValues("s1", { values: { city: "Lima", month: "2026-03" } });
    late(clients("1"));
    await Promise.all([first, second]);
    expect(now()).toMatchObject({ values: { month: "2026-03", city: "Lima" }, busy: null, notice: null });
    expect(now().past).toHaveLength(1);
  });

  it("volver a lo que se ve descarta lo pedido, sin aviso", async () => {
    const { create, surfaces, now } = setup();
    await create();
    const first = surfaces.setValues("s1", { values: { month: "2026-02" } });
    await surfaces.setValues("s1", { values: { month: "2026-01" } });
    await first;
    expect(now()).toMatchObject({ busy: null, notice: null, values: { month: "2026-01" } });
  });

  it("detener avisa y conserva los datos", async () => {
    const { create, surfaces, now } = setup();
    await create();
    const changing = surfaces.setValues("s1", { values: { month: "2026-02" } });
    surfaces.cancel("s1");
    await changing;
    expect(now()).toMatchObject({ busy: null, notice: { kind: "cancelled" }, values: { month: "2026-01" } });
  });

  it("un mes sin datos sabe volver al ultimo que los tuvo", async () => {
    const { create, surfaces, answers, now } = setup();
    await create();
    answers.set("2026-02", rowsOf(["name", "total"]));
    await surfaces.setValues("s1", { values: { month: "2026-02" } });
    expect(isEmpty(now())).toBe(true);
    expect(surfaces.fallback(now())).toEqual({ month: "2026-01", city: null });
  });

  it("recien creado y vacio, propone el ultimo mes con valor", async () => {
    const { answers, surfaces, now } = setup();
    answers.set("2026-03", rowsOf(["name", "total"]));
    const content = reportContent();
    content.parameters[0].value = "2026-03";
    await surfaces.create(readDefinition("report", content, STANDARD_LEXICAL));
    expect(surfaces.fallback(now())).toMatchObject({ month: "2026-01" });
  });
});

describe("cambios del agente", () => {
  it("suben la revision, conservan lo elegido y se deshacen sin consultar", async () => {
    const { create, surfaces, read, tabs, now } = setup();
    await create();
    await surfaces.setValues("s1", { values: { month: "2026-02" } });
    read.mockClear();
    await surfaces.update("s1", [{ op: "setCompare", compare: true }, { op: "setTitle", title: "Pagos" }]);
    expect(now()).toMatchObject({ revision: 2, compare: true, values: { month: "2026-02" }, touched: ["rank"], definition: { title: "Pagos" } });
    // Los datos ya estaban, tambien los del mes anterior.
    expect(read).not.toHaveBeenCalled();
    surfaces.undo("s1");
    expect(now()).toMatchObject({ revision: 3, compare: false, definition: { title: "Cobros" }, values: { month: "2026-02" } });
    expect(tabs.rename).toHaveBeenLastCalledWith("s1", "Cobros");
    surfaces.redo("s1");
    expect(now()).toMatchObject({ compare: true, definition: { title: "Pagos" } });
    expect(read).not.toHaveBeenCalled();
    surfaces.forget("s1");
  });

  it("una columna que no existe no cambia nada", async () => {
    const { create, surfaces, now } = setup();
    await create();
    const node = { id: "paid", type: "metric", label: "Cobrado", dataset: "clients", value: "importe" };
    await expect(surfaces.update("s1", [{ op: "putNode", node }])).rejects.toMatchObject({ errors: [expect.stringContaining('no column "importe"')] });
    expect(now()).toMatchObject({ revision: 1, busy: null, touched: [], past: [] });
  });

  it("un valor que no es una opcion se rechaza sin decir cuales hay", async () => {
    const { create, surfaces } = setup();
    await create();
    const failure = await surfaces.update("s1", [{ op: "setParameters", values: { city: "Cuenca" } }]).catch((error: Error) => error.message);
    expect(failure).toContain("not one of its options");
    expect(failure).not.toContain("Quito");
  });

  it("si el usuario cambia algo mientras tanto, gana el usuario", async () => {
    const { create, surfaces, now } = setup();
    await create();
    const editing = surfaces.update("s1", [{ op: "setParameters", values: { month: "2025-10" } }]);
    const chosen = surfaces.setValues("s1", { values: { month: "2026-02" } });
    await expect(editing).rejects.toEqual(new Interrupted("replaced"));
    await chosen;
    expect(now()).toMatchObject({ revision: 1, values: { month: "2026-02" }, busy: null });
  });
});

describe("aviso de cambio del agente", () => {
  const title = [{ op: "setTitle", title: "Pagos" }];

  it("marca las piezas sin ocupar el reporte y se resuelve con el cambio", async () => {
    const { create, surfaces, now } = setup();
    await create();
    surfaces.beginUpdate("s1", ["rank", "rank"]);
    expect(now()).toMatchObject({ busy: null, pending: { nodes: ["rank"], page: false } });
    const updating = surfaces.update("s1", title);
    expect(now()).toMatchObject({ busy: { what: "agent", nodes: ["rank"] }, pending: { nodes: ["rank"] } });
    await updating;
    expect(now()).toMatchObject({ busy: null, pending: null, revision: 2 });
    surfaces.forget("s1");
  });

  it("sin piezas es la pagina y un id nuevo es una pieza nueva", async () => {
    const { create, surfaces, now } = setup();
    await create();
    surfaces.beginUpdate("s1", []);
    expect(now().pending).toEqual({ nodes: [], page: true });
    surfaces.beginUpdate("s1", ["nueva"]);
    expect(now().pending).toEqual({ nodes: ["nueva"], page: false });
    surfaces.forget("s1");
  });

  it("vence si no llega el cambio", async () => {
    const { create, surfaces, now } = setup();
    await create();
    vi.useFakeTimers();
    surfaces.beginUpdate("s1", ["rank"]);
    vi.advanceTimersByTime(PENDING_MS - 1);
    expect(now().pending).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(now().pending).toBeNull();
    vi.useRealTimers();
    await surfaces.update("s1", title);
    expect(now().revision).toBe(2);
    surfaces.forget("s1");
  });

  it("detenido, sus cambios no entran hasta otro aviso", async () => {
    const { create, surfaces, now } = setup();
    await create();
    surfaces.beginUpdate("s1", ["rank"]);
    surfaces.cancel("s1");
    expect(now().pending).toBeNull();
    await expect(surfaces.update("s1", title)).rejects.toEqual(new Interrupted("cancelled"));
    await expect(surfaces.update("s1", title)).rejects.toEqual(new Interrupted("cancelled"));
    expect(now().revision).toBe(1);
    surfaces.beginUpdate("s1", ["rank"]);
    await surfaces.update("s1", title);
    expect(now().revision).toBe(2);
    surfaces.forget("s1");
  });

  it("convive con el cambio de mes del usuario, que se detiene primero", async () => {
    const { create, surfaces, now } = setup();
    await create();
    surfaces.beginUpdate("s1", ["rank"]);
    const changing = surfaces.setValues("s1", { values: { month: "2026-02" } });
    expect(now()).toMatchObject({ busy: { what: "values" }, pending: { nodes: ["rank"] } });
    surfaces.cancel("s1");
    await changing;
    expect(now()).toMatchObject({ pending: { nodes: ["rank"] }, notice: { kind: "cancelled" } });
    await surfaces.setValues("s1", { values: { month: "2026-02" } });
    expect(now()).toMatchObject({ pending: { nodes: ["rank"] }, values: { month: "2026-02" } });
    surfaces.forget("s1");
  });

  it("un cambio invalido deja el aviso para el reenvio", async () => {
    const { create, surfaces, now } = setup();
    await create();
    surfaces.beginUpdate("s1", ["rank"]);
    await expect(surfaces.update("s1", [{ op: "removeNode", id: "nada" }])).rejects.toThrow();
    await expect(
      surfaces.update("s1", [{ op: "putNode", node: { id: "paid", type: "metric", label: "Cobrado", dataset: "clients", value: "importe" } }]),
    ).rejects.toThrow();
    expect(now()).toMatchObject({ busy: null, pending: { nodes: ["rank"] } });
    surfaces.forget("s1");
  });

  it("cerrar la pestaña no deja nada", async () => {
    const { create, surfaces } = setup();
    await create();
    vi.useFakeTimers();
    surfaces.beginUpdate("s1", ["rank"]);
    surfaces.forget("s1");
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});
