import { describe, expect, it } from "vitest";
import { translator } from "$lib/i18n";
import type { WriteRequest } from "./prompts";
import { writeText } from "./writeText";

const ask = (request: Partial<WriteRequest>) => {
  const full: WriteRequest = { sql: "", schema: "public", statement: "writeInProduction", subject: { action: "other", table: null, column: null }, rows: null, expiresInMs: 1, ...request };
  const { title, message } = writeText("Claude", full, translator("es"), (value) => new Intl.NumberFormat("es").format(value));
  return [title, message];
};
const clientes = { table: "public.clientes", column: null };

describe("pregunta del agente", () => {
  it("dice la accion, la tabla y los registros", () => {
    expect(ask({ statement: "dropTable", subject: { action: "dropTable", ...clientes }, rows: 12480 })).toEqual(["¿Permitir que Claude elimine la tabla «clientes»?", "12.480 registros serán eliminados."]);
    expect(ask({ statement: "truncate", subject: { action: "truncate", ...clientes }, rows: 1 })).toEqual(["¿Permitir que Claude vacíe la tabla «clientes»?", "1 registro será eliminado."]);
    expect(ask({ statement: "deleteWithoutWhere", subject: { action: "delete", ...clientes }, rows: 12480 })[0]).toBe("¿Permitir que Claude elimine los 12.480 registros de «clientes»?");
    expect(ask({ statement: "dropColumn", subject: { action: "dropColumn", table: "clientes", column: "fax" } })[0]).toBe("¿Permitir que Claude elimine la columna «fax» de «clientes»?");
    expect(ask({ subject: { action: "insert", ...clientes }, rows: 3 })[0]).toBe("¿Permitir que Claude agregue 3 registros a «clientes»?");
    expect(ask({ subject: { action: "update", ...clientes }, rows: 1 })[0]).toBe("¿Permitir que Claude modifique 1 registro de «clientes»?");
  });

  it("no afirma lo que no sabe", () => {
    expect(ask({ subject: { action: "update", ...clientes } })[0]).toBe("¿Permitir que Claude modifique registros de «clientes»?");
    expect(ask({})).toEqual(["¿Permitir que Claude ejecute esta instrucción?", "No se puede saber qué modificará."]);
    expect(ask({ statement: "dropTable", subject: { action: "dropTable", ...clientes } })[1]).toBe("Sus registros serán eliminados.");
  });
});
