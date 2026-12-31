import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow, WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { get } from "svelte/store";
import { shellPalette } from "$lib/theming/theme";

// Ventanas nuevas de Rowly DB. El backend guarda las conexiones por ventana
// (AppState en src-tauri/src/state.rs), asi que cada una trabaja contra las
// suyas. El label "connection-*" es el que habilita capabilities/default.json.

// Una ventana en la pantalla de conexiones; `creating`, eligiendo ya el motor
// de una nueva.
export function openNewWindow({ creating = false } = {}): Promise<void> {
  return openWindow(creating ? "/?new" : "/", "Rowly DB");
}

// Un espacio no se abre dos veces: se enfoca la ventana que lo tiene. false si
// ninguna contesta.
export async function focusSpaceWindow(id: string): Promise<boolean> {
  const request = crypto.randomUUID();
  let answer: (found: boolean) => void = () => {};
  const answered = new Promise<boolean>((resolve) => (answer = resolve));
  const stop = await listen<string>("space:focused", ({ payload }) => {
    if (payload === request) answer(true);
  });
  await emit("space:focus", { id, request });
  const timeout = setTimeout(() => answer(false), FOCUS_REPLY_MS);
  const found = await answered;
  clearTimeout(timeout);
  stop();
  return found;
}

// Un doble clic no abre dos: el segundo espera a la del primero.
const opening = new Map<string, Promise<void>>();

export function openSpaceWindow(space: { id: string; name: string }): Promise<void> {
  const known = opening.get(space.id);
  if (known) return known;
  const attempt = (async () => {
    if (!(await focusSpaceWindow(space.id))) await openWindow(`/?space=${encodeURIComponent(space.id)}`, `${space.name} · Rowly DB`);
  })().finally(() => opening.delete(space.id));
  opening.set(space.id, attempt);
  return attempt;
}

const FOCUS_REPLY_MS = 200;

// La parte que contesta: `shown` es el espacio de esta ventana.
export function answerSpaceFocus(shown: () => string | null): Promise<() => void> {
  return listen<{ id: string; request: string }>("space:focus", ({ payload }) => {
    if (payload.id !== shown()) return;
    void getCurrentWebviewWindow().setFocus();
    void emit("space:focused", payload.request);
  });
}

// Una ventana que muestra el dialogo de un espacio nuevo.
export function openNewSpaceWindow(): Promise<void> {
  return openWindow("/?new-space", "Rowly DB");
}

function openWindow(url: string, title: string): Promise<void> {
  const label = `connection-${crypto.randomUUID().slice(0, 8)}`;
  const window = new WebviewWindow(label, {
    url,
    title,
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    // Igual que la ventana principal (tauri.conf.json): la barra de titulo
    // la dibuja la app.
    decorations: false,
    shadow: false,
    // Sin el, sale en blanco hasta la primera pintura.
    backgroundColor: get(shellPalette).frame,
    focus: true,
  });

  return new Promise((resolve, reject) => {
    void window.once("tauri://created", () => resolve());
    void window.once("tauri://error", (event) => reject(new Error(String(event.payload))));
  });
}
