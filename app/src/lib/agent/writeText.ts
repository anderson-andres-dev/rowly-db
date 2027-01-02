// Que se le pregunta al usuario cuando el agente quiere modificar algo.
import type { WriteRequest } from "$lib/agent/prompts";
import type { MessageKey, Translate } from "$lib/i18n";
import { shownName } from "$lib/workspace/guardText";

const ROWS = { insert: "insert", update: "update", delete: "delete" } as const;

export interface WriteText {
  title: string;
  message: string;
}

export function writeText(agent: string, { subject, statement, rows, schema }: WriteRequest, text: Translate, number: (value: number) => string): WriteText {
  const table = subject.table ? shownName(subject.table, schema) : "";
  const column = subject.column ?? "";
  const count = rows === null ? "" : number(rows);
  const ask = (key: MessageKey) => text(key, { agent, table, column, count });
  const amount = rows === null ? "some" : rows === 1 ? "one" : "other";
  const { action } = subject;
  const lost = rows === null ? text("workspace.guard.records") : rows === 0 ? text("actions.empty") : text(rows === 1 ? "actions.losesRow" : "actions.losesRows", { count });

  if (!table) return { title: ask("agent.write.unknown"), message: text("agent.write.unknownNote") };
  switch (action) {
    case "insert":
    case "update":
    case "delete": {
      const all = statement === "deleteWithoutWhere" || statement === "updateWithoutWhere";
      return { title: ask(all ? `agent.write.${action === "delete" ? "deleteAll" : "updateAll"}.${amount}` : `agent.write.${ROWS[action]}.${amount}`), message: "" };
    }
    case "truncate":
      return { title: ask("agent.write.truncate"), message: lost };
    case "dropTable":
      return { title: ask("agent.write.dropTable"), message: lost };
    case "dropColumn":
      return { title: ask("agent.write.dropColumn"), message: "" };
    case "addColumn":
      return { title: ask("agent.write.addColumn"), message: "" };
    case "createTable":
      return { title: ask("agent.write.createTable"), message: "" };
    case "alterTable":
      return { title: ask("agent.write.alterTable"), message: statement === "truncate" ? text("workspace.guard.someRecords") : statement === "dropColumn" ? text("workspace.guard.hasOne", { what: "DROP COLUMN" }) : "" };
    case "drop":
      return { title: ask("agent.write.drop"), message: statement === "dropSchema" || statement === "dropDatabase" ? text("workspace.guard.contents") : "" };
    default:
      return { title: ask("agent.write.unknown"), message: text("agent.write.unknownNote") };
  }
}
