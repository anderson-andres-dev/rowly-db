// Los rechazos de la base que cualquiera provoca al editar, dichos con sus
// palabras. El codigo es el del servidor (numero o SQLSTATE); el mensaje
// original se sigue mostrando debajo.
import type { MessageKey, MessageParams } from "$lib/i18n";

const KINDS: Record<string, MessageKey> = {
  "1451": "results.error.referenced",
  "1452": "results.error.noReference",
  "23503": "results.error.reference",
  "1048": "results.error.required",
  "1364": "results.error.required",
  "23502": "results.error.required",
  "1062": "results.error.duplicate",
  "23505": "results.error.duplicate",
  "3819": "results.error.check",
  "4025": "results.error.check",
  "23514": "results.error.check",
};

// La otra tabla, si el mensaje la nombra (en ingles, como lo dan por defecto).
const CHILD = [/fails \(`[^`]+`\.`([^`]+)`/, /constraint "[^"]+" on table "([^"]+)"/];
const PARENT = [/REFERENCES `(?:[^`]+`\.`)?([^`]+)`/];

const named = (patterns: RegExp[], message: string) => patterns.map((pattern) => pattern.exec(message)?.[1]).find(Boolean);

export function constraintMessage(code: string | null, message = ""): { key: MessageKey; params?: MessageParams } | null {
  const key = code ? KINDS[code] : undefined;
  if (!key) return null;
  if (key === "results.error.referenced" || key === "results.error.reference") {
    const table = named(CHILD, message);
    if (table) return { key: "results.error.referencedBy", params: { table } };
  }
  if (key === "results.error.noReference") {
    const table = named(PARENT, message);
    if (table) return { key: "results.error.noReferenceIn", params: { table } };
  }
  return { key };
}
