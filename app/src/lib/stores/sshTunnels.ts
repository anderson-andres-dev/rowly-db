import { browser } from "$app/environment";
import { get, writable } from "svelte/store";
import { invoke } from "$lib/backend";
import { forgetConnectionPassword, loadConnectionPassword, type PasswordPolicy } from "$lib/credentials";
import { connectionProfiles, type ConnectionProfile } from "$lib/stores/connectionProfiles";
import type { ConnectionFailure } from "$lib/types";

// Los tuneles SSH guardados. Cualquier conexion puede usar cualquiera; sus
// secretos van al llavero, nunca aqui.

const STORAGE_KEY = "khipu:ssh-tunnels";

export const SSH_ACCESS = ["key", "password", "agent"] as const;
export type SshAccess = (typeof SSH_ACCESS)[number];
export const HOST_KEY_POLICIES = ["ask", "accept", "reject"] as const;
export type HostKeyPolicy = (typeof HOST_KEY_POLICIES)[number];

export interface SshTunnel {
  id: string;
  name: string;
  host: string;
  // Su nombre en ~/.ssh/config, si salio de ahi.
  alias?: string;
  port: number;
  username: string;
  access: SshAccess;
  // Vacia: la de ~/.ssh/config o la primera de las habituales.
  keyPath: string;
  secretPolicy: PasswordPolicy;
  // El tunel por el que se llega a este.
  via?: string;
  hostKey: HostKeyPolicy;
  // Segundos; cero, nunca.
  keepAlive: number;
  useSshConfig: boolean;
}

// Lo que recibe el backend (TunnelConfig en crates/ssh-tunnel).
export interface TunnelConfig {
  servers: {
    host: string;
    alias: string;
    port: number;
    username: string;
    auth: SshAccess;
    keyPath: string;
    secret: string;
    hostKey: HostKeyPolicy;
    keepAlive: number;
    useSshConfig: boolean;
  }[];
  localPort: number;
}

// Un servidor de ~/.ssh/config.
export interface SshConfigHost {
  alias: string;
  host: string;
  user: string | null;
  port: number | null;
  identityFile: string | null;
}

export function newTunnel(from: Partial<SshTunnel> = {}): SshTunnel {
  return {
    name: "",
    host: "",
    port: 22,
    username: "",
    access: "key",
    keyPath: "",
    secretPolicy: "forever",
    hostKey: "ask",
    keepAlive: 30,
    useSshConfig: true,
    ...from,
    id: crypto.randomUUID(),
  };
}

export const tunnelName = (tunnel: SshTunnel) => tunnel.name || tunnel.host;
export const secretId = (id: string) => `ssh:${id}`;

const oneOf = <T extends string>(values: readonly T[], value: unknown, fallback: T): T =>
  values.includes(value as T) ? (value as T) : fallback;
const text = (value: unknown) => (typeof value === "string" ? value : "");
const whole = (value: unknown, max: number, fallback: number) =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max ? (value as number) : fallback;

export function parseTunnel(value: unknown): SshTunnel | null {
  const from = value as Partial<Record<keyof SshTunnel, unknown>> | null;
  if (!from || typeof from !== "object" || !text(from.id) || !text(from.host)) return null;
  return {
    id: text(from.id),
    name: text(from.name),
    host: text(from.host),
    alias: text(from.alias) || undefined,
    port: whole(from.port, 65535, 22) || 22,
    username: text(from.username),
    access: oneOf(SSH_ACCESS, from.access, "key"),
    keyPath: text(from.keyPath),
    secretPolicy: oneOf(["never", "restart", "forever"] as const, from.secretPolicy, "forever"),
    via: text(from.via) || undefined,
    hostKey: oneOf(HOST_KEY_POLICIES, from.hostKey, "ask"),
    keepAlive: whole(from.keepAlive, 3600, 30),
    useSshConfig: from.useSshConfig !== false,
  };
}

function load(): SshTunnel[] {
  if (!browser) return [];
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.map(parseTunnel).filter((tunnel) => tunnel !== null) : [];
  } catch {
    return [];
  }
}

export const sshTunnels = writable<SshTunnel[]>(load());

// Lo que guarda otra ventana.
globalThis.addEventListener?.("storage", (event) => {
  if (event.key === STORAGE_KEY) sshTunnels.set(load());
});

// Solo toca los que cambiaron: otra ventana pudo guardar los suyos. Con uno
// eliminado, lo que pasaba por el deja de hacerlo.
export async function saveTunnels(changed: SshTunnel[], removed: string[]): Promise<void> {
  sshTunnels.update((current) => {
    const next = current
      .filter((tunnel) => !removed.includes(tunnel.id))
      .map((tunnel) => changed.find((item) => item.id === tunnel.id) ?? tunnel);
    next.push(...changed.filter((item) => !current.some((tunnel) => tunnel.id === item.id)));
    return next.map((tunnel) => (tunnel.via && removed.includes(tunnel.via) ? { ...tunnel, via: undefined } : tunnel));
  });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(get(sshTunnels)));
  } catch {
    // La falta de almacenamiento no debe impedir conectar.
  }
  if (removed.length === 0) return;
  connectionProfiles.update((profiles) =>
    profiles.map((profile) =>
      profile.tunnelId && removed.includes(profile.tunnelId) ? { ...profile, tunnelId: undefined, tunnelPort: undefined } : profile,
    ),
  );
  for (const id of removed) await forgetConnectionPassword(secretId(id));
}

// Por donde se pasa para llegar a `id`, empezando por el primero. Un circulo o
// un tunel que ya no existe lo termina.
export function routeTo(tunnels: SshTunnel[], id: string | undefined): SshTunnel[] {
  const route: SshTunnel[] = [];
  for (let next = id; next; ) {
    const tunnel = tunnels.find((item) => item.id === next);
    if (!tunnel || route.includes(tunnel)) break;
    route.unshift(tunnel);
    next = tunnel.via;
  }
  return route;
}

export function tunnelConfig(route: SshTunnel[], secretOf: (id: string) => string, localPort = 0): TunnelConfig {
  return {
    servers: route.map((tunnel) => ({
      host: tunnel.host.trim(),
      alias: tunnel.useSshConfig ? (tunnel.alias ?? "") : "",
      port: tunnel.port,
      username: tunnel.username.trim(),
      auth: tunnel.access,
      keyPath: tunnel.access === "key" ? tunnel.keyPath.trim() : "",
      secret: tunnel.access === "agent" ? "" : secretOf(tunnel.id),
      hostKey: tunnel.hostKey,
      keepAlive: tunnel.keepAlive,
      useSshConfig: tunnel.useSshConfig,
    })),
    localPort,
  };
}

export async function loadSecret(tunnel: SshTunnel): Promise<string | null> {
  if (tunnel.access === "agent") return null;
  try {
    return await loadConnectionPassword(secretId(tunnel.id), tunnel.secretPolicy);
  } catch {
    return null;
  }
}

export type SavedRoute =
  | { ok: true; tunnel: TunnelConfig | null }
  | { ok: false; reason: "no-password" }
  | { ok: false; reason: "connect-failed"; error: ConnectionFailure };

// El tunel de un perfil con lo que hay guardado. Si ya no existe no se conecta
// sin el: el perfil pedia pasar por ahi.
export async function savedRoute(profile: ConnectionProfile): Promise<SavedRoute> {
  if (!profile.tunnelId) return { ok: true, tunnel: null };
  const route = routeTo(get(sshTunnels), profile.tunnelId);
  if (route.length === 0) return { ok: false, reason: "connect-failed", error: { kind: "sshMissing", detail: "" } };
  const secrets = new Map<string, string>();
  for (const tunnel of route) {
    const secret = await loadSecret(tunnel);
    // Una clave puede no llevar frase; si la lleva, lo dice el backend.
    if (secret === null && tunnel.access === "password") return { ok: false, reason: "no-password" };
    secrets.set(tunnel.id, secret ?? "");
  }
  return { ok: true, tunnel: tunnelConfig(route, (id) => secrets.get(id) ?? "", profile.tunnelPort) };
}

export async function sshConfigHosts(): Promise<SshConfigHost[]> {
  try {
    return await invoke<SshConfigHost[]>("ssh_config_hosts");
  } catch {
    return [];
  }
}

export async function testTunnel(tunnel: TunnelConfig): Promise<number> {
  return await invoke<number>("test_ssh_tunnel", { tunnel });
}
