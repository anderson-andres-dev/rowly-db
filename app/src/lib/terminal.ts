// La terminal integrada del lado del frontend: el backend es dueño del PTY y
// del shell (src-tauri/src/terminal.rs); aquí solo se conoce su id. La
// salida llega en bytes y va directa a xterm, que decodifica el UTF-8: no se
// guarda en ningún store.
import { Channel, invoke } from "@tauri-apps/api/core";

export interface TerminalCallbacks {
  output: (bytes: Uint8Array) => void;
  // El shell terminó (`exit`, o se cerró la terminal); su código si lo dio.
  exit: (code: number | null) => void;
}

// Para la cabecera del panel: el nombre del shell y la carpeta en que
// arrancó, con ~ por HOME.
export interface TerminalInfo {
  id: number;
  shell: string;
  cwd: string;
}

// Una terminal abierta, en la fila de pestañas del resultado. El prefijo la
// distingue ahi de la clave de un resultado.
export interface TerminalTab {
  key: string;
  label: string;
  hint: string;
}
export const TERMINAL_KEY = "terminal:";

// La conexion a la que abre el cliente del motor una terminal conectada
// (#107). La contraseña solo va al entorno de ese proceso; sin ella, el
// cliente la pide.
export interface ClientTarget {
  connection: number | null;
  host: string;
  port: number;
  username: string;
  database: string;
  password: string | null;
}

// `cwd`: la carpeta SQL del perfil; sin ella (o si ya no existe), HOME.
// `program`: en vez del shell, el cliente del motor conectado o el inicio de
// sesion del CLI de un agente.
export function createTerminal(
  cols: number,
  rows: number,
  cwd: string | null,
  callbacks: TerminalCallbacks,
  program: { client?: ClientTarget | null; login?: string | null; shell?: string | null } = {},
): Promise<TerminalInfo> {
  const output = new Channel<ArrayBuffer>((bytes) => callbacks.output(new Uint8Array(bytes)));
  const exit = new Channel<number | null>((code) => callbacks.exit(code));
  return invoke<TerminalInfo>("create_terminal", { cols, rows, start: { cwd, ...program }, output, exit });
}

// Los shells instalados, con el del usuario primero. Se preguntan una vez.
let shells: Promise<string[]> | null = null;
export const terminalShells = () => (shells ??= invoke<string[]>("terminal_shells").catch(() => []));

// Lo que produce xterm, tal cual. `binary`: lo de `onBinary`, un byte por
// carácter.
export function writeTerminal(id: number, data: string, binary = false): Promise<void> {
  return invoke("write_terminal", { id, data, binary });
}

export function resizeTerminal(id: number, cols: number, rows: number): Promise<void> {
  return invoke("resize_terminal", { id, cols, rows });
}

// xterm ya proceso `bytes` de la salida: el backend deja de leer el PTY con
// demasiado sin confirmar, y asi el programa que escribe espera.
export function ackTerminal(id: number, bytes: number): Promise<void> {
  return invoke("ack_terminal", { id, bytes });
}

export function closeTerminal(id: number): Promise<void> {
  return invoke("close_terminal", { id });
}
