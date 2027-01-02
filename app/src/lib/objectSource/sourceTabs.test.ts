import { get } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ObjectRef } from "$lib/types";
import { createSourceTabs, EMPTY_SOURCE, type ObjectSource, type Outcome, type Review, type SourceBackend } from "./sourceTabs";

const object: ObjectRef = { kind: "function", schema: "shop", name: "total", arguments: "", table: "" };
const server = (source: string | null, more: Partial<ObjectSource> = {}): ObjectSource => ({
  object, source, missingPrivilege: null, function: null, recreated: false, grantsUnknown: false, dependents: [], ...more,
});

let tab: { object: ObjectRef; text: string; saved: string } | null;
let connection: number | null;
// En produccion todo se confirma: es lo que prueban los dialogos.
let production: boolean;
const changed = vi.fn();
const backend = { load: vi.fn<SourceBackend["load"]>(), review: vi.fn<SourceBackend["review"]>(), apply: vi.fn<SourceBackend["apply"]>() };
let sources: ReturnType<typeof createSourceTabs>;
const state = () => get(sources)["t"] ?? EMPTY_SOURCE;

beforeEach(async () => {
  vi.resetAllMocks();
  tab = { object, text: "", saved: "" };
  connection = 7;
  production = true;
  sources = createSourceTabs(backend, {
    tab: () => tab && { ...tab },
    write: (_id, patch) => void (tab = { ...tab!, ...patch }),
    connection: () => connection,
    production: () => production,
    offline: () => "offline",
    changed,
  });
  backend.load.mockResolvedValue(server("CREATE one"));
  await sources.read("t");
});

const ready = (source = server("CREATE one")): Review => ({ status: "ready", source, statements: ["CREATE two"] });
async function applied(outcome: Outcome) {
  tab!.text = "CREATE two";
  backend.review.mockResolvedValue(ready());
  backend.apply.mockResolvedValue(outcome);
  await sources.review("t");
  await sources.apply("t");
}

describe("abrir", () => {
  it("el texto de la pestaña es el del servidor", () => {
    expect(tab).toMatchObject({ text: "CREATE one", saved: "CREATE one" });
    expect(state()).toMatchObject({ busy: null, notice: null });
  });

  it("sin conexion lo dice y se puede reintentar", async () => {
    connection = null;
    await sources.read("t");
    expect(state().notice).toEqual({ kind: "error", message: "offline" });
    connection = 7;
  production = true;
    await sources.read("t");
    expect(state().notice).toBeNull();
  });
});

describe("volver a leer", () => {
  it("con cambios sin aplicar no los pisa: si el servidor cambio, avisa", async () => {
    tab!.text = "CREATE mine";
    await sources.read("t");
    expect(tab!.text).toBe("CREATE mine");
    expect(state().notice).toBeNull();

    backend.load.mockResolvedValue(server("CREATE theirs"));
    await sources.read("t");
    expect(tab!.text).toBe("CREATE mine");
    expect(state().notice?.kind).toBe("stale");

    sources.takeServer("t");
    expect(tab).toMatchObject({ text: "CREATE theirs", saved: "CREATE theirs" });
    expect(state().notice).toBeNull();
  });
});

describe("aplicar", () => {
  it("sin cambios no pregunta nada al servidor", async () => {
    await sources.review("t");
    expect(backend.review).not.toHaveBeenCalled();
  });

  it("nada se ejecuta sin confirmar lo revisado", async () => {
    tab!.text = "CREATE two";
    backend.review.mockResolvedValue(ready());
    await sources.review("t");
    expect(state().review?.statements).toEqual(["CREATE two"]);
    sources.cancelReview("t");
    await sources.apply("t");
    expect(backend.apply).not.toHaveBeenCalled();
  });

  it("reemplazar sin romper nada no pregunta, y va sin confirmar", async () => {
    production = false;
    tab!.text = "CREATE two";
    backend.review.mockResolvedValue(ready());
    backend.apply.mockResolvedValue({ status: "applied", source: server("CREATE two"), warning: null });
    await sources.review("t");
    expect(state()).toMatchObject({ review: null, applied: true });
    expect(backend.apply.mock.calls[0][3]).toBe(false);
  });

  it("recrear, dejar a otra vista sin servir o pisar lo de otro se pregunta siempre", async () => {
    production = false;
    for (const source of [server("CREATE one", { recreated: true }), server("CREATE one", { dependents: ["activos"] })]) {
      tab!.text = "CREATE two";
      backend.review.mockResolvedValue(ready(source));
      await sources.review("t");
      expect(state().review).not.toBeNull();
    }
    const theirs = server("CREATE theirs");
    backend.review.mockResolvedValueOnce({ status: "stale", source: theirs }).mockResolvedValueOnce(ready(theirs));
    await sources.review("t");
    await sources.applyOver("t");
    expect(state().review?.source).toBe(theirs);
    expect(backend.apply).not.toHaveBeenCalled();
  });

  it("se aplica lo que se reviso, no lo que se escribio despues", async () => {
    tab!.text = "CREATE two";
    backend.review.mockResolvedValue(ready());
    backend.apply.mockResolvedValue({ status: "applied", source: server("CREATE two"), warning: null });
    await sources.review("t");
    tab!.text = "CREATE three";
    await sources.apply("t");
    expect(backend.apply.mock.calls[0][2]).toBe("CREATE two");
    // Lo nuevo queda como cambio sin aplicar.
    expect(tab).toMatchObject({ text: "CREATE three", saved: "CREATE two" });
  });

  it("queda el texto como lo guardo el servidor y el explorador se actualiza", async () => {
    await applied({ status: "applied", source: server("CREATE TWO"), warning: null });
    expect(tab).toMatchObject({ text: "CREATE TWO", saved: "CREATE TWO" });
    expect(state()).toMatchObject({ applied: true, notice: null, review: null });
    expect(changed).toHaveBeenCalledOnce();
  });

  it("un fallo conserva lo escrito", async () => {
    await applied({ status: "failed", message: "near 'x'", position: 3, left: "restored", recreate: false });
    expect(tab).toMatchObject({ text: "CREATE two", saved: "CREATE one" });
    expect(state().notice).toEqual({ kind: "failed", message: "near 'x'", position: 3, left: "restored", recreate: false });
    expect(changed).not.toHaveBeenCalled();
  });

  it("si el objeto se perdio, la pestaña sigue sin guardar aunque se vuelva al texto anterior", async () => {
    await applied({ status: "failed", message: "x", position: null, left: "lost", recreate: false });
    expect(tab!.saved).toBe("");
    expect(changed).toHaveBeenCalledOnce();
  });

  it("encima de la version del servidor, se revisa contra ella", async () => {
    tab!.text = "CREATE mine";
    const theirs = server("CREATE theirs");
    backend.review.mockResolvedValueOnce({ status: "stale", source: theirs }).mockResolvedValueOnce(ready(theirs));
    await sources.review("t");
    expect(state().notice?.kind).toBe("stale");
    await sources.applyOver("t");
    expect(backend.review.mock.calls[1]).toEqual([7, theirs, "CREATE mine", false]);
    expect(state().review?.source).toBe(theirs);
    expect(tab!.text).toBe("CREATE mine");
  });

  it("otra firma no llega a ejecutarse", async () => {
    tab!.text = "CREATE two";
    backend.review.mockResolvedValue({ status: "signature", expected: "shop.total()" });
    await sources.review("t");
    expect(state()).toMatchObject({ review: null, notice: { kind: "signature", expected: "shop.total()" } });
  });

  it("cerrada mientras contesta el servidor, no vuelve", async () => {
    let answer!: (review: Review) => void;
    tab!.text = "CREATE two";
    backend.review.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const waiting = sources.review("t");
    tab = null;
    sources.forget("t");
    answer(ready());
    await waiting;
    expect(get(sources)).toEqual({});
  });
});

describe("saltos de linea \\r\\n", () => {
  it("no parecen un cambio, vuelven igual y el error cae en su sitio", async () => {
    backend.load.mockResolvedValue(server("CREATE\r\none"));
    await sources.read("t");
    expect(tab).toMatchObject({ text: "CREATE\none", saved: "CREATE\none" });
    tab!.text = "CREATE\ntwo";
    backend.review.mockResolvedValue(ready(server("CREATE\r\none")));
    backend.apply.mockResolvedValue({ status: "failed", message: "x", position: 9, left: "intact", recreate: false });
    await sources.review("t");
    await sources.apply("t");
    expect(backend.apply.mock.calls[0][2]).toBe("CREATE\r\ntwo");
    expect(state().notice).toMatchObject({ position: 8 });
  });
});

describe("una vista", () => {
  it("se muestra con formato y se compara con lo que dijo el servidor", async () => {
    backend.load.mockResolvedValue(server("CREATE VIEW v AS select 1", { text: "CREATE VIEW v AS\nSELECT 1" }));
    await sources.read("t");
    expect(tab).toMatchObject({ text: "CREATE VIEW v AS\nSELECT 1", saved: "CREATE VIEW v AS\nSELECT 1" });
    tab!.text += "1";
    backend.review.mockResolvedValue(ready());
    await sources.review("t");
    expect(backend.review).toHaveBeenLastCalledWith(7, expect.objectContaining({ source: "CREATE VIEW v AS select 1" }), "CREATE VIEW v AS\nSELECT 11", false);
  });

  it("si no se puede reemplazar se ofrece recrearla, y tambien se confirma", async () => {
    await applied({ status: "failed", message: "cannot drop columns from view", position: null, left: "intact", recreate: true });
    expect(state().notice).toMatchObject({ kind: "failed", recreate: true });
    await sources.recreate("t");
    expect(backend.review).toHaveBeenLastCalledWith(7, expect.anything(), "CREATE two", true);
    expect(state().review).not.toBeNull();
    expect(backend.apply).toHaveBeenCalledTimes(1);
  });
});
