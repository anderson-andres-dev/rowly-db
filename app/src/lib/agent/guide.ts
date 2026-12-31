// Como se hace cada cosa a mano en Rowly DB, para que el agente lo enseñe con
// los nombres que el usuario tiene en pantalla: salen de los textos y de los
// atajos de esta ventana, en su idioma.
import { get } from "svelte/store";
import { t } from "$lib/i18n";
import { shortcuts } from "$lib/stores/shortcuts";

export function appGuide() {
  const text = get(t);
  const list = get(shortcuts);
  const keys = (id: string) => list.find((command) => command.id === id)?.keys ?? "";
  const button = (label: string, id?: string) => `«${label}»${id && keys(id) ? ` (${keys(id)})` : ""}`;
  return {
    edit: `Double-click a cell, or just type on it; Enter goes down, Tab right. Typing with several cells selected fills them all. The edits are a draft until saved.`,
    addOrDeleteRows: `${button(text("results.addRow"))} and ${button(text("results.deleteRows"))} in the bar over the grid. Choose a whole row by its number.`,
    save: `${button(text("results.applyChanges"), "submit-result-changes")} saves the whole draft at once, or nothing if the database rejects a row. Deleting rows asks first. Your own drafts: ${button(text("results.actions.review"))}, and then ${button(text("results.applyChanges"))}.`,
    undo: `${button(text("results.undo"), "revert-result-changes")} before saving, ${button(text("shortcuts.redo-result-changes.label"), "redo-result-changes")} to bring it back. After saving, ${button(text("results.undoSaved"))} puts back edited cells, with a confirmation. Deleted or added rows cannot be put back that way.`,
    excel: `${button(text("results.export.title"))} saves a CSV, which Excel and Google Sheets open. Or select cells, copy and paste them there. There is no .xlsx.`,
    share: `Rowly DB does not send mail or messages: export the CSV, or save the report as a page or PDF, and attach it.`,
    find: `${button(text("results.find.label"))} searches only the loaded rows. ${button(text("results.filters.toggle"))}, the funnel over the grid, filters the whole table: choose the column and «contains» for part of a name. You can also filter for them with show_data.`,
    shortcuts: "Settings, Shortcuts. open_settings opens it.",
    backup: "Rowly DB makes no backups. Before a large delete suggest exporting those rows.",
    numbersAndDates: "24,99 and 1.250,50 are understood, and 31/12/2026, «hoy» and «ahora». The day and month of 05/06/2026 are not told apart: write 2026-06-05.",
    newConnection: `The agent cannot open the connection form. It is on the Connections screen: ${button(text("connections.newConnection"))}. The connection switcher only lists saved ones.`,
    compare: "When comparing periods, name each period in the labels, including every row of figures.",
    whyNotEditable: "Rows can be edited when the query reads one table with its primary key. With a join, or without a key, open the table itself with open_table.",
  };
}
