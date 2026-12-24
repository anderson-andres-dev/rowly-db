// Los rechazos de la base que cualquiera provoca al editar, dichos con sus
// palabras. El codigo es el del servidor (numero o SQLSTATE); el mensaje
// original se sigue mostrando debajo.
import type { MessageKey } from "$lib/i18n";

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

export const constraintMessage = (code: string | null): MessageKey | null => (code ? (KINDS[code] ?? null) : null);
