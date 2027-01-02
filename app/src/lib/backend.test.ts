import { describe, expect, it } from "vitest";
import { backendText } from "$lib/backend";
import backend from "$lib/i18n/messages/backend";

describe("backendText", () => {
  it("traduce los mensajes de la app y deja tal cual los de la base", () => {
    expect(backendText({ key: "edit.noPrimaryKey", params: { table: "pedidos" } })).toBe(
      "La tabla pedidos no tiene clave primaria.",
    );
    expect(backendText("Unknown column 'x' in 'field list'")).toBe("Unknown column 'x' in 'field list'");
    expect(backendText({ key: "algo.nuevo" })).toBe("algo.nuevo");
  });

  it("un fallo de red al buscar paquetes llega traducido, sin el texto de reqwest (#64)", () => {
    // Lo que manda support.rs con el puerto cerrado (test de Rust
    // a_closed_port_says_the_server_does_not_respond_not_what_reqwest_says).
    const text = backendText({ key: "support.network.unreachable" });
    expect(text).toBe("No se pudo consultar los paquetes: el servidor no responde.");
    expect(text).not.toContain("error sending request for url");
    expect(backendText({ key: "support.network.status", params: { status: "404" } })).toBe(
      "No se pudo consultar los paquetes: el servidor respondió con el error 404.",
    );
  });
});

// Toda clave que emite el backend (Message::key en Rust) tiene que tener su
// texto; si no, la interfaz mostraria la clave.
const rustFiles = import.meta.glob(["../../../crates/**/src/**/*.rs", "../../src-tauri/src/**/*.rs"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("mensajes del backend", () => {
  it("cada clave que emite Rust tiene texto", () => {
    // Sin los modulos de test, que usan claves de ejemplo.
    const sources = Object.values(rustFiles).map((source) => source.split("#[cfg(test)]")[0]);
    expect(sources.length).toBeGreaterThan(10);
    const keys = new Set<string>();
    for (const source of sources) {
      for (const match of source.matchAll(/(?:Diagnostic)?Message::key\("([^"]+)"\)/g)) keys.add(match[1]);
      // soft(..., "categoria", warnings) -> introspect.<categoria>
      for (const match of source.matchAll(/soft\([\s\S]*?"(\w+)",\s*warnings,?\s*\)/g)) keys.add(`introspect.${match[1]}`);
      // NotEditable::as_key -> notEditable.<motivo>
      for (const match of source.matchAll(/NotEditable::\w+ => "(\w+)"/g)) keys.add(`notEditable.${match[1]}`);
      // support::Network::key -> support.network.<motivo>
      for (const match of source.matchAll(/Network::\w+(?:\(_\))? => "(support\.network\.\w+)"/g)) keys.add(match[1]);
    }
    expect(keys.size).toBeGreaterThan(40);
    const known = new Set(Object.keys(backend.es));
    expect([...keys].filter((key) => !known.has(key))).toEqual([]);
  });
});

// Un solo camino por comando del backend: cada invoke("…") tiene un dueño.
// Ejecutar SQL, cargar el catalogo o guardar una consola por otra ruta se
// saltaria lo que ese dueño hace antes (el guard, la generacion de la
// conexion, el volcado con retraso). Un comando nuevo se agrega aqui con su
// dueño.
const OWNERS: Record<string, string> = {
  ack_terminal: "lib/terminal.ts",
  agent_permissions: "lib/agent/bridge.ts",
  agent_status: "lib/agent/bridge.ts",
  analyze_sql: "lib/editor/analysisSession.ts",
  apply_object_action: "lib/objectActions/objectActions.ts",
  apply_object_source: "lib/objectSource/sources.ts",
  apply_result_changes: "lib/results/resultEditing.ts",
  apply_table_design: "lib/tableDesign/tableDesign.ts",
  cancel_query: "lib/queryExecution.ts",
  check_support_updates: "lib/stores/supportPackages.ts",
  classify_statements: "lib/queryExecution.ts",
  close_console_session: "lib/queryExecution.ts",
  close_terminal: "lib/terminal.ts",
  column_values: "lib/queryExecution.ts",
  complete_agent_request: "lib/agent/bridge.ts",
  connect: "lib/stores/connection.ts",
  console_in_transaction: "lib/queryExecution.ts",
  count_query_rows: "lib/queryExecution.ts",
  count_report_dataset: "lib/report/reports.ts",
  create_sql_file: "lib/sqlFiles.ts",
  create_terminal: "lib/terminal.ts",
  database_explorer: "lib/stores/connection.ts",
  delete_connection_password: "lib/credentials.ts",
  design_table: "lib/tableDesign/tableDesign.ts",
  disconnect: "lib/stores/connection.ts",
  execute_query: "lib/queryExecution.ts",
  export_query_to_file: "lib/components/results/ExportDialog.svelte",
  install_release: "lib/stores/updates.ts",
  install_support_package: "lib/stores/supportPackages.ts",
  list_releases: "lib/stores/updates.ts",
  list_saved_reports: "lib/report/saved.ts",
  list_spaces: "lib/stores/spaces.ts",
  list_sql_dir: "lib/sqlFiles.ts",
  load_connection_password: "lib/credentials.ts",
  load_object_source: "lib/objectSource/sources.ts",
  load_table_design: "lib/tableDesign/tableDesign.ts",
  log_report_use: "lib/report/saved.ts",
  object_names: "lib/objectFinder/names.ts",
  preview_result_changes: "lib/results/resultEditing.ts",
  prune_console_texts: "lib/stores/queryConsoles.ts",
  read_console_text: "lib/stores/queryConsoles.ts",
  read_report_dataset: "lib/report/reports.ts",
  read_saved_report: "lib/report/saved.ts",
  read_sql_file: "lib/sqlFiles.ts",
  release_highlight: "lib/stores/updates.ts",
  remember_window_background: "lib/theming/theme.ts",
  remove_space: "lib/stores/spaces.ts",
  remove_support_package: "lib/stores/supportPackages.ts",
  rename_sql_file: "lib/sqlFiles.ts",
  resize_terminal: "lib/terminal.ts",
  restart_app: "lib/stores/updates.ts",
  result_edit_info: "lib/results/resultEditing.ts",
  review_object_action: "lib/objectActions/objectActions.ts",
  review_object_source: "lib/objectSource/sources.ts",
  rewrite_select: "lib/queryExecution.ts",
  save_connection_password: "lib/credentials.ts",
  save_report: "lib/report/saved.ts",
  save_space: "lib/stores/spaces.ts",
  set_agent_permission: "lib/agent/bridge.ts",
  set_support_line_enabled: "lib/stores/supportPackages.ts",
  set_visible_schemas: "lib/stores/connection.ts",
  set_window_folder: "lib/stores/spaces.ts",
  set_window_shared: "lib/stores/spaces.ts",
  ssh_config_hosts: "lib/stores/sshTunnels.ts",
  start_agent_session: "lib/agent/bridge.ts",
  support_lines: "lib/stores/supportPackages.ts",
  table_definition: "lib/tableDefinition.ts",
  terminal_shells: "lib/terminal.ts",
  test_connection: "lib/stores/connection.ts",
  test_ssh_tunnel: "lib/stores/sshTunnels.ts",
  trash_saved_report: "lib/report/saved.ts",
  trash_sql_file: "lib/sqlFiles.ts",
  trust_ssh_host: "lib/connections/hostTrust.ts",
  update_context: "lib/stores/updates.ts",
  write_console_text: "lib/stores/queryConsoles.ts",
  write_report_html: "lib/report/saved.ts",
  write_sql_file: "lib/sqlFiles.ts",
  write_terminal: "lib/terminal.ts",
};

const sources = import.meta.glob(["../**/*.ts", "../**/*.svelte", "!../**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("superficie IPC", () => {
  it("each backend command is invoked from a single owner module", () => {
    const found: Record<string, Set<string>> = {};
    for (const [path, source] of Object.entries(sources)) {
      if (path.includes("/routes/dev-preview/")) continue;
      for (const match of source.matchAll(/invoke(?:<[^(]*>)?\(\s*"([a-z_]+)"/g)) {
        // Rutas desde src/: el glob las da relativas a src/lib.
        (found[match[1]] ??= new Set()).add(path.startsWith("./") ? `lib/${path.slice(2)}` : path.replace(/^\.\.\//, ""));
      }
    }
    expect(Object.fromEntries(Object.entries(found).map(([command, files]) => [command, [...files]]))).toEqual(
      Object.fromEntries(Object.entries(OWNERS).map(([command, owner]) => [command, [owner]])),
    );
  });
});
