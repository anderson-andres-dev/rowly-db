import { browser } from "$app/environment";
import { writable } from "svelte/store";
import type { ConnectionDriver } from "$lib/connections";
import { ENGINES } from "$lib/engines";
import type { PasswordPolicy } from "$lib/credentials";
import type { TlsMode } from "$lib/types";

const STORAGE_KEY = "khipu:connection-profiles";

export interface ConnectionProfile {
  id: string;
  name: string;
  driver: ConnectionDriver;
  host: string;
  port: number;
  database: string;
  username: string;
  passwordPolicy: PasswordPolicy;
  tlsMode: TlsMode;
  // Solo tiene efecto con los modos que verifican el certificado.
  caCertificatePath?: string;
  // El tunel SSH por el que se llega (stores/sshTunnels.ts) y el puerto de este
  // equipo que ocupa; sin el, uno libre.
  tunnelId?: string;
  tunnelPort?: number;
  // De versiones anteriores a la 1.0: loadSpaces lo convierte en un espacio y
  // lo borra.
  group?: string;
  // Color de identidad de la conexion, "#rrggbb": tiñe el topbar y su tarjeta.
  color?: string;
  // Para que es la base. A diferencia del color, cambia el
  // comportamiento: en "production" toda escritura pide confirmacion.
  // Sin valor = sin especificar.
  environment?: ConnectionEnvironment;
}

export type ConnectionEnvironment = "local" | "development" | "production";

export const CONNECTION_ENVIRONMENTS: readonly ConnectionEnvironment[] = [
  "local",
  "development",
  "production",
];

// "testing" existio en una primera version; para la app se comporta igual
// que desarrollo, asi que los perfiles que lo tengan pasan a "development".
function parseEnvironment(value: unknown): ConnectionEnvironment | undefined {
  if (value === "testing") return "development";
  return CONNECTION_ENVIRONMENTS.includes(value as ConnectionEnvironment)
    ? (value as ConnectionEnvironment)
    : undefined;
}

// Un motor que la app conoce: el que tiene perfil (lib/engines).
function isDriver(value: unknown): value is ConnectionDriver {
  return typeof value === "string" && Object.hasOwn(ENGINES, value);
}

const TLS_MODES: readonly TlsMode[] = ["auto", "required", "verifyCa", "verifyIdentity", "disabled"];

function isTlsMode(value: unknown): value is TlsMode {
  return TLS_MODES.includes(value as TlsMode);
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isPort(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= 65535;
}

function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

function isPasswordPolicy(value: unknown): value is PasswordPolicy {
  return value === "never" || value === "restart" || value === "forever";
}

export function parseProfile(value: unknown): ConnectionProfile | null {
  if (!value || typeof value !== "object") return null;

  const profile = value as Partial<ConnectionProfile>;
  if (!(
    typeof profile.id === "string" &&
    typeof profile.name === "string" &&
    isDriver(profile.driver) &&
    typeof profile.host === "string" &&
    typeof profile.port === "number" &&
    typeof profile.database === "string" &&
    typeof profile.username === "string"
  )) return null;

  return {
    id: profile.id,
    name: profile.name,
    driver: profile.driver,
    host: profile.host,
    port: profile.port,
    database: profile.database,
    username: profile.username,
    passwordPolicy: isPasswordPolicy(profile.passwordPolicy)
      ? profile.passwordPolicy
      : "forever",
    // Perfiles guardados antes de que existiera el modo SSL: Automatico,
    // que es lo que mas se parece a como conectaban (TLS si se podia).
    tlsMode: isTlsMode(profile.tlsMode) ? profile.tlsMode : "auto",
    caCertificatePath: optionalText(profile.caCertificatePath),
    tunnelId: optionalText(profile.tunnelId),
    tunnelPort: isPort(profile.tunnelPort) ? profile.tunnelPort : undefined,
    group: optionalText(profile.group),
    color: isHexColor(profile.color) ? profile.color.toLowerCase() : undefined,
    environment: parseEnvironment(profile.environment),
  };
}

function loadProfiles(): ConnectionProfile[] {
  if (!browser) return [];

  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return [];

    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(parseProfile)
      .filter((profile): profile is ConnectionProfile => profile !== null);
  } catch {
    return [];
  }
}

export const connectionProfiles = writable<ConnectionProfile[]>(loadProfiles());

let adopting = false;

if (browser) {
  connectionProfiles.subscribe((profiles) => {
    if (adopting) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
    } catch {
      // La falta de almacenamiento no debe impedir conectar.
    }
  });
}

// Lo que otra ventana guarda se adopta: esta escribe la lista entera, y sin eso
// borraria lo suyo. Los que se usan aqui no desaparecen, que de ellos salen el
// nombre y el aviso de produccion.
export function followStoredProfiles(inUse: (id: string) => boolean): void {
  globalThis.addEventListener?.("storage", (event) => {
    if (event.key !== STORAGE_KEY || event.newValue === null) return;
    const stored = loadProfiles();
    adopting = true;
    try {
      connectionProfiles.update((current) => [
        ...stored,
        ...current.filter((profile) => inUse(profile.id) && !stored.some((item) => item.id === profile.id)),
      ]);
    } finally {
      adopting = false;
    }
  });
}

export function createConnectionProfileId(): string {
  return crypto.randomUUID();
}

export function saveConnectionProfile(profile: Omit<ConnectionProfile, "id"> & { id?: string }) {
  const saved: ConnectionProfile = {
    ...profile,
    id: profile.id ?? crypto.randomUUID(),
  };

  connectionProfiles.update((profiles) => {
    const existingIndex = profiles.findIndex((candidate) => candidate.id === saved.id);
    if (existingIndex === -1) return [...profiles, saved];

    return profiles.map((candidate) => (candidate.id === saved.id ? saved : candidate));
  });

  return saved;
}

export function removeConnectionProfile(id: string): void {
  connectionProfiles.update((profiles) => profiles.filter((candidate) => candidate.id !== id));
}
