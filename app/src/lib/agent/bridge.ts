// El puente con el agente del lado de la ventana: abre su sesion y atiende lo
// que pide. El backend (src-tauri/src/services/agent_bridge.rs) es dueño de la
// sesion, de su capacidad y de los plazos; aqui se recibe cada accion por el
// canal de la sesion, se le pasa al registro (actions.ts) y se contesta una vez.
import { Channel, invoke } from "@tauri-apps/api/core";
import type { TerminalCallbacks, TerminalInfo } from "$lib/terminal";

export type AgentKind = "claude" | "codex";

// Los nombres de los productos: no se traducen.
export const AGENT_NAMES: Record<AgentKind, string> = { claude: "Claude Code", codex: "Codex" };

// Quien recibe lo que se le manda a cada uno.
export const AGENT_COMPANIES: Record<AgentKind, string> = { claude: "Anthropic", codex: "OpenAI" };

export type AgentState = "ready" | "signedOut" | "missing" | "unavailable";

export interface AgentStatus {
  agent: AgentKind;
  state: AgentState;
}

// Un fallo que lee el agente (AgentError en Rust): el texto es para el
// modelo, en ingles; nada de esto se muestra al usuario.
export class AgentActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

// Atiende una accion. `signal` se activa si el agente la cancelo o vencio:
// lo que llegue despues no debe cambiar nada.
export type AgentActionHandler = (action: string, args: unknown, signal: AbortSignal, agent: AgentKind) => Promise<unknown>;

export interface Reading {
  tabId: string | null;
  label: string;
}

// Un limite del plan: porcentaje usado y cuando se renueva (segundos Unix).
export interface UsageLimit {
  used: number;
  resetsAt: number | null;
}

// Lo que informa el CLI (src-tauri/src/services/agent_usage.rs). Codex, nada.
export interface AgentUsage {
  model: string | null;
  context: number | null;
  session: UsageLimit | null;
  week: UsageLimit | null;
}

type AgentEvent =
  | { type: "ready" }
  | { type: "request"; id: number; action: string; args: unknown; generations: number[] }
  // Como acabo una modificacion aprobada; llega aunque la sesion se cerrara.
  | { type: "finished"; args: unknown }
  // Empezo a consultar para una grilla; null, ya termino.
  | { type: "reading"; reading: Reading | null }
  | { type: "usage"; usage: AgentUsage }
  | { type: "cancelled"; id: number };

// Lo que la ventana pone para atender al agente.
export interface AgentConnection {
  handle: AgentActionHandler;
  // Las generaciones abiertas al contestar (ConnectionEngineContext).
  generations: () => number[];
  onready?: () => void;
  onusage?: (usage: AgentUsage) => void;
  // El usuario le escribe al agente.
  ontyping?: () => void;
  // Lo que devuelve se llama al terminar la consulta.
  onreading?: (reading: Reading) => () => void;
}

export type AgentSessionView = AgentConnection & TerminalCallbacks;

function outcomeOf(error: unknown) {
  if (error instanceof AgentActionError) {
    const { code, message, retryable, details } = error;
    return { error: { code, message, retryable, ...(details === undefined ? {} : { details }) } };
  }
  // Un fallo inesperado de la ventana: el agente no recibe su detalle, que
  // puede llevar texto de la base.
  return { error: { code: "failed", message: "Rowly DB could not complete the action.", retryable: false } };
}

export async function startAgentSession(
  agent: AgentKind,
  cols: number,
  rows: number,
  view: AgentSessionView,
): Promise<{ session: number; terminal: TerminalInfo }> {
  const running = new Map<number, AbortController>();
  const output = new Channel<ArrayBuffer>((bytes) => view.output(new Uint8Array(bytes)));
  let doneReading: (() => void) | undefined;
  const exit = new Channel<number | null>((code) => {
    doneReading?.();
    doneReading = undefined;
    for (const request of running.values()) request.abort();
    running.clear();
    view.exit(code);
  });
  // El CLI puede pedir algo antes de que vuelva start_agent_session.
  let opened: (session: number) => void;
  const session = new Promise<number>((resolve) => (opened = resolve));

  async function answer(id: number, action: string, args: unknown, generations: number[]) {
    const controller = new AbortController();
    running.set(id, controller);
    // Pedida para otra conexion: la tabla del mismo nombre en esta no es la
    // que el agente vio.
    const open = view.generations();
    const attended =
      generations.every((one) => open.includes(one))
        ? view.handle(action, args, controller.signal, agent)
        : Promise.reject(new AgentActionError("connection_changed", "The database connection changed. Read the context again.", true));
    const outcome = await attended.then(
      (value) => ({ ok: value ?? null }),
      outcomeOf,
    );
    if (!running.delete(id) || controller.signal.aborted) return;
    await invoke("complete_agent_request", {
      session: await session,
      request: id,
      outcome,
    });
  }

  const events = new Channel<AgentEvent>((event) => {
    if (event.type === "ready") view.onready?.();
    else if (event.type === "usage") view.onusage?.(event.usage);
    else if (event.type === "request") void answer(event.id, event.action, event.args, event.generations).catch(() => {});
    else if (event.type === "finished") {
      void view.handle("show_result", event.args, new AbortController().signal, agent).catch(() => {});
    } else if (event.type === "reading") {
      doneReading?.();
      doneReading = event.reading ? view.onreading?.(event.reading) : undefined;
    } else {
      running.get(event.id)?.abort();
      running.delete(event.id);
    }
  });
  const info = await invoke<{ session: number; terminal: TerminalInfo }>("start_agent_session", {
    start: { agent, cols, rows },
    output,
    exit,
    events,
  });
  opened!(info.session);
  return info;
}

// Los agentes que pueden recibir filas de esa conexion.
export function agentRowAccess(connection: number | null): Promise<AgentKind[]> {
  return invoke<AgentKind[]>("agent_row_access", { connection });
}

// Ninguno las recibe mas: ni las sesiones abiertas ni lo recordado.
export function revokeAgentRows(connection: number | null): Promise<void> {
  return invoke("revoke_agent_rows", { connection });
}

export function agentStatus(): Promise<AgentStatus[]> {
  return invoke<AgentStatus[]>("agent_status");
}
