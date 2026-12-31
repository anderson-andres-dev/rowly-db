import { translate, type Translate } from "$lib/i18n";
import type { ConnectionErrorKind, ConnectionFailure } from "$lib/types";

// Un fallo de conexion: un titulo corto en el idioma de la app y el texto
// del servidor como detalle. Sin consejos ni explicaciones. Lo usan el aviso del formulario y el popover de
// "Probar conexión" (connections/connectionTest.ts).

export interface ConnectionTarget {
  host: string;
  port: number;
  database: string;
}

export interface ExplainedFailure {
  // null cuando no se reconocio la causa: se muestra el detalle tal cual.
  title: string | null;
  detail: string;
}

const KNOWN_KINDS = new Set<ConnectionErrorKind>([
  "authFailed",
  "accessDenied",
  "unknownDatabase",
  "hostNotFound",
  "refused",
  "unreachable",
  "timeout",
  "tlsUnavailable",
  "tlsIncompatible",
  "tlsCertificate",
]);

// Lo que llega del invoke: el objeto de src-tauri o, si algo fallo antes
// (p. ej. el propio puente), un texto suelto.
export function toConnectionFailure(error: unknown): ConnectionFailure {
  if (error && typeof error === "object" && "kind" in error && "detail" in error) {
    const { kind, detail } = error as { kind: unknown; detail: unknown };
    return {
      kind: typeof kind === "string" && KNOWN_KINDS.has(kind as ConnectionErrorKind) ? (kind as ConnectionErrorKind) : "other",
      detail: String(detail),
    };
  }
  return { kind: "other", detail: String(error) };
}

export function explainConnectionFailure(
  failure: ConnectionFailure,
  target: ConnectionTarget,
  t: Translate = translate,
): ExplainedFailure {
  if (failure.kind === "other") return { title: null, detail: failure.detail };
  // Un perfil sin base (#105) no tiene nombre que mostrar: se dice cual es.
  const database = target.database || t("connections.form.databaseAll");
  const params = { host: target.host, port: target.port, database };
  return {
    title: t(`connections.failure.${failure.kind}.title`, params),
    detail: failure.detail,
  };
}
