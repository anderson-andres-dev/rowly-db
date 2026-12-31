// Una URL de conexion escrita o pegada, leida con el esquema y el parametro de
// TLS que declara cada motor (lib/engines).

import type { ConnectionDriver } from "$lib/connections";
import { ENGINES } from "$lib/engines";
import type { TlsMode } from "$lib/types";

export interface ConnectionUrl {
  driver: ConnectionDriver;
  host: string;
  // null: el de fabrica del motor.
  port: number | null;
  username: string;
  password: string;
  database: string;
  tlsMode: TlsMode;
}

const TLS_MODES: readonly TlsMode[] = ["auto", "required", "verifyCa", "verifyIdentity", "disabled"];
const SHAPE = /^(?:jdbc:)?([a-z][a-z0-9.-]*)(?:\+[a-z0-9_]+)?:\/\/(?:([^/?#]*)@)?(\[[^\]/]+\]|[^:/?#@]+)(?::(\d+))?(?:\/([^?#]*))?(?:\?([^#]*))?$/i;

function decoded(text = ""): string {
  try {
    return decodeURIComponent(text);
  } catch {
    // Un % suelto en una contraseña sin codificar.
    return text;
  }
}

function driverOf(scheme: string): ConnectionDriver | undefined {
  const drivers = Object.keys(ENGINES) as ConnectionDriver[];
  return (
    drivers.find((driver) => ENGINES[driver].connectionUrl.aliases?.includes(scheme)) ??
    drivers.find((driver) => ENGINES[driver].connectionUrl.scheme === scheme)
  );
}

export function parseConnectionUrl(text: string): ConnectionUrl | null {
  const match = SHAPE.exec(text.trim());
  const driver = match && driverOf(match[1].toLowerCase());
  if (!driver) return null;
  const [, , account = "", host, port, database, query = ""] = match;
  const colon = account.indexOf(":");
  const tls = TLS_MODES.find((mode) => query.split("&").includes(ENGINES[driver].connectionUrl.tlsParameter(mode)));
  return {
    driver,
    host: host.replace(/^\[|\]$/g, ""),
    port: port ? Number(port) : null,
    username: decoded(colon < 0 ? account : account.slice(0, colon)),
    password: colon < 0 ? "" : decoded(account.slice(colon + 1)),
    database: decoded(database),
    tlsMode: tls ?? "auto",
  };
}
