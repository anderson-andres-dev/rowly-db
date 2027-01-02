// El codigo de una rutina, un trigger o una vista abierto en una pestaña: leerlo, revisar
// un cambio y aplicarlo. El texto es de la pestaña (stores/queryConsoles.ts);
// aqui esta lo que se sabe del servidor y lo que se le dice al usuario.
import { get, writable, type Readable } from "svelte/store";
import { backendText, type BackendMessage } from "$lib/backend";
import type { ObjectRef } from "$lib/types";

// El objeto como lo leyo el backend. Vuelve entero en cada pedido.
export interface ObjectSource {
  object: ObjectRef;
  // null: el usuario de la conexion no puede verlo.
  source: string | null;
  // El mismo, como se muestra, si no es tal cual (viewText.ts).
  text?: string;
  missingPrivilege: string | null;
  // La funcion que ejecuta un trigger, si es un objeto aparte.
  function: ObjectRef | null;
  // Se borra y se vuelve a crear.
  recreated: boolean;
  grantsUnknown: boolean;
  // Las vistas que la usan, donde el servidor no avisa si dejan de servir.
  dependents: string[];
}

export type Review =
  | { status: "ready"; source: ObjectSource; statements: string[] }
  | { status: "stale"; source: ObjectSource }
  | { status: "signature"; expected: string }
  | { status: "invalid"; message: BackendMessage };

// Como quedo el objeto tras un fallo.
export type Left = "intact" | "restored" | "lost" | "unknown";

export type Outcome =
  | { status: "applied"; source: ObjectSource | null; warning: BackendMessage | null }
  | { status: "stale"; source: ObjectSource }
  | { status: "failed"; message: BackendMessage; position: number | null; left: Left; recreate: boolean };

export interface SourceBackend {
  load(connection: number, object: ObjectRef): Promise<ObjectSource>;
  review(connection: number, original: ObjectSource, draft: string, recreate: boolean): Promise<Review>;
  // `confirmed`: el usuario lo confirmo; sin eso, produccion no lo acepta.
  apply(connection: number, reviewed: ObjectSource, draft: string, confirmed: boolean): Promise<Outcome>;
}

export type SourceNotice =
  | { kind: "failed"; message: string; position?: number; left: Left; recreate?: boolean }
  | { kind: "stale"; source: ObjectSource }
  | { kind: "signature"; expected: string }
  // No se pudo leer o revisar.
  | { kind: "error"; message: string }
  // Se aplico, pero algo no volvio a su lugar.
  | { kind: "warning"; message: string };

export interface SourceState {
  server: ObjectSource | null;
  busy: "reading" | "reviewing" | "applying" | null;
  applied: boolean;
  notice: SourceNotice | null;
  // Revisado y a la espera de que se confirme.
  review: { source: ObjectSource; statements: string[]; draft: string } | null;
}

export const EMPTY_SOURCE: SourceState = { server: null, busy: null, applied: false, notice: null, review: null };

// La pestaña: que objeto es y su texto.
export interface SourceHost {
  tab(id: string): { object: ObjectRef; text: string; saved: string } | null;
  write(id: string, patch: { object?: ObjectRef; text?: string; saved?: string }): void;
  // Es produccion: se confirma siempre.
  production(id: string): boolean;
  // null: sin conexion.
  connection(id: string): number | null;
  offline(): string;
  // Lo que cambio en el servidor puede verse en el explorador.
  changed(id: string): void;
}

// El editor trabaja con \n. Un codigo escrito con \r\n vuelve al servidor igual.
const toEditor = (source: string) => source.replace(/\r\n?/g, "\n");
const shown = (server: ObjectSource) => server.text ?? toEditor(server.source ?? "");
const usesCrlf = (source: string) => source.includes("\r\n") && !/(^|[^\r])\n/.test(source);
const toServer = (server: ObjectSource, text: string) => (server.source && usesCrlf(server.source) ? text.replace(/\n/g, "\r\n") : text);

// La posicion (en caracteres, desde 1) del texto enviado, en el del editor.
function editorPosition(sent: string, position: number | null): number | undefined {
  if (position === null) return undefined;
  const before = [...sent].slice(0, position - 1);
  return position - before.filter((char) => char === "\r").length;
}

// Reemplazarlo no quita nada ni deja de servir a nadie.
const harmless = (source: ObjectSource) => !source.recreated && source.dependents.length === 0;

export type SourceTabs = ReturnType<typeof createSourceTabs>;

export function createSourceTabs(backend: SourceBackend, host: SourceHost) {
  const states = writable<Record<string, SourceState>>({});
  const stateOf = (id: string) => get(states)[id] ?? EMPTY_SOURCE;

  function patch(id: string, change: Partial<SourceState>) {
    // Cerrada mientras contestaba el servidor.
    if (!host.tab(id)) return;
    states.update((all) => ({ ...all, [id]: { ...(all[id] ?? EMPTY_SOURCE), ...change } }));
  }

  // Un pedido al servidor a la vez por pestaña.
  async function ask(id: string, busy: NonNullable<SourceState["busy"]>, run: (connection: number) => Promise<Partial<SourceState>>) {
    if (!host.tab(id) || stateOf(id).busy) return;
    patch(id, { busy, notice: null, applied: false, review: null });
    let next: Partial<SourceState>;
    try {
      const connection = host.connection(id);
      if (connection === null) throw host.offline();
      next = await run(connection);
    } catch (error) {
      next = { notice: { kind: "error", message: backendText(error) } };
    }
    patch(id, { ...next, busy: null });
  }

  // Lo del servidor, en la pestaña: se pierde lo escrito (Ctrl+Z lo devuelve).
  function take(id: string, server: ObjectSource) {
    const text = shown(server);
    host.write(id, { object: server.object, text, saved: text });
    patch(id, { server, notice: null, applied: false });
  }

  // Al abrir y al volver a leer. Con cambios sin aplicar, el texto no se toca:
  // si el servidor tiene otra cosa, se avisa.
  const read = (id: string) =>
    ask(id, "reading", async (connection) => {
      const server = await backend.load(connection, host.tab(id)!.object);
      const tab = host.tab(id);
      if (!tab) return {};
      const known = stateOf(id).server;
      if (!known || tab.text === tab.saved) {
        take(id, server);
        return {};
      }
      return server.source === known.source ? {} : { notice: { kind: "stale", source: server } };
    });

  // Que se ejecutaria. Sin cambios no hay nada que revisar. `recreate`: borrar
  // y volver a crear una vista que el servidor no reemplaza.
  // `over`: se pisa lo que otro cambio en el servidor, asi que se pregunta.
  async function review(id: string, { recreate = false, over = false } = {}) {
    const tab = host.tab(id);
    const server = stateOf(id).server;
    if (!tab || !server || server.source === null || tab.text === tab.saved) return;
    const draft = tab.text;
    let direct: SourceState["review"] = null;
    await ask(id, "reviewing", async (connection) => {
      const answer = await backend.review(connection, server, toServer(server, draft), recreate);
      if (answer.status === "ready") {
        const reviewed = { source: answer.source, statements: answer.statements, draft };
        if (over || host.production(id) || !harmless(answer.source)) return { review: reviewed };
        direct = reviewed;
        return {};
      }
      if (answer.status === "stale") return { notice: { kind: "stale", source: answer.source } };
      if (answer.status === "signature") return { notice: { kind: "signature", expected: answer.expected } };
      return { notice: { kind: "failed", message: backendText(answer.message), left: "intact" } };
    });
    if (direct) await send(id, direct, false);
  }

  // Confirmado en el dialogo.
  async function apply(id: string) {
    const reviewed = stateOf(id).review;
    if (reviewed) await send(id, reviewed, true);
  }

  async function send(id: string, reviewed: NonNullable<SourceState["review"]>, confirmed: boolean) {
    const sent = toServer(reviewed.source, reviewed.draft);
    await ask(id, "applying", async (connection) => {
      const outcome = await backend.apply(connection, reviewed.source, sent, confirmed);
      if (outcome.status === "stale") return { notice: { kind: "stale", source: outcome.source } };
      if (outcome.status === "failed") {
        if (outcome.left === "lost") {
          // Ya no hay version guardada: al cerrar se avisa que se pierde.
          host.write(id, { saved: "" });
          host.changed(id);
        }
        return {
          notice: { kind: "failed", message: backendText(outcome.message), position: editorPosition(sent, outcome.position), left: outcome.left, recreate: outcome.recreate },
        };
      }
      const server = outcome.source ?? { ...reviewed.source, source: sent, text: undefined };
      const saved = server.source === null ? reviewed.draft : shown(server);
      // Lo que se siguio escribiendo mientras se aplicaba queda como cambio.
      const untouched = host.tab(id)?.text === reviewed.draft;
      host.write(id, { object: server.object, saved, ...(untouched ? { text: saved } : {}) });
      host.changed(id);
      return { server, applied: true, notice: outcome.warning === null ? null : { kind: "warning", message: backendText(outcome.warning) } };
    });
  }

  return {
    subscribe: states.subscribe as Readable<Record<string, SourceState>>["subscribe"],
    read,
    review: (id: string) => review(id),
    recreate: (id: string) => review(id, { recreate: true }),
    apply,
    cancelReview: (id: string) => patch(id, { review: null }),

    discard(id: string) {
      const tab = host.tab(id);
      if (!tab || stateOf(id).busy) return;
      host.write(id, { text: tab.saved });
      patch(id, { notice: null, applied: false });
    },

    // El objeto cambio en el servidor: quedarse con esa version...
    takeServer(id: string) {
      const { notice, busy } = stateOf(id);
      if (!busy && notice?.kind === "stale") take(id, notice.source);
    },

    // ...o aplicar lo escrito encima: se revisa contra ella.
    async applyOver(id: string) {
      const { notice, busy } = stateOf(id);
      if (busy || notice?.kind !== "stale") return;
      patch(id, { server: notice.source, notice: null });
      host.write(id, { saved: shown(notice.source) });
      await review(id, { over: true });
    },

    forget: (id: string) =>
      states.update((all) => {
        const { [id]: _closed, ...rest } = all;
        return rest;
      }),
  };
}
