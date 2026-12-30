import { get } from "svelte/store";
import { beforeEach, expect, it, vi } from "vitest";
import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import { reportContent, rowsOf } from "./fixtures";
import { readDefinition } from "./validate";

const disk = vi.hoisted(() => ({ calls: [] as { command: string; args: any }[], fail: null as unknown, saved: null as any }));
vi.mock("$lib/backend", () => ({
  backendText: String,
  invoke: vi.fn(async (command: string, args: any) => {
    disk.calls.push({ command, args });
    if (command === "save_report") {
      if (disk.fail) throw disk.fail;
      const { content, baseVersion, ...rest } = args.request;
      disk.saved = { manifest: { ...rest, version: baseVersion + 1 }, content: JSON.parse(JSON.stringify(content)) };
      return disk.saved.manifest;
    }
    if (command === "list_saved_reports") return disk.saved ? [disk.saved.manifest] : [];
    if (command === "read_saved_report") return disk.saved;
  }),
}));
vi.mock("./reports", async () => {
  const { createSurfaces } = await import("./surfaces");
  let next = 0;
  const read = async (sql: string) =>
    sql.includes("monthly") ? rowsOf(["month", "total"], ["2026-01", "7"]) : sql.includes("customers") ? rowsOf(["city"], ["Quito"]) : rowsOf(["name", "total"], ["Secreta S. A.", "7"]);
  return {
    surfaces: createSurfaces(
      { connect: () => ({ source: 1, read, count: async () => null }), lexical: () => STANDARD_LEXICAL },
      { open: () => `s${++next}`, close: () => {}, rename: () => {} },
      () => ++next,
    ),
  };
});

const { openSaved, readStored, refreshSaved, savedReports, saveSurface } = await import("./saved");
const { surfaces } = await import("./reports");
const { isSaved } = await import("./surfaces");

const uses = () => disk.calls.filter((call) => call.command === "log_report_use").map((call) => call.args.used);
beforeEach(() => {
  for (const id of Object.keys(get(surfaces))) surfaces.forget(id);
  Object.assign(disk, { calls: [], fail: null, saved: null });
});
const create = () => surfaces.create(readDefinition("report", reportContent(), STANDARD_LEXICAL));

it("guarda la definicion y lo elegido, nunca una fila", async () => {
  const { id } = await create();
  await surfaces.setValues(id, { values: { month: "2026-02" } });
  await saveSurface(id, "p1");
  expect(isSaved(surfaces.find(id)!)).toBe(true);
  expect(get(savedReports).items).toHaveLength(1);
  expect(disk.saved.content.values.month).toBe("2026-02");
  expect(JSON.stringify(disk.calls)).not.toContain("Secreta");
  // Otra vez sin cambios no crea otra version.
  await saveSurface(id, "p1");
  expect(disk.calls.filter((call) => call.command === "save_report")).toHaveLength(1);
});

it("dos guardados seguidos son uno", async () => {
  const { id } = await create();
  await Promise.all([saveSurface(id, "p1"), saveSurface(id, "p1")]);
  expect(disk.calls.filter((call) => call.command === "save_report")).toHaveLength(1);
});

it("cambiar algo la deja sin guardar, deshacer la vuelve a dejar guardada", async () => {
  const { id } = await create();
  await saveSurface(id, "p1");
  surfaces.rename(id, "Otro nombre");
  expect(isSaved(surfaces.find(id)!)).toBe(false);
  surfaces.undo(id);
  expect(isSaved(surfaces.find(id)!)).toBe(true);
  surfaces.redo(id);
  await saveSurface(id, "p1");
  expect(surfaces.find(id)!.saved!.version).toBe(2);
});

it("al reabrirla vuelve a leer la base y no cambia la version", async () => {
  const { id } = await create();
  await surfaces.setValues(id, { values: { month: "2026-02" } });
  await saveSurface(id, "p1");
  surfaces.forget(id);
  const before = JSON.stringify(disk.saved);
  await openSaved(disk.saved.manifest);
  const [opened] = Object.values(get(surfaces));
  expect(opened).toMatchObject({ values: { month: "2026-02" }, saved: { version: 1 } });
  expect(isSaved(opened)).toBe(true);
  expect(JSON.stringify(disk.saved)).toBe(before);
  expect(uses().at(-1)).toMatchObject({ version: 1, event: "run", error: null });
  expect(JSON.stringify(uses())).not.toContain("Secreta");
  // Ya abierta, no se abre dos veces.
  await openSaved(disk.saved.manifest);
  expect(Object.keys(get(surfaces))).toHaveLength(1);
});

it("si otra ventana la cambio, lo de aqui queda para guardarlo como copia", async () => {
  const { translate } = await import("$lib/i18n");
  const { id } = await create();
  await saveSurface(id, "p1");
  const first = disk.saved.manifest.id;
  surfaces.rename(id, "Mio");
  disk.fail = translate("backend.report.savedElsewhere");
  await expect(saveSurface(id, "p1")).rejects.toBe(disk.fail);
  disk.fail = null;
  await saveSurface(id, "p1");
  expect(disk.saved.manifest).toMatchObject({ title: "Mio", version: 1 });
  expect(disk.saved.manifest.id).not.toBe(first);
});

it("lo que otra ventana quito deja de decir que esta guardado", async () => {
  const { id } = await create();
  await saveSurface(id, "p1");
  disk.saved = null;
  await refreshSaved("p1");
  expect(surfaces.find(id)!.saved).toBeNull();
  await saveSurface(id, "p1");
  expect(isSaved(surfaces.find(id)!)).toBe(true);
});

it("abrir dos veces seguidas abre una pestaña", async () => {
  const { id } = await create();
  await saveSurface(id, "p1");
  surfaces.forget(id);
  await Promise.all([openSaved(disk.saved.manifest), openSaved(disk.saved.manifest)]);
  expect(Object.keys(get(surfaces))).toHaveLength(1);
});

it("si una ciudad guardada ya no existe, el mes guardado se conserva", async () => {
  const { id } = await create();
  await surfaces.setValues(id, { values: { month: "2026-02", city: "Quito" } });
  await saveSurface(id, "p1");
  surfaces.forget(id);
  disk.saved.content.values.city = "Atlantida";
  await openSaved(disk.saved.manifest);
  expect(Object.values(get(surfaces))[0].values).toEqual({ month: "2026-02", city: null });
});

it("si tampoco existe el valor inicial, se abre con todos", async () => {
  const content = reportContent();
  Object.assign(content.parameters[1], { value: "Quito" });
  const { id } = await surfaces.create(readDefinition("report", content, STANDARD_LEXICAL));
  await saveSurface(id, "p1");
  surfaces.forget(id);
  disk.saved.content.definition.parameters[1].value = "Perdida";
  disk.saved.content.values.city = "Atlantida";
  await openSaved(disk.saved.manifest);
  expect(Object.values(get(surfaces))[0].values.city).toBeNull();
});

it("lo que cambio sin guardar no se anota como la version guardada", async () => {
  const { id } = await create();
  await saveSurface(id, "p1");
  surfaces.rename(id, "Otro");
  const before = uses().length;
  await surfaces.setValues(id, { values: { month: "2026-02" } });
  expect(uses()).toHaveLength(before);
});

it("deshacer vuelve con la hora de aquella lectura y no cuenta como otra", async () => {
  const { id, at } = await create();
  await saveSurface(id, "p1");
  await surfaces.setValues(id, { values: { month: "2026-02" } });
  const before = uses().length;
  surfaces.undo(id);
  expect(surfaces.find(id)!.at).toBe(at);
  surfaces.redo(id);
  expect(uses()).toHaveLength(before);
});

it("un nombre escrito por el usuario se puede volver a leer", async () => {
  const { id } = await create();
  surfaces.rename(id, `Cobros\t2026 ${"a".repeat(47)}😀 y mas`);
  const { title } = surfaces.find(id)!.definition;
  expect(title).toBe(`Cobros 2026 ${"a".repeat(47)}`);
  await saveSurface(id, "p1");
  expect(readStored(disk.saved.content, STANDARD_LEXICAL).definition.title).toBe(title);
  // Mientras carga, el nombre nuevo espera y no se pierde.
  const loading = surfaces.setValues(id, { values: { month: "2026-03" } });
  surfaces.rename(id, "Mientras carga");
  await loading;
  await Promise.resolve();
  expect(surfaces.find(id)!.definition.title).toBe("Mientras carga");
});

it("un archivo tocado a mano se comprueba como lo del agente", () => {
  const definition = readDefinition("report", reportContent(), STANDARD_LEXICAL);
  const read = (content: unknown) => readStored(content, STANDARD_LEXICAL);
  expect(read({ definition, values: { month: "1999-01", city: 5, otro: "x" }, compare: "si", sources: { a: { sql: 1 } } })).toMatchObject({
    values: { month: "2026-01", city: null },
    compare: false,
    sources: {},
  });
  for (const bad of [null, {}, { definition: { ...definition, schemaVersion: 2 } }, { definition: { ...definition, nodes: [{ id: "x", type: "script" }] } }]) {
    expect(() => read(bad)).toThrow();
  }
});

it("tras guardar, la lista del espacio sigue con todas sus conexiones", async () => {
  await refreshSaved(["p1", "p2"]);
  disk.calls.length = 0;
  await refreshSaved("p2");
  expect(disk.calls.map((call) => call.args.profile)).toEqual(["p1", "p2"]);
  expect(get(savedReports).profileId).toBe("p1 p2");
});
