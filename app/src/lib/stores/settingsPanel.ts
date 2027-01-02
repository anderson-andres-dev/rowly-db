// Ajustes abiertos, su seccion y la fila señalada. Un solo dueño: lo abren el
// boton de la barra, los atajos y el agente.
import { tick } from "svelte";
import { get, writable } from "svelte/store";

export const SETTINGS_SECTIONS = ["general", "appearance", "editor", "agent", "shortcuts", "updates"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export interface SettingsPanelState {
  open: boolean;
  section: SettingsSection;
  // La fila a la que hay que llevar al usuario. Un objeto nuevo por pedido,
  // para que señalar dos veces la misma vuelva a marcarla.
  target: { setting: string } | null;
}

const state = writable<SettingsPanelState>({ open: false, section: "general", target: null });
export const settingsPanel = { subscribe: state.subscribe };

let returnFocus: HTMLElement | null = null;

export function openSettings(section?: SettingsSection, setting?: string): void {
  const current = get(state);
  if (!current.open) {
    const active = typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
    returnFocus = typeof active?.focus === "function" ? active : null;
  }
  state.set({
    open: true,
    section: section ?? (current.open ? current.section : "general"),
    target: setting ? { setting } : null,
  });
}

export function showSettingsSection(section: SettingsSection): void {
  state.update((current) => ({ ...current, section, target: null }));
}

export function closeSettings(): void {
  if (!get(state).open) return;
  state.update((current) => ({ ...current, open: false, target: null }));
  const previous = returnFocus;
  returnFocus = null;
  // Despues de quitar el modal: mientras esta, el resto de la ventana no
  // admite foco.
  void tick().then(() => {
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  });
}
