// Lo que el agente no puede decidir solo: compartir informacion y modificar datos.
// Rust es dueño de la decision (el ticket, el plazo, el permiso guardado) y
// pide de a una; aqui solo se muestra y se devuelve lo que contesto el usuario.
import { get, writable, type Readable } from "svelte/store";
import type { AgentKind, AgentPermission } from "$lib/agent/bridge";
import type { DestructiveStatement, StatementSubject } from "$lib/types";

export interface WriteRequest {
  // El perfil de la conexion donde se ejecutaria.
  connection?: string | null;
  sql: string;
  schema: string;
  statement: DestructiveStatement;
  subject: StatementSubject;
  // null: no se sabe a cuantas filas alcanza.
  rows: number | null;
  expiresInMs: number;
}

export type WriteAnswer = { decision: "approve" | "cancel" | "renew" };

export interface PermissionRequest {
  permission: AgentPermission;
}

export type PermissionAnswer = { allow: boolean };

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
export type PermissionPrompt = Prompt<"permission", PermissionRequest, PermissionAnswer>;
export type AgentPrompt = WritePrompt | PermissionPrompt;

export interface AgentPrompts {
  current: Readable<AgentPrompt | null>;
  confirmWrite(agent: AgentKind, request: WriteRequest, signal: AbortSignal): Promise<WriteAnswer>;
  askPermission(agent: AgentKind, request: PermissionRequest, signal: AbortSignal): Promise<PermissionAnswer>;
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
    askPermission: (agent, request, signal) =>
      show<PermissionAnswer>((answer, done) => ({ kind: "permission", agent, request, signal, answer, done })),
  };
}
