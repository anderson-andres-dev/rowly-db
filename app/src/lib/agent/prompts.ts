// Lo que el agente no puede decidir solo: modificar datos y recibir filas.
// Rust es dueño de la decision (el ticket, el plazo, el permiso guardado) y
// pide de a una; aqui solo se muestra y se devuelve lo que contesto el usuario.
import { get, writable, type Readable } from "svelte/store";
import type { AgentKind } from "$lib/agent/bridge";
import type { DestructiveStatement } from "$lib/types";

export interface WriteRequest {
  // El perfil de la conexion donde se ejecutaria.
  connection?: string | null;
  sql: string;
  schema: string;
  statement: DestructiveStatement;
  // null: no se sabe a que tabla o a cuantas filas alcanza.
  table: string | null;
  rows: number | null;
  // Con permiso de filas, tambien sale lo que devuelva la modificacion.
  sharesRows: boolean;
  timeoutMs: number;
  expiresInMs: number;
}

export type WriteAnswer = { decision: "approve" | "cancel" | "renew" };

export interface RowsRequest {
  connection?: string | null;
  columns: string[];
  // Exactamente las que saldrian.
  rows: (string | null)[][];
  maxRows: number;
  maxBytes: number;
  canRemember: boolean;
}

export type RowsAnswer = { share: boolean; remember: boolean };

export interface FilesRequest {
  // La carpeta del espacio, para que el usuario sepa cual es.
  folder: string;
}

export type FilesAnswer = { share: boolean };

interface Prompt<Kind extends string, Request, Answer> {
  kind: Kind;
  agent: AgentKind;
  request: Request;
  // Se activa si el agente dejo de esperar: el dialogo se cierra.
  signal: AbortSignal;
  answer: (answer: Answer) => void;
  // El dialogo termino de cerrarse.
  done: () => void;
}

export type WritePrompt = Prompt<"write", WriteRequest, WriteAnswer>;
export type RowsPrompt = Prompt<"rows", RowsRequest, RowsAnswer>;
export type FilesPrompt = Prompt<"files", FilesRequest, FilesAnswer>;
export type AgentPrompt = WritePrompt | RowsPrompt | FilesPrompt;

export interface AgentPrompts {
  current: Readable<AgentPrompt | null>;
  confirmWrite(agent: AgentKind, request: WriteRequest, signal: AbortSignal): Promise<WriteAnswer>;
  shareRows(agent: AgentKind, request: RowsRequest, signal: AbortSignal): Promise<RowsAnswer>;
  shareFiles(agent: AgentKind, request: FilesRequest, signal: AbortSignal): Promise<FilesAnswer>;
}

export function createAgentPrompts(): AgentPrompts {
  const current = writable<AgentPrompt | null>(null);
  // Donde estaba el foco antes de la primera: si una pregunta reemplaza a
  // otra, el navegador lo devolveria a un boton que ya no existe.
  let origin: Element | null = null;

  function show<Answer>(build: (answer: (value: Answer) => void, done: () => void) => AgentPrompt): Promise<Answer> {
    return new Promise((resolve) => {
      if (!get(current)) origin = document.activeElement;
      const prompt: AgentPrompt = build(resolve, () => {
        if (get(current) !== prompt) return;
        current.set(null);
        if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
        origin = null;
      });
      current.set(prompt);
    });
  }

  return {
    current,
    confirmWrite: (agent, request, signal) =>
      show<WriteAnswer>((answer, done) => ({ kind: "write", agent, request, signal, answer, done })),
    shareRows: (agent, request, signal) =>
      show<RowsAnswer>((answer, done) => ({ kind: "rows", agent, request, signal, answer, done })),
    shareFiles: (agent, request, signal) =>
      show<FilesAnswer>((answer, done) => ({ kind: "files", agent, request, signal, answer, done })),
  };
}
