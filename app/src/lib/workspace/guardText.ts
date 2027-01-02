// Que se le pregunta al usuario antes de ejecutar algo que borra, o que
// modifica produccion. El backend dice que hace la sentencia y a que.
import type { MessageKey, Translate } from "$lib/i18n";
import type { DestructiveStatement, StatementSubject } from "$lib/types";

export interface GuardText {
  title: string;
  message: string;
  confirm: string;
  // Se pierde algo.
  loses: boolean;
}

// El schema solo se dice cuando no es el de la conexion.
export const shownName = (table: string, schema: string | null) => (schema && table.startsWith(`${schema}.`) ? table.slice(schema.length + 1) : table);

interface Rule {
  action: StatementSubject["action"];
  ask: MessageKey;
  message: MessageKey;
  confirm: MessageKey;
  // Como se llama en SQL, para cuando va entre otras sentencias.
  what: string;
  noWhere?: true;
}

const RULES: Record<Exclude<DestructiveStatement, "writeInProduction">, Rule> = {
  deleteWithoutWhere: { action: "delete", ask: "workspace.guard.ask.delete", message: "workspace.guard.noWhere", confirm: "workspace.guard.deleteAll", what: "DELETE", noWhere: true },
  updateWithoutWhere: { action: "update", ask: "workspace.guard.ask.update", message: "workspace.guard.noWhere", confirm: "workspace.guard.updateAll", what: "UPDATE", noWhere: true },
  truncate: { action: "truncate", ask: "workspace.guard.ask.truncate", message: "workspace.guard.records", confirm: "actions.truncate", what: "TRUNCATE" },
  dropTable: { action: "dropTable", ask: "workspace.guard.ask.dropTable", message: "workspace.guard.records", confirm: "actions.drop", what: "DROP TABLE" },
  dropSchema: { action: "drop", ask: "workspace.guard.ask.dropSchema", message: "workspace.guard.contents", confirm: "actions.drop", what: "DROP SCHEMA" },
  dropDatabase: { action: "drop", ask: "workspace.guard.ask.dropDatabase", message: "workspace.guard.contents", confirm: "actions.drop", what: "DROP DATABASE" },
  dropColumn: { action: "dropColumn", ask: "workspace.guard.ask.dropColumn", message: "workspace.guard.columnData", confirm: "actions.drop", what: "DROP COLUMN" },
};

const WRITES: Partial<Record<StatementSubject["action"], MessageKey>> = {
  insert: "workspace.guard.ask.insert",
  update: "workspace.guard.ask.updateSome",
  delete: "workspace.guard.ask.deleteSome",
  addColumn: "workspace.guard.ask.structure",
  alterTable: "workspace.guard.ask.structure",
  createTable: "workspace.guard.ask.createTable",
  drop: "workspace.guard.ask.drop",
};

export function guardText(
  { statements, subject, schema }: { statements: readonly (DestructiveStatement | null)[]; subject?: StatementSubject | null; schema: string | null },
  text: Translate,
  language: string,
): GuardText {
  const count = statements.length;
  // Lo que se pierde, sin repetir; escribir en produccion no lo es.
  const rules = [...new Set(statements)].flatMap((one) => (one && one !== "writeInProduction" ? [RULES[one]] : []));
  const table = subject?.table ? shownName(subject.table, schema) : "";
  const column = subject?.column ?? "";
  const run = text("workspace.guard.run");
  const rule = rules[0];
  if (count === 1 && rule && table && subject?.action === rule.action) {
    return { title: text(rule.ask, { table, column }), message: text(rule.message), confirm: text(rule.confirm), loses: true };
  }
  const asked = count === 1 && table ? (rule ? (subject?.action === "alterTable" ? WRITES.alterTable : undefined) : WRITES[subject!.action]) : undefined;
  const title = count > 1 ? text("workspace.guard.ask.many", { count }) : asked ? text(asked, { table }) : text("workspace.guard.ask.one");
  const message = !rule
    ? ""
    : asked && rule.action === "truncate"
      ? text("workspace.guard.someRecords")
      : text("workspace.guard.hasOne", {
          what: new Intl.ListFormat(language, { type: "conjunction" }).format(rules.map(({ what, noWhere }) => (noWhere ? text("workspace.guard.without", { what }) : what))),
        });
  return { title, message, confirm: run, loses: !!rule || subject?.action === "delete" || subject?.action === "drop" };
}
