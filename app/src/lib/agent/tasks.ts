import type { AgentKind, AgentState } from "$lib/agent/bridge";

// Lo que corre una sesion de la terminal.
export type SessionTask =
  // El shell del usuario, o el que eligio. `typed`: lo que se le deja escrito,
  // sin ejecutarlo.
  | { kind: "shell"; shell?: string; typed?: string }
  // El cliente del motor, conectado a la base (#107).
  | { kind: "database" }
  // El CLI de un agente, unido a esta ventana.
  | { kind: "agent"; agent: AgentKind }
  // El inicio de sesion oficial de ese CLI. Al terminar bien, abre el agente.
  | { kind: "login"; agent: AgentKind };

// Los instaladores oficiales de cada CLI (docs.claude.com y developers.openai.com).
const INSTALL: Record<AgentKind, { unix: string; windows: string }> = {
  claude: { unix: "curl -fsSL https://claude.ai/install.sh | bash", windows: "irm https://claude.ai/install.ps1 | iex" },
  codex: { unix: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", windows: "irm https://chatgpt.com/codex/install.ps1 | iex" },
};

// Lo que hace cada ficha del selector. Instalar y revisar dejan el comando
// escrito en un shell: lo ejecuta el usuario, que ve que es.
export function taskFor(agent: AgentKind, state: AgentState, windows = /Windows/.test(navigator.userAgent)): SessionTask {
  if (state === "ready") return { kind: "agent", agent };
  if (state === "signedOut") return { kind: "login", agent };
  if (state === "missing") return { kind: "shell", typed: INSTALL[agent][windows ? "windows" : "unix"] };
  return { kind: "shell", typed: `${agent} doctor` };
}
