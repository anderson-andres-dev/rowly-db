import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";

// El store real gatea localStorage detras de `browser` (ver
// $app/environment); en el resto de la suite (entorno "node", sin DOM) ese
// stub vale `false` para que los otros modulos tomen su rama sin storage.
// Aqui se necesita lo contrario para poder verificar que executionByConsole
// nunca se serializa, asi que este archivo pisa el mock solo para si mismo.
vi.mock("$app/environment", () => ({ browser: true }));

const LEGACY = "khipu:query-consoles:v1";
const keyOf = (space: string) => `khipu:query-consoles:v2:${space}`;

// Lo guardado de un espacio.
const stored = (space: string) => JSON.parse(localStorage.getItem(keyOf(space)) ?? "{}");

function createMemoryStorage(initial: [string, string][] = []) {
  const store = new Map<string, string>(initial);
  return {
    getItem: (key: string) => (store.has(key) ? (store.get(key) as string) : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  } as Storage;
}

// El store es un singleton a nivel de modulo (creado al importar), asi que
// cada test necesita su propia instancia aislada: resetear el registro de
// modulos y re-importar con un localStorage en memoria nuevo.
async function freshQueryConsoles() {
  vi.resetModules();
  vi.stubGlobal("localStorage", createMemoryStorage());
  return await importQueryConsoles();
}

// Cada instancia guarda con un retraso: sin vaciarla al terminar el test, su
// guardado dispara durante el siguiente y escribe en el localStorage de ese
// (pisaba el estado que un test preparaba antes de importar).
const imported: { flushConsolePersistence: () => void }[] = [];

async function importQueryConsoles() {
  const mod = await import("./queryConsoles");
  imported.push(mod);
  return mod;
}

afterEach(() => {
  for (const mod of imported.splice(0)) mod.flushConsolePersistence();
});

describe("queryConsoles: estado de ejecucion por consola", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("requireQueryConfirmation crea el pending de la consola correcta y no toca otras", async () => {
    const mod = await freshQueryConsoles();
    const idA = mod.createQueryConsole("profile-a");
    const idB = mod.createQueryConsole("profile-a");

    mod.requireQueryConfirmation(idA, { connection: 1, sql: "DELETE FROM users", statement: "deleteWithoutWhere" });

    const state = get(mod.queryConsoles);
    expect(mod.executionForConsole(state, idA).pendingConfirmation).toEqual({ connection: 1, sql: "DELETE FROM users",
      statement: "deleteWithoutWhere",
    });
    expect(mod.executionForConsole(state, idB).pendingConfirmation).toBeNull();
  });

  it("cancelQueryConfirmation elimina el pending sin crear un resultado de error", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");
    mod.requireQueryConfirmation(id, { connection: 1, sql: "TRUNCATE users", statement: "truncate" });

    mod.cancelQueryConfirmation(id);

    const execution = mod.executionForConsole(get(mod.queryConsoles), id);
    expect(execution.pendingConfirmation).toBeNull();
    expect(execution.result).toBeNull();
  });

  it("takeQueryConfirmation devuelve el pending una sola vez y despues null", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");
    const pending = { connection: 1, sql: "DROP TABLE users", statement: "dropTable" as const };
    mod.requireQueryConfirmation(id, pending);

    expect(mod.takeQueryConfirmation(id)).toEqual(pending);
    expect(mod.takeQueryConfirmation(id)).toBeNull();
    expect(mod.executionForConsole(get(mod.queryConsoles), id).pendingConfirmation).toBeNull();
  });

  it("editar el SQL de la consola limpia su pending pero conserva el resultado anterior", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");
    mod.finishQueryExecution(id, "UPDATE users SET active = false", { type: "command", affectedRows: 1, executionTimeMs: 5 });
    mod.requireQueryConfirmation(id, { connection: 1, sql: "UPDATE users SET active = false", statement: "updateWithoutWhere" });

    mod.updateQueryConsoleSql(id, "UPDATE users SET active = false WHERE id = 1");

    const execution = mod.executionForConsole(get(mod.queryConsoles), id);
    expect(execution.pendingConfirmation).toBeNull();
    expect(execution.result).toEqual({ type: "command", affectedRows: 1, executionTimeMs: 5 });
  });

  it("cerrar una consola elimina su entrada de executionByConsole", async () => {
    const mod = await freshQueryConsoles();
    const idA = mod.createQueryConsole("profile-a");
    mod.createQueryConsole("profile-a");
    mod.requireQueryConfirmation(idA, { connection: 1, sql: "DELETE FROM users", statement: "deleteWithoutWhere" });

    mod.closeQueryConsole("profile-a", idA);

    expect(get(mod.queryConsoles).executionByConsole[idA]).toBeUndefined();
  });

  it("cerrar la ultima consola deja la conexion sin pestañas", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");
    mod.closeQueryConsole("profile-a", id);

    const state = get(mod.queryConsoles);
    expect(state.consoles.filter((item) => item.profileId === "profile-a")).toEqual([]);
    expect(state.activeByProfile["profile-a"]).toBeUndefined();
  });

  it("una consola nueva toma el numero libre mas bajo", async () => {
    const mod = await freshQueryConsoles();
    mod.createQueryConsole("profile-a");
    const second = mod.createQueryConsole("profile-a");
    mod.createQueryConsole("profile-a");
    mod.closeQueryConsole("profile-a", second);
    const reused = mod.createQueryConsole("profile-a");

    const titles = get(mod.queryConsoles).consoles.map((item) => [item.id === reused, item.title]);
    expect(titles).toContainEqual([true, "consola_2"]);
  });

  it("executionByConsole nunca se escribe en localStorage", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");
    mod.requireQueryConfirmation(id, { connection: 1, sql: "DELETE FROM users", statement: "deleteWithoutWhere" });
    mod.finishQueryExecution(id, "DELETE FROM users", { type: "error", message: "boom" });

    mod.flushConsolePersistence();
    const raw = localStorage.getItem(keyOf("profile-a"));
    expect(raw).not.toBeNull();
    const persisted = JSON.parse(raw as string);
    expect(persisted).not.toHaveProperty("executionByConsole");
    expect(Object.keys(persisted).sort()).toEqual(["activeByProfile", "consoles", "nextOrdinal"]);
  });

  it("ejecutar consultas no vuelve a guardar las consolas (solo cambia lo transitorio)", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");
    mod.flushConsolePersistence();
    const setItem = vi.spyOn(localStorage, "setItem");
    for (let run = 0; run < 20; run++) {
      mod.beginQueryExecution(id);
      mod.finishQueryExecution(id, "SELECT 1", { type: "error", message: "boom" });
    }
    mod.flushConsolePersistence();
    expect(setItem.mock.calls.filter(([key]) => key === keyOf("profile-a"))).toHaveLength(0);
    // Un cambio de verdad si se guarda, una sola vez aunque sean varios seguidos.
    mod.updateQueryConsoleSql(id, "SELECT 2");
    mod.updateQueryConsoleSql(id, "SELECT 3");
    mod.flushConsolePersistence();
    expect(setItem.mock.calls.filter(([key]) => key === keyOf("profile-a"))).toHaveLength(1);
    setItem.mockRestore();
  });

  it("beginQueryExecution no inicia una segunda ejecucion mientras la consola ya esta ocupada", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");

    expect(mod.beginQueryExecution(id)).toBe(true);
    expect(mod.beginQueryExecution(id)).toBe(false);

    mod.finishQueryExecution(id, "TRUNCATE users", { type: "command", affectedRows: 0, executionTimeMs: 1 });
    expect(mod.beginQueryExecution(id)).toBe(true);

    mod.requireQueryConfirmation(id, { connection: 1, sql: "TRUNCATE users", statement: "truncate" });
    expect(mod.beginQueryExecution(id)).toBe(false);
  });

  it("finishQueryExecution reemplaza el resultado y limpia isExecuting/pendingConfirmation", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");
    mod.beginQueryExecution(id);

    mod.finishQueryExecution(id, "SELECT 1", { type: "command", affectedRows: 2, executionTimeMs: 9 });

    const execution = mod.executionForConsole(get(mod.queryConsoles), id);
    expect(execution.isExecuting).toBe(false);
    expect(execution.pendingConfirmation).toBeNull();
    expect(execution.result).toEqual({ type: "command", affectedRows: 2, executionTimeMs: 9 });
  });
});

describe("queryConsoles: archivos .sql", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("el encoding del archivo: se abre con el detectado, cambiarlo deja cambios y guardar los limpia", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.openSqlFileConsole("p1", "/home/u/viejo.sql", "SELECT 'Año';", "windows-1252");
    const item = () => get(mod.queryConsoles).consoles.find((candidate) => candidate.id === id)!;
    expect(mod.fileEncoding(item())).toBe("windows-1252");
    expect(mod.isQueryConsoleDirty(item())).toBe(false);

    mod.setQueryConsoleEncoding(id, "utf-8");
    expect(mod.isQueryConsoleDirty(item())).toBe(true);
    mod.setQueryConsoleEncoding(id, "windows-1252");
    expect(mod.isQueryConsoleDirty(item())).toBe(false);

    mod.setQueryConsoleEncoding(id, "utf-8");
    mod.markQueryConsoleSaved(id, "/home/u/viejo.sql", "SELECT 'Año';", "utf-8");
    expect(mod.isQueryConsoleDirty(item())).toBe(false);
    expect(mod.fileEncoding(item())).toBe("utf-8");
  });

  it("el encoding sobrevive a recargar la app", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.openSqlFileConsole("p1", "/home/u/viejo.sql", "SELECT 1;", "windows-1252");
    mod.flushConsolePersistence();
    vi.resetModules();
    const reloaded = await importQueryConsoles();
    const item = get(reloaded.queryConsoles).consoles.find((candidate) => candidate.id === id)!;
    expect(reloaded.fileEncoding(item)).toBe("windows-1252");
    expect(reloaded.isQueryConsoleDirty(item)).toBe(false);
  });

  it("una consola, o un archivo guardado antes del encoding, es UTF-8", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("p1");
    const item = get(mod.queryConsoles).consoles.find((candidate) => candidate.id === id)!;
    expect(mod.fileEncoding(item)).toBe("utf-8");
  });

  it("una consola con texto queda sin guardar hasta guardarla como archivo", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");
    const item = () => get(mod.queryConsoles).consoles.find((candidate) => candidate.id === id)!;
    expect(mod.isQueryConsoleDirty(item())).toBe(false);
    mod.updateQueryConsoleSql(id, "SELECT 1");
    expect(mod.isQueryConsoleDirty(item())).toBe(true);

    mod.markQueryConsoleSaved(id, "/home/u/ventas.sql", "SELECT 1", "utf-8");
    expect(item().title).toBe("ventas.sql");
    expect(mod.isQueryConsoleDirty(item())).toBe(false);

    mod.updateQueryConsoleSql(id, "SELECT 2");
    expect(mod.isQueryConsoleDirty(item())).toBe(true);
  });

  it("abrir el mismo archivo dos veces reusa la pestaña", async () => {
    const mod = await freshQueryConsoles();
    const first = mod.openSqlFileConsole("profile-a", "/home/u/a.sql", "SELECT 1");
    mod.createQueryConsole("profile-a");
    const again = mod.openSqlFileConsole("profile-a", "/home/u/a.sql", "SELECT 1");

    const state = get(mod.queryConsoles);
    expect(again).toBe(first);
    expect(state.activeByProfile["profile-a"]).toBe(first);
    expect(state.consoles.filter((item) => item.filePath === "/home/u/a.sql")).toHaveLength(1);
  });
});

describe("queryConsoles: paginacion", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  const resultSet = (rows: number, truncated: boolean) => ({
    type: "resultSet" as const,
    columns: [{ name: "id", type: "INT" }],
    rows: Array.from({ length: rows }, (_, index) => [String(index)]),
    rowCount: rows,
    executionTimeMs: 1,
    truncated,
  });

  it("la ultima pagina deja el total conocido", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");
    mod.finishQueryExecution(id, "SELECT * FROM t", resultSet(3, false), { offset: 500, pageSize: 500, pageable: true }, true);
    expect(mod.executionForConsole(get(mod.queryConsoles), id).totalRows).toBe(503);
  });

  it("cambiar de pagina conserva el total contado; una ejecucion nueva lo olvida", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("profile-a");
    const page = { offset: 0, pageSize: 500, pageable: true };
    mod.finishQueryExecution(id, "SELECT * FROM t", resultSet(500, true), page);
    mod.setQueryTotalRows(id, "SELECT * FROM t", 8148);

    mod.finishQueryExecution(id, "SELECT * FROM t", resultSet(500, true), { ...page, offset: 500 }, true);
    expect(mod.executionForConsole(get(mod.queryConsoles), id).totalRows).toBe(8148);

    mod.finishQueryExecution(id, "SELECT * FROM t", resultSet(500, true), page);
    expect(mod.executionForConsole(get(mod.queryConsoles), id).totalRows).toBeNull();
  });
});

describe("queryConsoles: reordenar", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("mueve solo las consolas de esa conexion y persiste el orden", async () => {
    const mod = await freshQueryConsoles();
    const a = mod.createQueryConsole("p1");
    const other = mod.createQueryConsole("p2");
    const b = mod.createQueryConsole("p1");
    const c = mod.createQueryConsole("p1");
    mod.reorderQueryConsoles("p1", 2, 0);

    const ids = get(mod.queryConsoles).consoles.map((item) => item.id);
    expect(ids).toEqual([c, other, a, b]);
    mod.flushConsolePersistence();
    expect(stored("p1").consoles.map((item: { id: string }) => item.id)).toEqual([c, a, b]);
    expect(stored("p2").consoles.map((item: { id: string }) => item.id)).toEqual([other]);
  });
});

describe("queryConsoles: pestañas de tabla", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("abrir la misma tabla reutiliza su pestaña; los filtros se guardan", async () => {
    const mod = await freshQueryConsoles();
    const first = mod.openTableConsole("p1", "core", "api_core_smoke_test");
    mod.createQueryConsole("p1");
    const again = mod.openTableConsole("p1", "core", "api_core_smoke_test");
    expect(again).toBe(first);
    expect(get(mod.queryConsoles).activeByProfile.p1).toBe(first);

    mod.setTableFilters(first, { where: "estado = 'activo'", conditions: [] });
    const item = get(mod.queryConsoles).consoles.find((candidate) => candidate.id === first)!;
    expect(item.title).toBe("api_core_smoke_test");
    expect(item.table).toEqual({ schema: "core", name: "api_core_smoke_test", where: "estado = 'activo'", conditions: [] });
    // Nunca queda "sin guardar": no tiene texto propio.
    expect(mod.isQueryConsoleDirty(item)).toBe(false);

    mod.flushConsolePersistence();
    const persisted = stored("p1");
    expect(persisted.consoles.find((candidate: { id: string }) => candidate.id === first).table.where).toBe(
      "estado = 'activo'",
    );
  });

  it("al recargar la app se restaura la pestaña de tabla con sus filtros", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.openTableConsole("p1", "core", "t");
    mod.setTableFilters(id, { where: "a = 1", conditions: [] });
    mod.flushConsolePersistence();
    vi.resetModules();
    const reloaded = await importQueryConsoles();
    const item = get(reloaded.queryConsoles).consoles.find((candidate) => candidate.id === id)!;
    // Un WHERE que no salio del constructor no se restaura.
    expect(item.table?.where).toBe("");
  });

  it("una pestaña guardada antes del constructor abre en el constructor, sin el filtro viejo", async () => {
    const legacy = (where: string) =>
      JSON.stringify({
        consoles: [{ id: "t1", profileId: "p1", title: "t", sql: "", filePath: null, savedSql: "", table: { schema: "s", name: "t", where, orderBy: "" } }],
        activeByProfile: { p1: "t1" },
      });
    for (const where of ["id > 1", ""]) {
      vi.resetModules();
      vi.stubGlobal("localStorage", createMemoryStorage([[LEGACY, legacy(where)]]));
      const reloaded = await importQueryConsoles();
      const item = get(reloaded.queryConsoles).consoles.find((candidate) => candidate.id === "t1");
      expect(item?.table?.where).toBe("");
    }
  });
});

describe("queryConsoles: eliminar un perfil", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("forgetProfileConsoles quita las consolas y la ejecucion del perfil sin tocar otros", async () => {
    const mod = await freshQueryConsoles();
    const gone = mod.createQueryConsole("profile-a");
    const kept = mod.createQueryConsole("profile-b");
    mod.requireQueryConfirmation(gone, { connection: 1, sql: "TRUNCATE users", statement: "truncate" });
    mod.requireQueryConfirmation(kept, { connection: 1, sql: "TRUNCATE users", statement: "truncate" });

    mod.forgetProfileConsoles("profile-a");

    const state = get(mod.queryConsoles);
    expect(state.consoles.map((item) => item.id)).toEqual([kept]);
    expect(state.activeByProfile).toEqual({ "profile-b": kept });
    expect(Object.keys(state.executionByConsole)).toEqual([kept]);
  });
});

describe("queryConsoles: textos grandes fuera de localStorage", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("$lib/backend");
    vi.useRealTimers();
  });

  it("un texto grande va a disco con retraso y en localStorage queda solo la marca", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async () => null);
    vi.doMock("$lib/backend", () => ({ invoke }));
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("p1");
    const big = "SELECT 1;\n".repeat(mod.LARGE_TEXT / 5);
    mod.updateQueryConsoleSql(id, big);

    // Hasta que el disco lo tiene, se guarda lo anterior y no una marca a nada.
    mod.flushConsolePersistence();
    expect(stored("p1").consoles).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(invoke).toHaveBeenCalledWith("write_console_text", { key: id, contents: big });
    const item = stored("p1").consoles.find((candidate: { id: string }) => candidate.id === id);
    expect(item.sql).toBeUndefined();
    expect(item.sqlOnDisk).toBe(true);
    expect(localStorage.getItem(keyOf("p1"))!.length).toBeLessThan(1000);
  });

  it("al arrancar, la consola espera su texto del disco antes de mostrarse", async () => {
    const big = "SELECT 2;\n".repeat(40_000);
    let release: (text: string) => void = () => {};
    const invoke = vi.fn((command: string) =>
      command === "read_console_text" ? new Promise<string>((resolve) => (release = resolve)) : Promise.resolve(null),
    );
    vi.doMock("$lib/backend", () => ({ invoke }));
    vi.resetModules();
    vi.stubGlobal(
      "localStorage",
      createMemoryStorage([
        [
          LEGACY,
          JSON.stringify({
            consoles: [{ id: "c1", profileId: "p1", title: "consola_1", sqlOnDisk: true, savedSame: true, filePath: null, table: null }],
            activeByProfile: { p1: "c1" },
            nextOrdinal: 2,
          }),
        ],
      ]),
    );
    const mod = await importQueryConsoles();
    const pending = get(mod.queryConsoles).consoles[0];
    expect(pending.textPending).toBe(true);
    // Mientras tanto se vuelve a guardar igual: la marca no se pierde.
    mod.renameQueryConsole("c1", "grande");
    mod.flushConsolePersistence();
    expect(stored("p1").consoles[0].sqlOnDisk).toBe(true);
    expect(stored("p1").consoles[0].title).toBe("grande");
    // Y si pasa a otro espacio antes de leerse, se guarda como suya.
    mod.moveSpaceConsoles("p1", "cierre");
    mod.flushConsolePersistence();
    expect(stored("cierre").consoles[0]).toMatchObject({ id: "c1", profileId: "cierre", target: "p1", sqlOnDisk: true, savedSame: true });

    release(big);
    await vi.waitFor(() => expect(get(mod.queryConsoles).consoles[0].textPending).toBeUndefined());
    const loaded = get(mod.queryConsoles).consoles[0];
    expect(loaded.sql).toBe(big);
    expect(loaded.savedSql).toBe(big);
    expect(invoke).toHaveBeenCalledWith("read_console_text", { key: "c1" });
  });

  it("deshacer hasta lo que ya esta en disco no deja escrito lo deshecho", async () => {
    vi.useFakeTimers();
    const disk = new Map<string, string>();
    const invoke = vi.fn(async (command: string, args: { key: string; contents: string }) => {
      if (command === "write_console_text") disk.set(args.key, args.contents);
      return null;
    });
    vi.doMock("$lib/backend", () => ({ invoke }));
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("p1");
    const before = "SELECT 1;\n".repeat(40_000);
    const save = (sql: string) => {
      mod.updateQueryConsoleSql(id, sql);
      mod.flushConsolePersistence();
    };
    save(before);
    await vi.advanceTimersByTimeAsync(1000);
    save(`${before}DELETE`);
    save(before);
    await vi.advanceTimersByTimeAsync(3000);
    expect(disk.get(id)).toBe(before);
    vi.useRealTimers();
  });

  it("otro texto grande cambia lo guardado, para que las demas ventanas lo lean", async () => {
    vi.useFakeTimers();
    vi.doMock("$lib/backend", () => ({ invoke: vi.fn().mockResolvedValue(null) }));
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("p1");
    const seen: string[] = [];
    for (const text of ["SELECT 1;\n", "SELECT 2;\n"]) {
      mod.updateQueryConsoleSql(id, text.repeat(40_000));
      await vi.advanceTimersByTimeAsync(3000);
      seen.push(localStorage.getItem(keyOf("p1"))!);
    }
    expect(seen[1]).not.toBe(seen[0]);
    vi.useRealTimers();
  });

  it("con el disco lleno sigue guardado lo anterior, no una marca a un archivo que no existe", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn((command: string) => (command === "write_console_text" ? Promise.reject(new Error("lleno")) : Promise.resolve(null)));
    vi.doMock("$lib/backend", () => ({ invoke }));
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("p1");
    mod.updateQueryConsoleSql(id, "SELECT 'corto'");
    mod.flushConsolePersistence();
    mod.updateQueryConsoleSql(id, "SELECT 1;\n".repeat(40_000));
    mod.flushConsolePersistence();
    expect(await mod.flushDiskTexts()).toBe(false);
    mod.flushConsolePersistence();
    expect(stored("p1").consoles[0]).toMatchObject({ id, sql: "SELECT 'corto'" });
    expect(stored("p1").consoles[0].sqlOnDisk).toBeUndefined();
    // Sin escribir nada mas, cerrar lo intenta de nuevo y no lo da por guardado.
    expect(mod.flushConsolePersistence()).toBe(true);
    expect(await mod.flushDiskTexts()).toBe(false);
    // Cerrada y descartada, lo guardado de antes no vuelve.
    mod.closeQueryConsole("p1", id);
    mod.flushConsolePersistence();
    expect(stored("p1").consoles.map((item: { id: string }) => item.id)).not.toContain(id);
    vi.useRealTimers();
  });

  it("dos escrituras del mismo texto llegan en orden, y cerrar espera a la ultima", async () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    const finish: (() => void)[] = [];
    const invoke = vi.fn((command: string, args: { contents: string }) => {
      if (command !== "write_console_text") return Promise.resolve(null);
      sent.push(args.contents.slice(-1));
      return new Promise<void>((resolve) => finish.push(resolve));
    });
    vi.doMock("$lib/backend", () => ({ invoke }));
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("p1");
    const big = "SELECT 1;\n".repeat(40_000);
    mod.updateQueryConsoleSql(id, `${big}A`);
    mod.flushConsolePersistence();
    await vi.advanceTimersByTimeAsync(1000);
    mod.updateQueryConsoleSql(id, `${big}B`);
    mod.flushConsolePersistence();
    let closed = false;
    void mod.flushDiskTexts()!.then(() => (closed = true));
    await vi.advanceTimersByTimeAsync(10);
    expect(sent).toEqual(["A"]);
    finish[0]();
    await vi.advanceTimersByTimeAsync(10);
    expect([sent, closed]).toEqual([["A", "B"], false]);
    finish[1]();
    await vi.advanceTimersByTimeAsync(10);
    expect(closed).toBe(true);
    expect(mod.flushDiskTexts()).toBeNull();
    vi.useRealTimers();
  });

  it("si el disco falla al leer, la consola sigue esperando y no se guarda vacia", async () => {
    const invoke = vi.fn((command: string) => (command === "read_console_text" ? Promise.reject(new Error("disco")) : Promise.resolve(null)));
    vi.doMock("$lib/backend", () => ({ invoke, backendText: String }));
    vi.resetModules();
    vi.stubGlobal("localStorage", createMemoryStorage());
    localStorage.setItem(
      keyOf("p1"),
      JSON.stringify({ consoles: [{ id: "c1", profileId: "p1", title: "consola_1", sqlOnDisk: true, savedSame: true, filePath: null, table: null }], activeByProfile: {}, nextOrdinal: 2 }),
    );
    const mod = await importQueryConsoles();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("prune_console_texts", { keep: expect.arrayContaining(["c1"]) }));
    expect(get(mod.queryConsoles).consoles[0].textPending).toBe(true);
    mod.createQueryConsole("p1");
    mod.flushConsolePersistence();
    expect(stored("p1").consoles[0].sqlOnDisk).toBe(true);
  });

  it("leer los textos de otra ventana no pisa lo que se escribio aqui", async () => {
    const invoke = vi.fn((command: string) => Promise.resolve(command === "read_console_text" ? "viejo" : null));
    vi.doMock("$lib/backend", () => ({ invoke }));
    const mod = await freshQueryConsoles();
    mod.setOwnSpace("pg");
    const mine = mod.createQueryConsole("pg");
    const big = "SELECT 1;\n".repeat(40_000);
    mod.updateQueryConsoleSql(mine, big);
    const marked = { title: "consola_1", sqlOnDisk: true, savedSame: true, filePath: null, table: null };
    mod.adoptStored("maria", JSON.stringify({ consoles: [{ ...marked, id: mine, profileId: "pg" }, { ...marked, id: "o", profileId: "maria" }], activeByProfile: {}, nextOrdinal: 3 }));
    mod.setOwnSpace("maria");
    await vi.waitFor(() => expect(get(mod.queryConsoles).consoles.find((item) => item.id === "o")?.sql).toBe("viejo"));
    expect(get(mod.queryConsoles).consoles.find((item) => item.id === mine)?.sql).toBe(big);
  });

  it("flushConsoleTexts pide el texto a los editores abiertos", async () => {
    const mod = await freshQueryConsoles();
    const id = mod.createQueryConsole("p1");
    const unregister = mod.registerConsoleTextFlush(() => mod.updateQueryConsoleSql(id, "SELECT 3"));
    expect(mod.currentQueryConsole(id)?.sql).toBe("SELECT 3");
    unregister();
  });
});

describe("queryConsoles: espacio propio", () => {
  it("sus consolas llevan la conexion principal y las nuevas heredan la de la activa", async () => {
    const mod = await freshQueryConsoles();
    mod.setSpaceHome("informes", "maria");
    mod.ensureQueryConsole("informes");
    const [first] = get(mod.queryConsoles).consoles;
    expect(mod.targetOf(first)).toBe("maria");
    mod.setQueryConsoleTarget(first.id, "pg");
    mod.createQueryConsole("informes");
    expect(mod.targetOf(get(mod.queryConsoles).consoles[1])).toBe("pg");
  });
});

describe("queryConsoles: varias ventanas", () => {
  const theirs = { id: "o", profileId: "maria", title: "consola_1", sql: "SELECT 'otro'", savedSql: "" };
  const saved = (consoles: object[], active = "o") => JSON.stringify({ consoles, activeByProfile: { maria: active }, nextOrdinal: 2 });

  it("adopta lo de otros espacios, y del propio nada", async () => {
    const mod = await freshQueryConsoles();
    mod.setOwnSpace("pg");
    const mine = mod.createQueryConsole("pg");
    mod.updateQueryConsoleSql(mine, "SELECT 'mio'");
    mod.adoptStored("maria", saved([theirs]));
    mod.adoptStored("pg", JSON.stringify({ consoles: [{ ...theirs, id: mine, profileId: "pg", sql: "viejo" }] }));
    const state = get(mod.queryConsoles);
    expect(state.consoles.map((item) => [item.id, item.sql])).toEqual([
      [mine, "SELECT 'mio'"],
      ["o", "SELECT 'otro'"],
    ]);
    expect(state.activeByProfile).toEqual({ pg: mine, maria: "o" });
    // Y si alla se cierran todas, aqui tambien.
    mod.adoptStored("maria", null);
    expect(get(mod.queryConsoles).consoles.map((item) => item.id)).toEqual([mine]);
  });

  it("no vuelve a escribir lo que adopta: dos ventanas no se lo devuelven sin fin", async () => {
    vi.useFakeTimers();
    const mod = await freshQueryConsoles();
    mod.setOwnSpace("pg");
    mod.createQueryConsole("pg");
    mod.flushConsolePersistence();
    const setItem = vi.spyOn(localStorage, "setItem");
    mod.adoptStored("maria", saved([theirs]));
    vi.advanceTimersByTime(3000);
    expect(setItem).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("dos ventanas que guardan y se cierran a la vez no se pierden nada", async () => {
    const storage = createMemoryStorage([
      [LEGACY, JSON.stringify({ consoles: [{ ...theirs, id: "a", profileId: "pg", sql: "a" }, { ...theirs, id: "b", sql: "b" }], activeByProfile: { pg: "a", maria: "b" }, nextOrdinal: 3 })],
    ]);
    vi.stubGlobal("localStorage", storage);
    vi.resetModules();
    const first = await importQueryConsoles();
    first.setOwnSpace("pg");
    vi.resetModules();
    const second = await importQueryConsoles();
    second.setOwnSpace("maria");
    // Ninguna llega a saber de la otra.
    first.updateQueryConsoleSql("a", "A nuevo");
    second.updateQueryConsoleSql("b", "B nuevo");
    first.flushConsolePersistence();
    second.flushConsolePersistence();
    expect([stored("pg").consoles[0].sql, stored("maria").consoles[0].sql]).toEqual(["A nuevo", "B nuevo"]);
    expect(storage.getItem(LEGACY)).toBeNull();
    vi.resetModules();
    const again = await importQueryConsoles();
    expect(get(again.queryConsoles).consoles.map((item) => item.sql).sort()).toEqual(["A nuevo", "B nuevo"]);
  });

  it("si no cabe ni la segunda vez, lo que otra ventana ya paso al formato nuevo se queda", async () => {
    const storage = createMemoryStorage([
      [LEGACY, JSON.stringify({ consoles: [{ ...theirs, id: "a", profileId: "pg", sql: "viejo" }, theirs], activeByProfile: {}, nextOrdinal: 3 })],
      [keyOf("pg"), JSON.stringify({ consoles: [{ ...theirs, id: "a", profileId: "pg", sql: "nuevo" }], activeByProfile: {}, nextOrdinal: 3 })],
    ]);
    const setItem = storage.setItem;
    storage.setItem = (key, value) => {
      if (key === keyOf("maria")) throw new Error("QuotaExceededError");
      setItem(key, value);
    };
    vi.stubGlobal("localStorage", storage);
    vi.resetModules();
    const mod = await importQueryConsoles();
    mod.createQueryConsole("maria");
    expect(mod.flushConsolePersistence()).toBe(false);
    expect(stored("pg").consoles[0].sql).toBe("nuevo");
    expect(storage.getItem(LEGACY)).not.toBeNull();
  });

  it("un texto grande de la clave antigua no pisa el corto de la nueva", async () => {
    vi.doMock("$lib/backend", () => ({ invoke: vi.fn((command: string) => Promise.resolve(command === "read_console_text" ? "viejo y largo" : null)) }));
    const base = { id: "a", profileId: "pg", title: "consola_1" };
    vi.stubGlobal("localStorage", createMemoryStorage([
      [LEGACY, JSON.stringify({ consoles: [{ ...base, sqlOnDisk: true, savedSame: true }], activeByProfile: {}, nextOrdinal: 2 })],
      [keyOf("pg"), JSON.stringify({ consoles: [{ ...base, sql: "nuevo", savedSame: true }], activeByProfile: {}, nextOrdinal: 2 })],
    ]));
    vi.resetModules();
    const mod = await importQueryConsoles();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(get(mod.queryConsoles).consoles.map((item) => item.sql)).toEqual(["nuevo"]);
  });

  it("con textos en disco en las dos claves, manda lo que dice la nueva", async () => {
    vi.doMock("$lib/backend", () => ({ invoke: vi.fn((command: string) => Promise.resolve(command === "read_console_text" ? "viejo y largo" : null)) }));
    const base = { id: "a", profileId: "pg", title: "consola_1" };
    vi.stubGlobal("localStorage", createMemoryStorage([
      [LEGACY, JSON.stringify({ consoles: [{ ...base, sqlOnDisk: true, savedSame: true }], activeByProfile: {}, nextOrdinal: 2 })],
      [keyOf("pg"), JSON.stringify({ consoles: [{ ...base, sql: "nuevo", savedOnDisk: true }], activeByProfile: {}, nextOrdinal: 2 })],
    ]));
    vi.resetModules();
    const mod = await importQueryConsoles();
    await vi.waitFor(() => expect(get(mod.queryConsoles).consoles[0].textPending).toBeUndefined());
    expect(get(mod.queryConsoles).consoles[0].sql).toBe("nuevo");
  });

  it("leer los textos de otro espacio no vuelve a escribirlo", async () => {
    vi.doMock("$lib/backend", () => ({ invoke: vi.fn((command: string) => Promise.resolve(command === "read_console_text" ? "grande" : null)) }));
    const storage = createMemoryStorage([
      [keyOf("maria"), JSON.stringify({ consoles: [{ id: "o", profileId: "maria", title: "consola_1", sqlOnDisk: true, savedSame: true, diskVersion: 5 }], activeByProfile: {}, nextOrdinal: 2 })],
    ]);
    vi.stubGlobal("localStorage", storage);
    vi.resetModules();
    const mod = await importQueryConsoles();
    await vi.waitFor(() => expect(get(mod.queryConsoles).consoles[0].sql).toBe("grande"));
    const setItem = vi.spyOn(storage, "setItem");
    mod.createQueryConsole("pg");
    mod.flushConsolePersistence();
    expect(setItem.mock.calls.map(([key]) => key)).toEqual([keyOf("pg")]);
  });

  it("si las dos copias no caben al pasar al formato nuevo, no se pierde la de antes", async () => {
    const legacy = JSON.stringify({ consoles: [{ ...theirs, sql: "x".repeat(600) }], activeByProfile: {}, nextOrdinal: 2 });
    for (const [room, kept] of [[1000, keyOf("maria")], [500, LEGACY]] as const) {
      const storage = createMemoryStorage([[LEGACY, legacy]]);
      const setItem = storage.setItem;
      const used = () => Array.from({ length: storage.length }, (_, index) => storage.getItem(storage.key(index)!)!.length).reduce((sum, size) => sum + size, 0);
      storage.setItem = (key, value) => {
        if (key !== LEGACY && used() + value.length > room) throw new Error("QuotaExceededError");
        setItem(key, value);
      };
      vi.stubGlobal("localStorage", storage);
      vi.resetModules();
      const mod = await importQueryConsoles();
      mod.flushConsolePersistence();
      expect(JSON.parse(storage.getItem(kept)!).consoles[0].sql).toHaveLength(600);
      expect(Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key) => key!.includes("query-consoles"))).toEqual([kept]);
    }
  });
});

describe("destinos dentro de un espacio", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  const targets = (mod: typeof import("./queryConsoles")) => get(mod.queryConsoles).consoles.map((item) => mod.targetOf(item));

  it("al pasar a otro espacio, un archivo cerrado conserva su conexion", async () => {
    vi.unstubAllGlobals();
    const mod = await freshQueryConsoles();
    mod.setSpaceHome("prod", "prod");
    mod.setSpaceMembers("prod", ["prod", "dev"]);
    const file = mod.openSqlFileConsole("prod", "/a.sql", "SELECT 1");
    mod.setQueryConsoleTarget(file, "dev");
    mod.closeQueryConsole("prod", file);
    mod.createQueryConsole("prod", "prod");

    mod.moveSpaceConsoles("prod", "cierre");
    mod.setSpaceHome("cierre", "prod");
    mod.setSpaceMembers("cierre", ["prod", "dev"]);

    const again = mod.openSqlFileConsole("cierre", "/a.sql", "SELECT 1");
    expect(mod.targetOf(get(mod.queryConsoles).consoles.find((item) => item.id === again)!)).toBe("dev");
  });

  it("el destino de un archivo se recuerda por espacio, no pasa a otro", async () => {
    const mod = await import("./queryConsoles");
    mod.setSpaceMembers("uno", ["dev", "prod"]);
    mod.setSpaceMembers("dos", ["dev", "prod"]);
    mod.setSpaceHome("dos", "dev");
    mod.setQueryConsoleTarget(mod.openSqlFileConsole("uno", "/a.sql", "SELECT 1"), "prod");
    const other = mod.openSqlFileConsole("dos", "/a.sql", "SELECT 1");
    expect(mod.targetOf(get(mod.queryConsoles).consoles.find((item) => item.id === other)!)).toBe("dev");
  });

  it("una conexion quitada no vuelve: consolas sin destino y tablas cerradas", async () => {
    const mod = await import("./queryConsoles");
    mod.setSpaceMembers("uno", ["dev", "prod"]);
    mod.createQueryConsole("uno", "prod");
    mod.openTableConsole("uno", "public", "items", "prod");
    expect(mod.dropQueryConsoleTarget("uno", "prod")).toHaveLength(1);
    expect(targets(mod)).toEqual([""]);
  });

  it("al reabrir un archivo conserva su destino; si se quito, no toma otro", async () => {
    const mod = await import("./queryConsoles");
    mod.setSpaceMembers("uno", ["dev", "prod"]);
    mod.createQueryConsole("uno", "dev");
    const open = () => mod.openSqlFileConsole("uno", "/a.sql", "SELECT 1");
    const targetOfFile = (id: string) => mod.targetOf(get(mod.queryConsoles).consoles.find((item) => item.id === id)!);
    mod.closeQueryConsole("uno", open());
    mod.createQueryConsole("uno", "prod");
    const again = open();
    expect(targetOfFile(again)).toBe("dev");
    mod.closeQueryConsole("uno", again);
    mod.setSpaceMembers("uno", ["prod"]);
    expect(targetOfFile(open())).toBe("");
  });
});

describe("un objeto renombrado desde el explorador", () => {
  it("sus pestañas de datos y de codigo lo siguen, y las de otra conexion no", async () => {
    const mod = await freshQueryConsoles();
    const data = mod.openTableConsole("p1", "s", "t");
    const other = mod.openTableConsole("p1", "s", "t", "otra");
    const trigger = mod.openSourceConsole("p1", { kind: "trigger", schema: "s", name: "g", arguments: "", table: "t" }, "p1");
    const same = mod.openSourceConsole("p1", { kind: "function", schema: "s", name: "t", arguments: "", table: "" }, "p1");
    const reread = mod.followRenamed("p1", { kind: "table", schema: "s", name: "t", arguments: "", table: "" }, "nueva");
    const tab = (id: string) => get(mod.queryConsoles).consoles.find((item) => item.id === id)!;
    expect([tab(data).title, tab(data).table?.name]).toEqual(["nueva", "nueva"]);
    expect(tab(other).table?.name).toBe("t");
    expect(tab(trigger).object?.table).toBe("nueva");
    expect(tab(same).object?.name).toBe("t");
    expect(reread).toEqual([trigger]);
    expect(get(mod.tablesChanged)).toEqual({ ids: [data] });
  });
});
