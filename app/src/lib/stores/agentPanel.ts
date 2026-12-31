import { browser } from "$app/environment";
import { writable } from "svelte/store";
import type { AgentKind } from "$lib/agent/bridge";

// El panel del agente: donde esta y cuanto mide (persisten), si se ve y que
// hace. Lo abren el boton de la barra de titulo, Ctrl+Shift+A y el agente.
const STORAGE_KEY = "khipu:agent-panel:v1";

export type AgentSide = "left" | "right" | "bottom";

export interface AgentPlacement {
  // null: el usuario no eligio, lo decide el ancho de la ventana.
  side: AgentSide | null;
  width: number;
  height: number;
}

export const AGENT_WIDTH = { min: 300, max: 560 };
export const AGENT_HEIGHT = { min: 160, max: 560 };
export const DEFAULT_PLACEMENT: AgentPlacement = { side: null, width: 380, height: 260 };
// Por debajo de este ancho de ventana, al lado no queda lugar para trabajar.
export const SIDE_BY_SIDE_PX = 1100;

const SIDES: AgentSide[] = ["left", "right", "bottom"];

function between(value: unknown, { min, max }: { min: number; max: number }, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

export function parsePlacement(raw: string | null): AgentPlacement {
  try {
    const stored = JSON.parse(raw ?? "null") as Partial<AgentPlacement> | null;
    return {
      side: SIDES.find((side) => side === stored?.side) ?? null,
      width: between(stored?.width, AGENT_WIDTH, DEFAULT_PLACEMENT.width),
      height: between(stored?.height, AGENT_HEIGHT, DEFAULT_PLACEMENT.height),
    };
  } catch {
    return DEFAULT_PLACEMENT;
  }
}

export function sideFor(side: AgentSide | null, windowWidth: number): AgentSide {
  return side ?? (windowWidth >= SIDE_BY_SIDE_PX ? "right" : "bottom");
}

function load(): AgentPlacement {
  if (!browser) return DEFAULT_PLACEMENT;
  try {
    return parsePlacement(localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_PLACEMENT;
  }
}

export const agentPlacement = writable<AgentPlacement>(load());
export const agentPanelOpen = writable(false);
// El agente a la vista, si trabaja y si dejo cambios por revisar: lo dice el
// boton aunque el panel este oculto.
export const agentActivity = writable<{ agent: AgentKind | null; working: boolean; review: boolean }>({ agent: null, working: false, review: false });

// Lo que se le quiere preguntar desde fuera del area de trabajo (el explorador).
export const agentQuestion = writable<string | null>(null);

if (browser) {
  agentPlacement.subscribe((placement) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(placement));
    } catch {
      // Sin almacenamiento, vive solo en memoria durante la sesion.
    }
  });
}
