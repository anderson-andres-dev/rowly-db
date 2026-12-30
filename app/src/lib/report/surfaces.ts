// Los reportes y explicaciones abiertos: su definicion, sus valores, sus datos
// y su historial. Es el unico dueño de ese estado; la pestaña es de
// stores/queryConsoles.ts y lo que se dibuja, de components/report.
//
// Una sola carga a la vez por superficie: otra la reemplaza. Lo que se ve
// cambia solo cuando la carga termino entera; hasta entonces, y si falla,
// queda lo anterior.
import type { SqlLexical } from "$lib/sqlStatements";
import { get, writable, type Readable } from "svelte/store";
import { bindingErrors, isBlank, options as optionValues, points, type Dataset } from "./data";
import { applyOperations } from "./patch";
import { shiftMonth } from "./periods";
import {
  datasetsOf,
  type MonthParameter,
  type ParameterValue,
  type ReportDefinition,
  type ReportNode,
  type SurfaceDefinition,
} from "./schema";
import { cleanTitle, Invalid, usedNames } from "./validate";

export type Values = Record<string, ParameterValue>;

// Un valor con tipo, como lo recibe el backend (TypedValue en Rust).
export type BoundValue = { type: "text" | "date"; value: string } | { type: "null" };

export interface DatasetFailure {
  // Para el usuario.
  message: string;
  offline: boolean;
  // Para el agente, sin valores de las filas.
  agent: { code: string; message: string; details?: unknown };
}

// La conexion que lee: se toma una vez por carga, para no juntar en un reporte
// datos de dos bases.
export interface Reader {
  // Cual es; null si no hay.
  source: number | null;
  read: ReadDataset;
  // Cuantas filas hay en uno que llego cortado; null si no se pudo contar.
  count(...query: Parameters<ReadDataset>): Promise<number | null>;
}

export interface SurfaceData {
  // La del perfil pedido; sin el, la principal de la ventana.
  connect(connection: string | null): Reader;
  // Como se escribe SQL en el motor de esa conexion.
  lexical(connection?: string | null): SqlLexical;
}

export type ReadDataset = (sql: string, params: Record<string, BoundValue>, signal: AbortSignal) => Promise<Dataset | DatasetFailure>;

interface Content {
  definition: SurfaceDefinition;
  values: Values;
  compare: boolean;
  data: Record<string, Dataset>;
  // Los mismos datasets un mes antes, los que hacen falta.
  previous: Record<string, Dataset>;
  // El SQL que explica cada pieza, tal como estaba.
  sources: Record<string, { tabId: string; sql: string; title: string }>;
  lexical: SqlLexical;
  // El perfil de la conexion que lee; null, la principal de la ventana.
  connection: string | null;
  // De que conexion salieron los datos.
  source: number | null;
}

// Lo que se vio, con la hora en que se leyo.
type Seen = Content & { at: number | null };

// Lo que se pide antes de leerlo.
type Target = Omit<Content, "data" | "previous" | "source">;

export interface Notice {
  kind: "failed" | "cancelled" | "offline";
  message: string;
  // Lo que se pedia, para reintentarlo.
  values: Values;
  compare: boolean;
}

// Lo que el agente avisa que esta cambiando, antes de mandarlo. Un id que no
// existe es una pieza nueva; `page`, la pagina entera.
export interface Pending {
  nodes: string[];
  page: boolean;
}

export interface Surface extends Content {
  id: string;
  // Sube con cada cambio de la definicion: el agente parte de una.
  revision: number;
  busy: null | {
    what: "create" | "values" | "agent";
    // Al crear: se consulta y despues se dibuja.
    drawing: boolean;
    // Las piezas que esperan datos nuevos.
    nodes: string[];
    values: Values;
    compare: boolean;
  };
  // Aparte de `busy`: el usuario sigue usando el reporte mientras.
  pending: Pending | null;
  notice: Notice | null;
  // Cuando se leyo lo que se ve.
  at: number | null;
  selected: string | null;
  // Las que el agente acaba de cambiar.
  touched: string[];
  // La primera de ellas que no existia: alli se lleva la vista.
  added: string | null;
  // Recien creada: entra animada una vez.
  fresh: boolean;
  past: Seen[];
  future: Seen[];
  // El ultimo mes o filtro con datos, para volver desde uno vacio.
  full: Values | null;
  // Lo guardado en disco del que viene, y como era (contentKey).
  saved: (OnDisk & { key: string }) | null;
}

// Cual es en disco, y de que conexion.
export interface OnDisk {
  id: string;
  version: number;
  profile: string;
}

// Lo que se guarda de un reporte: la definicion y lo elegido, nunca los datos.
export type Stored = Pick<Content, "definition" | "values" | "compare" | "sources">;

const contentKey = ({ definition, values, compare }: Stored) => JSON.stringify([definition, values, compare]);

// Lo del mes anterior, solo si se compara y las dos lecturas estan enteras.
export function previousOf(surface: Surface, dataset: string): Dataset | null {
  const previous = surface.previous[dataset];
  return surface.compare && previous && !previous.truncated && !surface.data[dataset].truncated ? previous : null;
}

// La definicion es la guardada, aunque se este viendo otro mes.
export const isSavedDefinition = (surface: Surface) => surface.saved?.key.startsWith(`${JSON.stringify([surface.definition]).slice(0, -1)},`) ?? false;

// Lo que se ve es lo que hay en disco.
export const isSaved = (surface: Surface) => surface.saved?.key === contentKey(surface);

// La carga no llego a aplicarse: el usuario la detuvo u otra la reemplazo.
export class Interrupted extends Error {
  constructor(readonly reason: "cancelled" | "replaced" | "closed") {
    super(reason);
  }
}

export class ReadFailed extends Error {
  constructor(
    readonly dataset: string,
    readonly failure: DatasetFailure,
  ) {
    super(failure.message);
  }
}

const MAX_HISTORY = 20;
const MAX_PARALLEL = 3;
// Lo que dura el destello de una pieza cambiada.
const TOUCH_MS = 1800;
// Un aviso sin update_report no se queda girando.
export const PENDING_MS = 120_000;

async function inParallel(jobs: (() => Promise<void>)[]): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) await jobs[next++]();
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, jobs.length) }, worker));
}

const isFailure = (result: Dataset | DatasetFailure): result is DatasetFailure => "agent" in result;

// Detener no espera a que conteste quien trabaja.
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    work.then(resolve, reject);
  });
}

export function monthParameter(definition: SurfaceDefinition): MonthParameter | undefined {
  return definition.kind === "report" ? definition.parameters.find((item): item is MonthParameter => item.type === "month") : undefined;
}

// Las variaciones se ven salvo que el reporte ofrezca comparar y este apagado.
export const comparing = ({ definition, compare }: Pick<Surface, "definition" | "compare">): boolean => definition.kind === "report" && (definition.compare === undefined || compare);

// La conclusion recien escrita queda atada a los valores con que se escribio.
export function signed(definition: SurfaceDefinition, values: Values, at: number): SurfaceDefinition {
  if (definition.kind !== "report" || !definition.finding || definition.written) return definition;
  return { ...definition, written: { at: new Date(at).toISOString(), values } };
}

// La conclusion, si habla de lo que se ve; `since`, si los datos se leyeron
// otro dia y pueden haber cambiado.
export function findingOf({ definition, values, at }: Pick<Surface, "definition" | "values" | "at">): { text: string; since: Date | null } | null {
  if (definition.kind !== "report" || !definition.finding || !definition.written) return null;
  const { written, finding } = definition;
  if (definition.parameters.some((item) => (written.values[item.id] ?? null) !== (values[item.id] ?? null))) return null;
  const since = new Date(written.at);
  return { text: finding, since: at !== null && new Date(at).toDateString() !== since.toDateString() ? since : null };
}

function initialValues(definition: SurfaceDefinition): Values {
  return definition.kind === "report" ? Object.fromEntries(definition.parameters.map((item) => [item.id, item.value ?? null])) : {};
}

// Los `:nombre` de una consulta con su valor. Solo los que usa.
export function bindings(definition: ReportDefinition, sql: string, values: Values, lexical: SqlLexical): Record<string, BoundValue> {
  const all: Record<string, BoundValue> = {};
  for (const parameter of definition.parameters) {
    const value = values[parameter.id] ?? null;
    if (parameter.type === "month") {
      all[`${parameter.id}_from`] = { type: "date", value: `${value}-01` };
      all[`${parameter.id}_to`] = { type: "date", value: `${shiftMonth(value!, 1)}-01` };
    } else all[parameter.id] = value === null ? { type: "null" } : { type: "text", value };
  }
  const used = usedNames(sql, lexical);
  return Object.fromEntries(Object.entries(all).filter(([name]) => used.has(name)));
}

// Los datasets de los que hace falta tambien el mes anterior.
function comparedDatasets(definition: ReportDefinition, compare: boolean, lexical: SqlLexical): string[] {
  const month = monthParameter(definition);
  if (!month) return [];
  const wanted = definition.nodes.flatMap((node) => (node.type === "metric" || node.type === "figures" || (compare && node.type === "barList") ? datasetsOf(node) : []));
  return [...new Set(wanted)].filter((id) => usedNames(definition.datasets.find((item) => item.id === id)!.sql, lexical).has(`${month.id}_from`));
}

// Sin datos para estos valores: lo que depende de ellos llego vacio.
export function isEmpty(content: Pick<Content, "definition" | "data" | "lexical">): boolean {
  if (content.definition.kind !== "report") return false;
  const { definition, data } = content;
  const metric = definition.nodes.find((node) => node.type === "metric");
  const shown = [...new Set(definition.nodes.flatMap(datasetsOf))];
  const dependent = shown.filter((id) => usedNames(definition.datasets.find((item) => item.id === id)!.sql, content.lexical).size > 0);
  const decisive = metric ? datasetsOf(metric) : dependent.length > 0 ? dependent : shown;
  return decisive.length > 0 && decisive.every((id) => data[id] && isBlank(data[id]));
}

export interface SurfaceTabs {
  open(definition: SurfaceDefinition, connection: string | null): string;
  close(id: string): void;
  rename(id: string, title: string): void;
}

export function createSurfaces(from: SurfaceData, tabs: SurfaceTabs, now: () => number = Date.now) {
  const store = writable<Record<string, Surface>>({});
  const loads = new Map<string, AbortController>();
  const glows = new Map<string, ReturnType<typeof setTimeout>>();
  const expiries = new Map<string, ReturnType<typeof setTimeout>>();
  const counts = new Map<string, { controller: AbortController; done: Promise<void> }>();
  // Los que ya se intento contar: no se insiste con cada cambio.
  const counted = new WeakSet<Dataset>();
  // Los trabajos que el usuario detuvo: su update_report ya no entra.
  const stopped = new Set<string>();

  const find = (id: string): Surface | undefined => get(store)[id];
  function change(id: string, next: Partial<Surface>) {
    store.update((all) => (all[id] ? { ...all, [id]: { ...all[id], ...next } } : all));
  }

  function announce(id: string, pending: Pending | null) {
    clearTimeout(expiries.get(id));
    expiries.delete(id);
    if (pending) expiries.set(id, setTimeout(() => announce(id, null), PENDING_MS));
    change(id, { pending });
  }

  function beginUpdate(id: string, nodes: string[]) {
    stopped.delete(id);
    clearTimeout(glows.get(id));
    change(id, { touched: [] });
    announce(id, { nodes: [...new Set(nodes)], page: nodes.length === 0 });
  }

  function begin(id: string): AbortController {
    loads.get(id)?.abort(new Interrupted("replaced"));
    const controller = new AbortController();
    loads.set(id, controller);
    return controller;
  }

  // Lee lo que cambia respecto de `known` y devuelve el contenido entero.
  async function load(
    target: Target,
    known: Content | null,
    signal: AbortSignal,
    fresh: boolean,
  ): Promise<Content> {
    if (target.definition.kind !== "report") return { ...target, data: {}, previous: {}, source: null };
    const { source, read } = from.connect(target.connection);
    // Lo leido en otra conexion no vale para esta.
    if (known && source !== null && known.source !== source) known = null;
    const definition = target.definition;
    const month = monthParameter(definition);
    const before = month ? { ...target.values, [month.id]: shiftMonth(target.values[month.id]!, -1) } : target.values;
    const compared = comparedDatasets(definition, target.compare, target.lexical);
    const data: Record<string, Dataset> = {};
    const previous: Record<string, Dataset> = {};

    const same = (id: string, values: Values, previousValues: Values) => {
      if (!known || known.definition.kind !== "report") return false;
      const old = known.definition.datasets.find((item) => item.id === id);
      const sql = definition.datasets.find((item) => item.id === id)!.sql;
      return (
        old?.sql === sql &&
        JSON.stringify(bindings(known.definition, sql, previousValues, target.lexical)) === JSON.stringify(bindings(definition, sql, values, target.lexical))
      );
    };
    const knownMonth = known && monthParameter(known.definition);
    const knownBefore = known && knownMonth ? { ...known.values, [knownMonth.id]: shiftMonth(known.values[knownMonth.id]!, -1) } : known?.values;

    const jobs: (() => Promise<void>)[] = [];
    const schedule = (id: string, values: Values, into: Record<string, Dataset>, optional: boolean) => {
      const { sql } = definition.datasets.find((item) => item.id === id)!;
      jobs.push(async () => {
        const result = await untilAborted(read(sql, bindings(definition, sql, values, target.lexical), signal), signal);
        signal.throwIfAborted();
        if (!isFailure(result)) into[id] = result;
        else if (!optional) throw new ReadFailed(id, result);
      });
    };
    for (const { id } of definition.datasets) {
      if (!fresh && known?.data[id] && same(id, target.values, known.values)) data[id] = known.data[id];
      else schedule(id, target.values, data, false);
    }
    for (const id of compared) {
      if (!fresh && known?.previous[id] && same(id, before, knownBefore!)) previous[id] = known.previous[id];
      // Sin el mes anterior solo falta la variacion, salvo que se compare.
      else schedule(id, before, previous, !target.compare);
    }

    await inParallel(jobs);

    const errors = definition.nodes.flatMap((node) => bindingErrors(node, data));
    const gone: string[] = [];
    for (const parameter of definition.parameters) {
      if (parameter.type !== "choice" || !parameter.optionsFrom) continue;
      const { dataset, column } = parameter.optionsFrom;
      const value = target.values[parameter.id] ?? null;
      if (!data[dataset].columns.some((name) => name.toLowerCase() === column.toLowerCase())) {
        errors.push(`parameters.${parameter.id}: the dataset "${dataset}" has no column "${column}".`);
      } else if (value !== null && !optionValues(data[dataset], column).includes(value)) {
        errors.push(`parameters.${parameter.id}: the value is not one of its options.`);
        gone.push(parameter.id);
      }
    }
    if (errors.length > 0) throw new Invalid(errors, errors.length === gone.length ? gone : []);
    return { ...target, data, previous, source: known && source === null ? known.source : source };
  }

  // Las filas ya se ven; cuantas hay en total llega despues. Se anota en el
  // mismo dataset: es una nota, y con otro los graficos se dibujarian de nuevo.
  function countRows(id: string) {
    counts.get(id)?.controller.abort();
    counts.delete(id);
    const surface = find(id);
    if (surface?.definition.kind !== "report") return;
    const { definition, values, lexical, data } = surface;
    const missing = definition.datasets.filter((item) => data[item.id]?.truncated && data[item.id].total === null && !counted.has(data[item.id]));
    if (missing.length === 0) return;
    const { source, count } = from.connect(surface.connection);
    // Con otra conexion delante, contaria otra base.
    if (source === null || source !== surface.source) return;
    const controller = new AbortController();
    const done = inParallel(missing.map(({ id: name, sql }) => async () => {
      const { signal } = controller;
      if (signal.aborted) return;
      const total = await count(sql, bindings(definition, sql, values, lexical), signal).catch(() => null);
      if (signal.aborted) return;
      counted.add(data[name]);
      if (total === null) return;
      data[name].total = total;
      change(id, {});
    })).finally(() => {
      if (counts.get(id)?.controller === controller) counts.delete(id);
    });
    counts.set(id, { controller, done });
  }

  // Corre una carga y aplica su resultado, si sigue siendo la vigente.
  async function run(
    id: string,
    target: Target,
    options: { known: Content | null; fresh?: boolean; signal?: AbortSignal; prepare?: () => Promise<unknown> },
  ): Promise<Content> {
    const controller = begin(id);
    const stop = () => controller.abort(new Interrupted("cancelled"));
    if (options.signal?.aborted) stop();
    options.signal?.addEventListener("abort", stop, { once: true });
    try {
      controller.signal.throwIfAborted();
      const content = await load(target, options.known, controller.signal, options.fresh ?? false);
      controller.signal.throwIfAborted();
      if (options.prepare) await untilAborted(options.prepare(), controller.signal);
      return content;
    } catch (error) {
      // Las lecturas hermanas de la que fallo ya no sirven.
      const reason: unknown = controller.signal.aborted ? controller.signal.reason : error;
      controller.abort(new Interrupted("replaced"));
      throw reason;
    } finally {
      options.signal?.removeEventListener("abort", stop);
      if (loads.get(id) === controller) loads.delete(id);
    }
  }

  const contentOf = ({ definition, values, compare, data, previous, sources, lexical, connection, source, at }: Surface): Seen => ({ definition, values, compare, data, previous, sources, lexical, connection, source, at });

  // Lo nuevo pasa a verse; lo anterior queda para deshacer.
  function apply(id: string, content: Content, extra: Partial<Surface> = {}) {
    const surface = find(id);
    if (!surface) return;
    change(id, {
      ...content,
      busy: null,
      notice: null,
      at: now(),
      past: [...surface.past, contentOf(surface)].slice(-MAX_HISTORY),
      future: [],
      full: isEmpty(content) ? surface.full : content.values,
      selected: content.definition.nodes.some((node) => node.id === surface.selected) ? surface.selected : null,
      ...extra,
    });
    countRows(id);
  }

  // Las piezas que cambian si cambian estos valores.
  function affected(surface: Surface, values: Values, compare: boolean): string[] {
    const { definition } = surface;
    if (definition.kind !== "report") return [];
    const changed = new Set(definition.parameters.filter((item) => values[item.id] !== surface.values[item.id]).map((item) => item.id));
    return definition.nodes
      .filter((node) => {
        if (compare !== surface.compare && node.type === "barList") return true;
        return datasetsOf(node).some((id) => {
          const used = usedNames(definition.datasets.find((item) => item.id === id)!.sql, surface.lexical);
          return [...changed].some((name) => used.has(name) || used.has(`${name}_from`) || used.has(`${name}_to`));
        });
      })
      .map((node) => node.id);
  }

  // El usuario cambia un parametro: Rowly vuelve a leer, sin el agente.
  async function setValues(id: string, patch: { values?: Values; compare?: boolean }): Promise<void> {
    const surface = find(id);
    if (!surface || surface.busy?.what === "create") return;
    // Sobre lo que el usuario ya estaba pidiendo, si aun no llego. Lo que pedia
    // el agente se descarta entero.
    const asked = surface.busy?.what === "values" ? surface.busy : surface;
    const values = { ...asked.values, ...patch.values };
    const compare = patch.compare ?? asked.compare;
    if (JSON.stringify(values) === JSON.stringify(surface.values) && compare === surface.compare && !surface.notice) {
      // De vuelta a lo que se ve: lo que se estaba leyendo sobra.
      loads.get(id)?.abort(new Interrupted("replaced"));
      change(id, { busy: null, touched: [] });
      return;
    }
    const busy = { what: "values" as const, drawing: false, nodes: affected(surface, values, compare), values, compare };
    const started = run(id, { definition: surface.definition, values, compare, sources: surface.sources, lexical: surface.lexical, connection: surface.connection }, { known: contentOf(surface) });
    change(id, { busy, notice: null });
    try {
      apply(id, await started);
    } catch (error) {
      if (error instanceof Interrupted && error.reason !== "cancelled") return;
      const kind = error instanceof Interrupted ? "cancelled" : error instanceof ReadFailed && error.failure.offline ? "offline" : "failed";
      change(id, { busy: null, notice: { kind, message: error instanceof ReadFailed ? error.message : "", values, compare } });
    }
  }

  function retry(id: string) {
    const notice = find(id)?.notice;
    if (notice) void setValues(id, { values: notice.values, compare: notice.compare });
  }

  // Primero lo que pidio el usuario; si no, el trabajo del agente.
  function cancel(id: string) {
    const surface = find(id);
    if (surface?.busy?.what !== "values" && (surface?.pending || surface?.busy?.what === "agent")) {
      stopped.add(id);
      announce(id, null);
    }
    loads.get(id)?.abort(new Interrupted("cancelled"));
  }

  function forget(id: string) {
    loads.get(id)?.abort(new Interrupted("closed"));
    counts.get(id)?.controller.abort();
    counts.delete(id);
    clearTimeout(glows.get(id));
    glows.delete(id);
    clearTimeout(expiries.get(id));
    expiries.delete(id);
    stopped.delete(id);
    if (find(id)) store.update(({ [id]: _closed, ...rest }) => rest);
  }

  // La abre y la llena. Si no llega a tener datos, no queda pestaña.
  async function create(
    definition: SurfaceDefinition,
    options: {
      signal?: AbortSignal;
      sources?: Surface["sources"];
      prepare?: () => Promise<unknown>;
      // La conexion que lee.
      connection?: string | null;
      // Una guardada se abre con lo que tenia elegido.
      stored?: Omit<Stored, "definition" | "sources"> & OnDisk;
    } = {},
  ): Promise<Surface> {
    const { stored } = options;
    if (!stored && definition.kind === "report") {
      const { written: _written, ...own } = definition;
      definition = signed(own, initialValues(own), now());
    }
    const connection = options.connection ?? null;
    const id = tabs.open(definition, connection);
    const target = {
      definition,
      values: stored?.values ?? initialValues(definition),
      compare: stored?.compare ?? ((definition.kind === "report" && definition.compare) || false),
      sources: options.sources ?? {},
      lexical: from.lexical(connection),
      connection,
    };
    const saved = stored ? { id: stored.id, version: stored.version, profile: stored.profile, key: contentKey(target) } : null;
    const busy = { what: "create" as const, drawing: false, nodes: [], values: target.values, compare: target.compare };
    const surface: Surface = {
      ...target, id, data: {}, previous: {}, source: null, revision: 1, busy, pending: null, notice: null, at: null, selected: null, touched: [], added: null, fresh: true,
      past: [], future: [], full: null, saved,
    };
    store.update((all) => ({ ...all, [id]: surface }));
    try {
      const { prepare, signal } = options;
      const draw = prepare && (() => (change(id, { busy: { ...busy, drawing: true } }), prepare()));
      const initial = initialValues(definition);
      // Lo que se habia elegido puede no estar ya en la base: vuelve al inicial
      // y, si tampoco esta, a todos. Lo demas queda.
      const attempt = (values: Values): Promise<Content> =>
        run(id, { ...target, values }, { known: null, signal, prepare: draw }).catch((error: unknown) => {
          if (!stored || !(error instanceof Invalid) || error.gone.length === 0) throw error;
          const next = Object.fromEntries(error.gone.map((name) => [name, values[name] === initial[name] ? null : initial[name]]));
          return attempt({ ...values, ...next });
        });
      const content = await attempt(target.values);
      if (!find(id)) throw new Interrupted("closed");
      change(id, { ...content, busy: null, at: now(), full: isEmpty(content) ? null : content.values });
      countRows(id);
      return find(id)!;
    } catch (error) {
      if (find(id)) {
        forget(id);
        tabs.close(id);
      }
      throw error;
    }
  }

  // Los cambios del agente sobre una revision, todos o ninguno.
  async function update(
    id: string,
    operations: unknown[],
    options: {
      signal?: AbortSignal;
      sources?: (definition: SurfaceDefinition, current: Surface) => Surface["sources"];
      // Lo que hace falta para dibujar lo nuevo.
      prepare?: (definition: SurfaceDefinition) => Promise<unknown> | undefined;
    } = {},
  ): Promise<Surface> {
    if (stopped.has(id)) throw new Interrupted("cancelled");
    const surface = find(id)!;
    const patched = applyOperations(surface.definition, operations, surface.lexical);
    const known = initialValues(patched.definition);
    // Lo que el usuario eligio se conserva mientras siga valiendo.
    for (const name of Object.keys(known)) {
      const parameter = patched.definition.kind === "report" && patched.definition.parameters.find((item) => item.id === name);
      const old = surface.definition.kind === "report" && surface.definition.parameters.find((item) => item.id === name);
      if (parameter && old && JSON.stringify(parameter) === JSON.stringify(old)) known[name] = surface.values[name];
    }
    const values = { ...known, ...patched.values };
    patched.definition = signed(patched.definition, values, now());
    const compare = patched.compare ?? (monthParameter(patched.definition) ? surface.compare : false);
    const sources = options.sources?.(patched.definition, surface) ?? surface.sources;
    const touched = [...new Set([...patched.touched, ...affected({ ...surface, definition: patched.definition }, values, compare)])];
    // El loader del aviso sigue en las mismas piezas y suma las que tocan.
    const nodes = [...new Set([...(surface.pending?.nodes ?? []), ...touched])];
    const busy = { what: "agent" as const, drawing: false, nodes, values, compare };
    clearTimeout(glows.get(id));
    clearTimeout(expiries.get(id));
    const prepare = options.prepare && (async () => options.prepare!(patched.definition));
    const started = run(id, { definition: patched.definition, values, compare, sources, lexical: surface.lexical, connection: surface.connection }, { known: contentOf(surface), signal: options.signal, prepare });
    change(id, { busy, touched: [], notice: null });
    try {
      const content = await started;
      if (!find(id)) throw new Interrupted("closed");
      const before = new Set(surface.definition.nodes.map((node) => node.id));
      const added = patched.touched.find((node) => !before.has(node)) ?? null;
      apply(id, content, { revision: surface.revision + 1, touched, added, pending: null });
      tabs.rename(id, content.definition.title);
      glows.set(id, setTimeout(() => change(id, { touched: [], added: null }), TOUCH_MS));
      return find(id)!;
    } catch (error) {
      const reason = error instanceof Interrupted ? error.reason : null;
      // Si la reemplazo un cambio del usuario, `busy` ya es del suyo.
      if (reason !== "replaced") change(id, { busy: null });
      // El agente corrige y reenvia: el aviso sigue, salvo que se detenga.
      announce(id, reason === "cancelled" ? null : (find(id)?.pending ?? null));
      throw error;
    }
  }

  // El usuario dibuja una pieza de otra forma: los datos son los que hay.
  function redraw(id: string, node: ReportNode) {
    const surface = find(id);
    if (!surface || surface.busy || surface.definition.kind !== "report") return;
    const { definition } = applyOperations(surface.definition, [{ op: "putNode", node }], surface.lexical);
    change(id, {
      definition,
      revision: surface.revision + 1,
      past: [...surface.past, contentOf(surface)].slice(-MAX_HISTORY),
      future: [],
    });
  }

  // El usuario le cambia el nombre: es un cambio como otro.
  function rename(id: string, title: string) {
    const surface = find(id);
    const name = cleanTitle(title);
    if (!surface || name === "" || name === surface.definition.title) return;
    if (surface.busy) {
      // Lo que se carga trae su titulo: el del usuario va despues.
      const stop = store.subscribe((all) => {
        if (!all[id]?.busy) queueMicrotask(() => (stop(), rename(id, title)));
      });
      return;
    }
    change(id, {
      definition: { ...surface.definition, title: name },
      revision: surface.revision + 1,
      past: [...surface.past, contentOf(surface)].slice(-MAX_HISTORY),
      future: [],
    });
    tabs.rename(id, name);
  }

  // Quedo guardada como estaba al pedirlo; null si ya no hay nada en disco.
  function setSaved(id: string, saved: OnDisk | null, stored?: Stored) {
    change(id, { saved: saved && stored ? { id: saved.id, version: saved.version, profile: saved.profile, key: contentKey(stored) } : null });
  }

  // Deshacer y rehacer vuelven a lo que se vio, con sus datos: solo consultan
  // el total que no llego a saberse.
  function travel(id: string, from: "past" | "future", to: "past" | "future") {
    const surface = find(id);
    const target = surface?.[from].at(-1);
    if (!surface || !target || surface.busy) return;
    // El aviso era sobre lo que se deja de ver.
    if (target.definition !== surface.definition) announce(id, null);
    change(id, {
      ...target,
      [from]: surface[from].slice(0, -1),
      [to]: [...surface[to], contentOf(surface)],
      revision: target.definition === surface.definition ? surface.revision : surface.revision + 1,
      notice: null,
      touched: [],
      selected: target.definition.nodes.some((node) => node.id === surface.selected) ? surface.selected : null,
    });
    if (target.definition.title !== surface.definition.title) tabs.rename(id, target.definition.title);
    countRows(id);
  }

  // Desde un mes sin datos: al ultimo que los tuvo o, recien creado, al
  // ultimo con valor en la tendencia.
  function fallback(surface: Surface): Values | null {
    if (surface.full && JSON.stringify(surface.full) !== JSON.stringify(surface.values)) return surface.full;
    const { definition, data } = surface;
    const month = monthParameter(definition);
    if (definition.kind !== "report" || !month) return null;
    for (const node of definition.nodes) {
      if ((node.type !== "lineChart" && node.type !== "chart") || node.parameter !== month.id) continue;
      const fields = node.type === "chart" ? node.fields : { x: node.x, value: node.value };
      const x = fields?.x ?? (node.type === "chart" ? node.fields?.category : undefined);
      const value = fields?.value ?? (node.type === "chart" ? (node.fields?.y ?? node.columns?.[0]) : undefined);
      if (!x || !value) continue;
      const last = points(data[node.dataset], { x, value }).findLast((point) => point.month && point.value && point.month !== surface.values[month.id] && point.month >= month.from && point.month <= month.to);
      if (last) return { ...surface.values, [month.id]: last.month };
    }
    return null;
  }

  return {
    subscribe: store.subscribe as Readable<Record<string, Surface>>["subscribe"],
    find,
    // Cuando ya se sabe cuantas filas hay en lo que llego cortado.
    // `signal` deja de esperar; el usuario sigue viendo llegar el total.
    counted: async (id: string, signal?: AbortSignal) => {
      const done = counts.get(id)?.done;
      if (!done || signal?.aborted) return;
      await (signal ? untilAborted(done, signal).catch(() => {}) : done);
    },
    lexical: (connection?: string | null) => from.lexical(connection),
    create,
    update,
    setValues,
    retry,
    cancel,
    beginUpdate,
    forget,
    fallback,
    undo: (id: string) => travel(id, "past", "future"),
    redo: (id: string) => travel(id, "future", "past"),
    select: (id: string, node: string | null) => change(id, { selected: node }),
    rename,
    redraw,
    setSaved,
    settled: (id: string) => change(id, { fresh: false }),
  };
}

export type Surfaces = ReturnType<typeof createSurfaces>;
