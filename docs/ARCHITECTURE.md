# Architecture

**English** · [Español](ARCHITECTURE.es.md)

Rowly DB is the app. Khipu is its engine, which is why the crates are named `khipu-*`.

This document explains how Rowly DB is built and where each kind of code is allowed to live. Quality obligations for SQL (what to test, on which versions) are in [SQL_ENGINE.md](../SQL_ENGINE.md); adding or changing a database engine is in [ENGINE_GUIDE.md](../ENGINE_GUIDE.md).

## The idea

The core (`khipu-engine`) parses SQL, classifies it before it runs, keeps the schema catalog and builds suggestions without knowing about Tauri, Svelte, a driver or any particular database. Everything that differs from one database to another is **declared** in one place per engine and asked for by the shared code:

- the SQL rules of an engine in its `EngineDefinition` (Rust) and its profile (TypeScript);
- what changes between server versions as **data** in `support/<engine>.json`;
- the wire protocol in a driver that implements `DbConnector`.

Shared code never compares engine names. Tests enforce it (see [Boundaries that check themselves](#boundaries-that-check-themselves)).

## Five things that are not the same

| Concept | What it is | Where it lives | Example |
| :--- | :--- | :--- | :--- |
| **Engine** | The identity a connection profile picks, with its SQL rules | `Dialect` (`crates/engine/src/lib.rs`), id `mysql` / `mariadb` / `postgres` | `Dialect::MariaDb` |
| **Dialect** (SQL rules) | How the engine writes and reads SQL: parser, quoting, strings, comments, routine bodies, what the guard must know | `EngineDefinition` (`crates/engine/src/dialects/<engine>.rs`) and `SqlProfile` (`app/src/lib/engines/<engine>.ts`) | MariaDB reuses sqlparser's MySQL parser but has its own definition: it also runs `/*M! … */` and has its own lines |
| **Protocol driver** | Transport, TLS, types, catalog queries | A crate in `crates/drivers/<protocol>` implementing `DbConnector` | `khipu-driver-mysql` serves both MySQL and MariaDB |
| **Exact server release** | What the connected server reports | `ServerIdentity` (`crates/driver-core`): the engine the driver *detected* and its version numbers | `11.8.9-MariaDB` → engine `mariadb`, `[11, 8, 9]` |
| **Behavior line** | A range of releases that behave the same for Rowly DB | A `line` of `support/<engine>.json`, chosen by `EngineLines::effective` | `11.7` (MariaDB 11.7 and later) |

**MariaDB is not MySQL.** They share a protocol, so they share a driver. They do not share an engine: MariaDB has its own `Dialect` variant, `EngineDefinition`, profile, lines, verified releases and line fixtures (`tests/sql/mariadb/`); it reuses MySQL's common corpus only where a test proves it applies. Sharing a parser or a protocol never authorizes sharing guard rules, quoting, introspection or capabilities without tests.

The profile's engine and the detected engine can differ (a "MySQL" profile pointed at a MariaDB server). `ConnectionEngineContext` keeps both: the line comes from the detected engine, and the analysis applies it only when both are the same engine (`engine_context.rs`).

## Layers and dependencies

Who may depend on whom. The graph is **generated from the code** by `tools/architecture/graph.mjs`: every arrow is a real `use`, `mod`, `include_str!`, import or Tauri call. The tool fails in CI if an arrow appears that `tools/architecture/model.json` does not allow, so this picture cannot drift from the code.

Blue is shared code, orange is code of one engine, green is versioned data, grey is tests and tooling. A dotted arrow reads data.

<!-- generated: dependencies (tools/architecture/graph.mjs) -->
```mermaid
flowchart TB
  subgraph Frontend
    frontend["Frontend (Svelte)"]:::common
    profiles["Engine profiles (app/src/lib/engines)"]:::engine
  end
  subgraph Backend
    backend["Tauri backend (app/src-tauri)"]:::common
    registry["Driver registry (drivers.rs)"]:::engine
  end
  subgraph Core
    engine["Engine core (khipu-engine)"]:::common
    definitions["EngineDefinition per engine (dialects/)"]:::engine
    lsp["khipu-lsp (stub)"]:::common
  end
  subgraph Drivers
    driver_core["Driver contract (khipu-driver-core)"]:::common
    ssh_tunnel["SSH tunnel (khipu-ssh-tunnel)"]:::common
    driver_mysql["MySQL protocol driver (MySQL, MariaDB)"]:::engine
    driver_postgres["PostgreSQL protocol driver"]:::engine
  end
  subgraph Data
    line_data[("support/*.json (version lines)")]:::data
    test_servers[("tools/test-dbs/lines.json (test servers, verified)")]:::data
    vendor[("tools/support/vendor-support.json (vendor dates)")]:::data
    contract[("tests/engines/contract.json")]:::data
    corpus[("tests/sql (corpus, coverage.json)")]:::data
  end
  backend --> driver_core
  backend --> engine
  backend --> registry
  backend --> ssh_tunnel
  backend --> test_servers
  backend --> vendor
  definitions -.->|reads| line_data
  driver_mysql --> driver_core
  driver_mysql --> engine
  driver_postgres --> driver_core
  driver_postgres --> engine
  engine --> definitions
  engine -.->|reads| line_data
  frontend -.->|IPC| backend
  frontend --> profiles
  profiles --> frontend
  profiles -.->|reads| line_data
  registry --> driver_core
  registry --> driver_mysql
  registry --> driver_postgres
  registry --> engine
  classDef common fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
  classDef engine fill:#ffedd5,stroke:#c2410c,color:#0f172a
  classDef data fill:#dcfce7,stroke:#15803d,color:#0f172a
  classDef infra fill:#e5e7eb,stroke:#4b5563,color:#0f172a
```
<!-- /generated: dependencies -->

<!-- generated: infrastructure (tools/architecture/graph.mjs) -->
| Tests and tooling | Depend on |
| :--- | :--- |
| Real-server harness (crates/server-tests) | Driver contract (khipu-driver-core); Engine core (khipu-engine); Matrix, evidence, packs, inventory (tools/); MySQL protocol driver (MySQL, MariaDB); PostgreSQL protocol driver; SSH tunnel (khipu-ssh-tunnel); support/*.json (version lines); tests/sql (corpus, coverage.json); tools/test-dbs/lines.json (test servers, verified) |
| Matrix, evidence, packs, inventory (tools/) | Frontend (Svelte); support/*.json (version lines); tests/engines/contract.json; tests/sql (corpus, coverage.json); tools/support/vendor-support.json (vendor dates); tools/test-dbs/lines.json (test servers, verified) |
| CI (.github/workflows) | Matrix, evidence, packs, inventory (tools/); Real-server harness (crates/server-tests); support/*.json (version lines); tests/engines/contract.json; tests/sql (corpus, coverage.json); tools/test-dbs/lines.json (test servers, verified) |
<!-- /generated: infrastructure -->

Rules the graph shows:

1. **Shared code reaches an engine only through its registry.** `Dialect::definition()` (the one `match` on engines in the core), `DatabaseKind` and the driver factory in `app/src-tauri/src/drivers.rs` (the only backend file that names a concrete driver), and `ENGINES` / `connectionDrivers` in the frontend.
2. **The core depends on nothing of ours.** `khipu-engine` knows no driver, not even `driver-core`. `khipu-driver-core` depends on nothing either.
3. **Drivers read the core only for line data** (`khipu_engine::lines`: since which release each catalog capability exists), never for guard rules.
4. **The frontend talks to the backend only through Tauri commands**, each with a single owner module (`app/src/lib/backend.test.ts`).
5. **Versioned data is read, not copied.** `support/<engine>.json` is embedded by each definition and imported by each profile; `tools/test-dbs/lines.json` and `tools/support/vendor-support.json` are embedded by the backend to show verification and vendor support.

There is no target graph different from this one: the dependency structure already matches the intended design. What remains as debt is inside the boxes, not between them (see [Known limits](#known-limits)).

## How SQL flows

Generated from the same model. Each box points to a real symbol (`anchor` in `model.json`), and the tool fails if it disappears.

<!-- generated: sql-flow (tools/architecture/graph.mjs) -->
```mermaid
flowchart TB
  subgraph path_user["SQL the user writes"]
    user["SQL the user writes"]:::common
    split["splitter (frontend)"]:::common
    analyze["analyzer: diagnostics only, never a gate"]:::common
    guard["guard: classify_sql_with (session mode)"]:::common
    confirm["user confirmation if destructive or production write"]:::common
    rewrite["rewrite to sort / page / count (sqlparser AST)"]:::common
    guard2["guard again on the rewritten text + same strings"]:::common
  end
  subgraph path_run["Execution on the console connection"]
    console["DbConnector on the window's ConsoleConnection"]:::common
    prepare["driver prepares before running (defense in depth)"]:::engine
  end
  subgraph path_generated["SQL Rowly DB generates from the catalog"]
    grid["grid changes (Rowly-generated, not user text)"]:::common
    generated["editing::build_change_statements: table and full primary key from the catalog"]:::common
    pool["pool, one transaction (execute_in_transaction)"]:::common
  end
  subgraph path_fixed["Fixed SQL of a definition or driver"]
    constant["fixed SQL of a definition or driver (sql_mode, cancel, session defaults)"]:::engine
  end
  subgraph path_introspection["Introspection"]
    introspect["introspection queries (driver, per protocol)"]:::engine
    model["SchemaObjects (driver-core model)"]:::common
    catalog["SchemaCatalog (engine) and explorer"]:::common
    complete["autocomplete: inserts text into the editor"]:::common
  end
  server["database server"]:::infra
  user -->|"statements"| split
  split -.->|"while typing"| analyze
  split -->|"execute_query"| guard
  guard -->|"RequiresConfirmation"| confirm
  confirm -->|"confirmed: classified again"| guard
  guard -->|"NotDestructive"| rewrite
  rewrite -->|"rewritten text"| guard2
  guard2 -->|"accepted"| console
  guard2 -->|"rejected: the original text"| console
  guard -->|"not pageable: the original text"| console
  console --> prepare
  prepare --> server
  grid -->|"apply_result_changes"| generated
  catalog -->|"table and key must exist"| generated
  generated -->|"production: confirmed by the user"| pool
  pool --> server
  constant -->|"no user text"| server
  server --> introspect
  introspect --> model
  model -->|"services/catalog.rs"| catalog
  catalog --> complete
  catalog -.->|"names (A6)"| analyze
  complete -.->|"becomes user SQL"| user
  classDef common fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
  classDef engine fill:#ffedd5,stroke:#c2410c,color:#0f172a
  classDef data fill:#dcfce7,stroke:#15803d,color:#0f172a
  classDef infra fill:#e5e7eb,stroke:#4b5563,color:#0f172a
  linkStyle 1,21,22 stroke:#6b7280,stroke-dasharray:4
  linkStyle 8 stroke:#15803d
```
<!-- /generated: sql-flow -->

Read it as three paths:

**SQL the user writes** (the editor, history, a table tab, a filter, a suggestion once inserted). The frontend splits the console into statements; the analyzer only draws diagnostics and never decides anything. Execution goes to the backend, where the **guard** (`classify_sql_with`, with the session mode) decides: it rejects, asks for confirmation (destructive statements, every write in production; the backend classifies the confirmed text again) or accepts. To filter by a column's funnel, sort, page or count, the backend **rewrites** the accepted statement (`khipu_engine::pagination`). That rewritten text is what reaches the server, so it must read back with the same strings and pass the guard again; if not, the original text runs. A funnel filter wraps the statement (`SELECT * FROM (…) WHERE …`) and compares each column by the bytes of its displayed text, so `abc` never takes `ABC` with it; its values come from the database as literals written with the session's escaping rule. When the backend cannot filter (the statement does not page, column names repeat, or the server rejects the filter), the grid filters the loaded rows. Nothing transformed after the guard runs without that second check. The driver then runs it on the window's console connection, and prepares it first: a defense in depth the guard does not rely on (SQL_ENGINE §8).

**SQL Rowly DB generates from the catalog.** Applying grid changes does not run user text, so it does not go through the guard. `editing::build_change_statements` writes the `UPDATE`/`INSERT`/`DELETE` only for a table of the loaded catalog, by its complete primary key, with the engine's quoting and the session's literal rules; in production, or when it deletes rows, only after the user confirms; on the pool, in one transaction. An `UPDATE` also requires the edited columns to still hold what the grid showed (`RowUpdate::was`, for the types that compare exactly with their text): if another session changed them, nothing is written and the user is told. A `DELETE` requires the same of the whole visible row (`RowDelete::was`).

**Fixed SQL of a definition or driver.** Reading the session mode (`sql_mode_query`), cancelling, session defaults and the catalog queries are constants of their owner, with no user text.

**Introspection** goes the other way: each driver queries its server's catalog with the capabilities of its line and fills the shared `SchemaObjects` model; the backend turns it into the engine's `SchemaCatalog` (`services/catalog.rs`), which feeds autocomplete and name checks. What autocomplete inserts is user SQL from then on.

## Where engine-specific code may live

| Rule | Owner |
| :--- | :--- |
| Engine identity and registry | `Dialect`, `ALL`, `definition()` in `crates/engine/src/lib.rs` |
| Parser, quoting, strings, comments, routine bodies, generated SQL rules, what the guard must know | Its `EngineDefinition`. A mechanism one engine needs becomes a field of the definition, used by shared code, never an `if` on the engine |
| What changes between versions (capabilities, reserved words, removed syntax) | Data in `support/<engine>.json`. Never code |
| Protocol, TLS, column types, catalog queries | The driver of its protocol |
| Connection profile, logo, default port | `app/src/lib/connections.ts` |
| Editor profile (lexing, quoting, errors, built-in functions) | `app/src/lib/engines/<engine>.ts`; `tests/engines/contract.json` pins what must match Rust |
| Backend profile → engine → driver | `app/src-tauri/src/drivers.rs` |
| Test servers and verified releases | `tools/test-dbs/lines.json`, with the corpus in `tests/sql/<engine>/` |
| Vendor support dates | `tools/support/vendor-support.json` (display only) |

Every driver is compiled into the app. There are no Cargo features to leave one out.

## Sources of truth

Each fact has one owner. Where a copy is unavoidable, a test keeps it equal.

| Concept | Owner (source) | Consumers | Copies and their protection |
| :--- | :--- | :--- | :--- |
| Engine ids | `Dialect::ALL` | backend, drivers, tests | `DatabaseKind`, `Engine` (server-tests), `ConnectionDriver` and `ENGINES` (frontend), `tests/engines/contract.json`: each compared with `Dialect::ALL` by a test |
| Exact release | The server, read by its driver (`ServerIdentity`) | `ConnectionEngineContext` | none |
| Behavior line, revision, capabilities, reserved words, removed syntax | `support/<engine>.json`, parsed by `khipu_engine::lines` | drivers (capabilities), analyzer (removed syntax), generated SQL and frontend profiles (reserved words), context (line, revision) | Line ids in `lines.json` (`crates/engine/tests/lines.rs`); a downloaded pack replaces a line only with a higher revision |
| Compatibility floor | `COMPATIBILITY_FLOOR_*` in each driver's `version.rs` | the explorer warning | Equal to the start of the first line (`the_floor_is_where_the_first_line_starts`) |
| Vendor support status | `tools/support/vendor-support.json` | context | `tools/test-dbs/window.mjs` applies the same window rule in CI |
| Verified releases | `verified` in `tools/test-dbs/lines.json`, pinned by digest | context ("verified"), the matrix (`sql-engine.yml`), evidence | `e2e.yml`, `resources.yml` and `docker-compose.yml` images are checked against it (`crates/server-tests`) |
| Coverage of each S/A/G/D row | `tests/sql/coverage.json` | `tools/inventory/coverage.mjs` | Every real-server test must prove a row |
| Dependencies | `Cargo.lock`, `app/package-lock.json` | builds | `tools/inventory/dependencies.mjs`: only crates.io and registry.npmjs.org |

## Boundaries that check themselves

| Rule | Test |
| :--- | :--- |
| The core does not name or compare engines | `ningun_modulo_del_nucleo_compara_motores` (`crates/engine/src/lib.rs`) |
| The backend names engines only in its registry | `solo_el_registro_nombra_un_motor_concreto` (`app/src-tauri/src/drivers.rs`) |
| The frontend names engines only in its profiles and connection registry | `solo el perfil y el registro de conexiones nombran un motor concreto` (`app/src/lib/engines/contract.test.ts`) |
| The frontend never derives a line or version | `el frontend no deduce linea ni version` (same file) |
| A new engine cannot silently fall into another one's tests | Every `match` on `Engine` in `crates/server-tests` is exhaustive |
| Drivers do not compare versions by themselves | `no_known_consumer_declares_versioned_behavior_by_itself_again` (`crates/engine/tests/lines.rs`) |
| Packs never reach the guard | `k_the_guard_reads_no_line_data` (`app/src-tauri/src/support.rs`) |
| One path to run SQL, one owner per command | `app/src/lib/workspace/executionSession.test.ts`, `app/src/lib/backend.test.ts` |
| The dependency graph matches the allowed one | `tools/architecture/graph.mjs --check` |
| Only published releases of dependencies | `tools/inventory/dependencies.mjs` |

## Rules for the app

1. **One owner per piece of state.** The connection, the catalog, execution, tabs and the editor document live for different spans. A module reads another's state through its interface; it does not keep a second mutable copy.
2. **One path to run SQL.** Editor, history, table and paging go through the same classification, confirmation and execution. The UI never decides whether a statement is safe: the backend guard does.
3. **Dependencies point one way:** Svelte components → use cases → domain stores and contracts → Tauri and SQL adapters.
4. **Work proportional to what is visible.** The grid is a virtual window; the editor analyzes what changes. Opening tabs or leaving the app open does not multiply listeners, caches or queries.
5. **Optional costs fall on whoever enables them.** With no extension active, no extension code loads, no worker starts and no store is queried.
6. **Ask only when it matters.** A confirmation appears if something is lost for good, something else may stop working, or the connection is production. Everything else is done directly and, when possible, can be undone. One action asks at most once, and that dialog (`ConfirmDialog.svelte`) says everything at stake.

### Backend (`app/src-tauri/src`)

| Path | What it does |
| :--- | :--- |
| `lib.rs` | Builds the app and registers the commands. Nothing else. |
| `drivers.rs` | The engine registry of the backend: profile → `Dialect` → driver. |
| `state.rs` | `AppState`: the connections each window has open (`Connections`), one `ActiveConnection` each, with its connector, the SQL session of each console, its shared catalog (`Arc<SchemaCatalog>`, rebuilt only when the schemas change) and the queries that can be cancelled, each with the connector running it. Every request names its connection (`Wanted`), and `connection_of` refuses it when the window does not have it open. The agent only uses the connection the window was opened with. |
| `engine_context.rs` | Each connection's engine context, built once on connect: connection (kept when reloading the same database, new on any other), generation, engine, detected server, session mode, effective line and its revision, `schemaEpoch`, vendor support and verification. The frontend gets it read-only. |
| `support.rs` | Version support packs (SQL_ENGINE §11): signed index and packs, atomic install, removing and disabling, and each engine's active lines. Network only when the user asks. |
| `commands/` | One file per domain (`query`, `catalog`, `connection`, `files`, `results`). Each command adapts its arguments and calls what already exists; it never repeats the guard, the catalog or the pools. |
| `services/` | What the commands do, without Tauri: the engine catalog, console texts, `.sql` files, exporting and editing results. |
| `terminal.rs` | The integrated terminal: owns each PTY and its shell (see [Integrated terminal](#integrated-terminal)). |

### Frontend (`app/src/lib`)

| Path | What it does |
| :--- | :--- |
| `workspace/` | The run session (prepare, confirm, run, cancel, log), result tabs, grid changes, saving and closing consoles, the command registry and parameters. |
| `editor/` | Everything CodeMirror: configuration, analysis while typing, diagnostics, commands, autocomplete, cursor context, comments, formatting. Analysis does not depend on the DOM. |
| `results/` | The grid: virtual window, selection, search, sort, filters, clipboard, cell types and editing. |
| `connections/` | A connection's errors and identity, its test and the explorer tree. |
| `engines/` | Each engine's profile and `engineForContext`, which applies the session mode and the line's reserved words to it. |
| `stores/` | Shared state, each with one owner: connection and catalog (`connection.ts`), consoles (`queryConsoles.ts`), grid drafts (`resultEdits.ts`), history, settings. |
| `terminal.ts`, `components/Terminal.svelte`, `components/TerminalSession.svelte` | The terminal (its sessions, each shell with its xterm) and its IPC; loaded the first time it is opened. |

`SqlEditor.svelte` and `Workspace.svelte` only compose: they mount what these folders provide and translate events.

### Who owns each piece of state

| State | Owner | Invalidated |
| :--- | :--- | :--- |
| Connection | `ActiveConnection` in the backend; `stores/connection.ts` in the frontend | On going back to the list (`disconnect`) or closing the window |
| SSH tunnels: saved ones | `stores/sshTunnels.ts`; while a connection is edited, its copy in `connections/tunnelDrafts.svelte.ts` | On saving the form |
| SSH tunnels: open ones | `ActiveConnection.tunnel` in the backend | With the last connection that uses it |
| Engine, release and mode | `ConnectionEngineContext` | Never changes: reconnecting creates a new generation |
| Active lines and support packs | `support.rs` (`Dialect::activate_lines`); `stores/supportPackages.ts` calls them (no screen for now) | On install, removal or disabling; each connection keeps the ones it took on connect |
| Catalog | `ActiveConnection.catalog`; `catalogTables` and `databaseExplorer` in the frontend | Every schema change bumps `schemaEpoch` |
| Analysis cache | `editor/analysisSession.ts`, one at a time | Another generation, `schemaEpoch`, engine or set of tables the document creates; `analyze_sql` rejects requests made under another context |
| Consoles and their text | `stores/queryConsoles.ts` | When the console is closed |
| Console groups | `stores/consoleMosaic.ts`, per connection | When the console is closed or its group merged; consoles that no longer exist are settled on mount |
| Result groups | `Workspace.svelte`, in memory per console | When their tabs, the console or the app are closed |
| Grid drafts | `stores/resultEdits.ts` | On apply, revert or closing the tab |
| AI agent: session, capability and pending actions | `AppState.agents` in the backend | With its terminal session |
| AI agent: open reports and explanations | `lib/report/surfaces.ts` | With its tab |
| AI agent: saved reports and explanations | `services/artifacts.rs`, in `idw/reports` | When the user moves it to the trash |
| AI agent: what it may do without asking (share information, change data) | `AppState.agents.permissions`, in `idw/permissions.json` | When the user turns it off in Settings |
| Terminal: PTY and shell | `AppState.terminals` in the backend; the output buffer is xterm's | On closing the session, `exit` in the shell, closing the window or quitting the app |

Each backend command has a single frontend module that invokes it, pinned by `app/src/lib/backend.test.ts`: SQL runs only from `queryExecution.ts` (itself called only by `workspace/executionSession.ts`). A new command goes into that table with its owner. `app/src-tauri/src/lib.rs` checks that what is registered is exactly what the frontend invokes.

### Resources

Whatever repeats leaves nothing behind: 300 reconnections alternating engines, 300 cycles of opening, running and closing consoles with a theme switch, the terminal in the grid's place (with no console, across console switches, with `Alt+F12` and with several sessions), 300 cycles of opening and closing a session (every shell reaped, the backend back to its threads), idling with an open connection and with 1, 5 and 10 sessions, and 50 MB of terminal output plus `yes` for 30 s with the interface responsive and memory bounded. `app/tests/e2e/resources.mjs` checks it with the live JavaScript heap, the backend and the DOM, one job per scenario: on every PR that touches what a scenario exercises (`tools/ci/areas.json`), and all of them every night on `develop` and on every release ([tools/bench/README.md](../tools/bench/README.md#resource-cycles)).

### Tiled tab groups: consoles and results

The editor and the result use the same system, like VS Code's editor groups inside an i3-style tiling: each leaf of the tree (`workspace/mosaic.ts`) is a group with its own folder tab row (`tabs.css`) and the selected tab below. The groups (`workspace/tabGroups.ts`, no DOM) say which group each tab lives in and which one is shown; the shared mechanics (dividers, drag and drop, preview) are `components/MosaicArea.svelte`. No leaf adds bars of its own: each group's folder row names it, and the unfocused group's is gray (the accent marks focus only).

- **Editor.** Each group holds its consoles and files, with everything a console has: unsaved changes, rename, its menu, save or discard on close and a `+` that creates a console in that group. The active console is the focused group's selected one and new ones go into it. Groups are saved per connection (`stores/consoleMosaic.ts`). Each editor sits in a block keyed by console: switching to another console in the group, the one leaving saves its text into its own console.
- **Result.** The bottom one belongs to `resultConsole`: the active console if it is SQL; with a table focused, the last SQL console that had focus. The connection's table and data tabs share that row with the results of `resultConsole` and split into groups like them; they stay when the console changes, and with no console they are the whole row. Running adds the result to the focused group. Output and Terminal are not part of the tiling: Output is always the first tab of the top-left group and Terminal the last of the top-right one; open, it fills the whole result area below the top rows (it has its own sessions, `terminalBelowStrips`) and is never remounted. Result groups live in memory, per console, like their tabs.
- **Shared rules.** Each tab lives in exactly one group; a group left without tabs goes away and its sibling takes its place; a selected tab that closes gives way to another in its group. Each leaf is placed absolutely in a flat list keyed by id: rearranging never remounts editors or grids. Leaves slide only when the tree's shape changes, never on resize: on WebKitGTK a `left`/`width` transition while moving a divider left a strip unpainted. Result keys can equal console ids: every leaf lookup happens inside its own area.
- **Mouse, like browser tabs.** What is grabbed comes loose and a copy follows the pointer from where it was taken (`dragGhost.ts`); on drop it settles and, with no target or with `Esc`, it goes back. A tab leaves its row when pulled away vertically or out past its ends (`reorderable` with `detach`, `reorder.ts`). Dropped on a group's row or middle, it joins that group; on the third next to an edge, it creates a group on that side (left and right win on a wide group, top and bottom on a tall one); right against the outer edge, it splits the whole area. What is highlighted is the real rectangle in the resulting tree. Dividers are dragged or moved with the arrow keys.
- **One scrollbar.** Scrolling is native; `scrollbars.ts` draws the indicator over the panel under the pointer, with one set of listeners for the window. It is hidden, thin or, next to the edge, wide, and each step waits so crossing a panel lights nothing. A panel with fixed parts says where the bar starts with `--scrollbar-top` and `--scrollbar-left`. The terminal (xterm) keeps its own, with the same look (`styles/scrollbars.css`), where the panel dividers (`.panel-divider`) live too.
- **Fading edges.** Where content continues, the edge fades instead of cutting it. `lib/scrollFade.ts` masks lists (`scrollFade`) and lays short veils over large surfaces (`edgeFade`: grid, editor, output, reports), which leaves what scrolls untouched.
- **An app, not a page** (`styles/native.css`). The mouse selects nothing except text meant to be read or copied: fields, the editor text (not its line numbers), SQL blocks, the Output and a diagnostic's messages (`.selectable`). The Output has one row per entry, so it selects across them as running text, timestamps included; a floating control at its top right copies the last N lines (20, 50 —the default—, 100, a custom amount or all; remembered, `results/outputCopy.ts`). While dragging, nothing in the window gets selected (`:root.dragging`). Images and links are not draggable.
- **Keyboard; focus picks the area.** `Ctrl+Shift+M` opens `TilePicker` with what is not visible (in the editor, also a new console): it moves to a new group, `Enter` to the right and `Shift+Enter` below; with `Ctrl`, of the whole area. `Ctrl+Shift+F10` merges the focused group into its sibling. `Ctrl+Tab` walks the focused group's tabs. `F6` and `Shift+F6` walk everything in sight: areas, groups and the agent panel (`data-focus-part`). `Ctrl+Shift+PageUp/PageDown` moves the tab within its row and, from the edge, to the next group. When the focused element goes away, `recoverFocus` returns focus to its area. `menuKey.ts` opens, with the Menu key or `Shift+F10`, the same menu as a right click. Use `Ctrl+Shift+E` for the explorer, `Alt+4` for files, `Ctrl+Shift+J` for the editor and `Ctrl+Shift+G` for results. As in a browser, holding `Ctrl` and pressing `Tab`, `Tab`… moves forward and `Ctrl+Shift+Tab` goes back: measured with the real keyboard on WebKitGTK, Shift+Tab arrives with `key` "Unidentified" (its `code` is read, `eventKey` in `stores/shortcuts.ts`) and its repeats without Ctrl or Shift, so `keybindings.ts` tracks the physical modifiers by `code` (they last 3 s without key presses and are released when the window loses focus). Splitting never leaves a group below its minimum size in pixels (`MosaicArea.fits`); in a narrow group the tab row scrolls with `»` (`AllTabsButton.svelte`) listing every tab, and the result toolbar compacts (`@container`).

### The SSH tunnel

`crates/ssh-tunnel` opens it, with `russh`, and knows nothing of Tauri or of any engine: it logs in to one server or a chain of them, listens on `127.0.0.1` and carries each connection to the database. To the driver it is one more local server; TLS travels inside, end to end.

- **Lifetime.** An `ActiveConnection` keeps its `Tunnel`; connections that go the same way share it. Dropping the last one closes the SSH session and the port. A session that was cut opens again with the next connection, and the statement that was running says so (`query.tunnelCut`): it is never repeated by itself.
- **Host key.** It is checked against the user's own `known_hosts`. An unknown one fails with the key it saw; the interface asks once (`connections/hostTrust.ts`), writes it down and tries again. A changed one is always refused, with the line where the old one is.
- **«Verify CA and host».** The drivers compare the certificate with the host they connect to, so this mode goes through a private Unix socket and keeps the real name. Windows has no such socket: it is refused there, never weakened.
- **What is saved.** Tunnels are their own list (`stores/sshTunnels.ts`) and a profile names one, so several share it. Passwords and passphrases go to the system keyring, never to that list. `~/.ssh/config` fills in what the tunnel leaves empty; `ProxyCommand` is not run.
- **Tests.** An SSH server inside the crate's own tests, and `crates/server-tests/tests/tunnel.rs` against the real one of `tools/test-dbs`.

### Integrated terminal

A terminal session is the user's shell or the engine's own client already connected (`psql`, `mysql`). An AI agent's CLI and its sign-in run the same way in their own panel (see [The AI agent](#the-ai-agent)). The first two are the user's own work, not part of the SQL path: they do not go through the guard, and only what the user types reaches them. The database password goes to the client session only, in the environment of that process; the shell and the agent never receive it. With no saved password, the client asks for it in the terminal (`CliClient.ask_password`).

- **Ownership.** `terminal.rs` owns each PTY and its shell (`portable-pty`); the frontend only knows an id, and the id belongs to the window that opened it: another window cannot write to it, resize it, acknowledge it or close it. Commands: `create_terminal`, `write_terminal`, `resize_terminal`, `ack_terminal`, `close_terminal`. Output travels as raw bytes on one `Channel` and the exit code on another; xterm decodes UTF-8 incrementally, so a character split across two reads arrives whole.
- **Lifecycle.** Each terminal has two threads asleep in blocking calls, never polling: the reader (`read` → output) and the waiter (`wait` → removes the session → exit). Waiting apart from reading always reaps the shell, even when a detached process keeps the PTY open or ConPTY gives no end of input. Closing sends `SIGHUP` first (Windows: `TerminateProcess`), waits up to 500 ms and only then drops the PTY: on drop, portable-pty's writer sends a newline and EOF, which would run whatever was left typed at the prompt. A destroyed window closes its terminals; `RunEvent::Exit` closes them all, because with `panic = "abort"` no `Drop` of the state runs. The shell is a session leader and the hangup reaches its jobs; whatever the user detached on purpose (`nohup`, `disown`, `setsid`) survives. portable-pty closes inherited descriptors in the child: the shell never gets Rowly's database sockets.
- **Flow control.** The frontend acknowledges what xterm has processed in 64 KiB steps; the reader stops at 1 MiB unacknowledged, the PTY fills and the kernel throttles the writer. Without it, `yes` grew the backend about 80 MB/s and, past 50 MB pending in xterm, the terminal stopped for good.
- **Shell and environment.** Linux and macOS: `$SHELL` if executable, else passwd, else `/bin/sh`, as a login shell. Windows: `pwsh.exe`, else `powershell.exe` (both with `-NoLogo`), else `%ComSpec%`. The environment is the app's plus `TERM=xterm-256color` and `COLORTERM=truecolor`; `WEBKIT_DISABLE_DMABUF_RENDERER` is removed only when Rowly set it. Inside an AppImage, AppRun points `PYTHONHOME`, `LD_LIBRARY_PATH`, `GTK_PATH`, `PATH`… at the app's mounted folder (`python3` would not start): those entries are dropped from each variable, and the variable itself when nothing is left. It starts in the profile's SQL folder, or `HOME`.
- **One row with the results.** The terminal belongs to the window, not to a console, and shares the bottom row with the data: Output, the results, the open terminals and a `+` that opens the engine's client or one of the installed shells (`terminal_shells`: bash, zsh, fish and nu, or pwsh, powershell and cmd on Windows; the user's first). The interface sends only the name, and the backend accepts only one from that list. Choosing a terminal covers the bottom panel; the data stays mounted underneath and comes back exactly as it was left (groups, selected tab, scroll). While a terminal is in view its row shows the result tabs first (`StripTab.svelte`), and `Alt+F12` toggles between both. It stays in view when switching consoles and works with none open; running from the editor goes back to the data. Sessions are renamed with a double click, `F2` or `Ctrl+Shift+R` and `×` closes just that one; closing the last one goes back to the data. A database client that fails to connect keeps its tab, so the reason can be read. With focus inside, `TERMINAL_COMMANDS` limits what Rowly receives. `Ctrl+Shift+J` returns focus to the editor and `Alt+F12` hides the terminal. The [shortcut map](specs/atajos-de-teclado.md) lists session keys and the combinations reserved for the shell. They are stacked in the same place and only which one shows changes (`visibility`), so switching sessions neither re-measures nor repaints xterm. `Terminal.svelte` (and xterm with it) loads the first time it is opened, so startup does not carry it and no shell is created. Each session (`TerminalSession.svelte`) is a shell with its xterm; hidden ones stay alive, with no timers. No store keeps the output: the buffer is xterm's, with 5000 lines of scrollback (about 7 MB when full at 120 columns); colors come from `editorPalette`, the cursor does not blink and resizes reach the backend only when columns or rows change.

Terminal sessions use the same `TabGroups` and `MosaicArea` as consoles: each group keeps its selection, and only the focused group receives keyboard input. `Terminal.svelte` owns a stable list of sessions, ordered by their immutable IDs; `sessionMount.ts` moves their DOM into the group body without remounting xterm or restarting the PTY. Closing a tab shrinks its space before the session is disposed. Ctrl+Shift+M splits, Ctrl+Shift+F10 merges, and Ctrl+Tab cycles within the focused group.

### The AI agent

The agent is the official CLI (Claude Code or Codex) in a terminal session. Rowly has no chat, model or provider of its own: it is the MCP server the CLI talks to, and the work shows up in Rowly's tabs.

- **Session.** `services/agent_bridge.rs` owns each session: an MCP server (streamable HTTP, `rmcp`) on `127.0.0.1` with a port chosen by the system, and a random 256-bit capability. The CLI gets the capability in `ROWLY_AGENT_TOKEN`; the arguments only name the variable, and Rowly keeps its hash. Requests with an `Origin`, a foreign `Host` or another capability are refused. With no session there is no listener, task or channel. The session ends with its terminal (the CLI exits, the tab or the window closes, the app quits): the capability stops working and pending actions are resolved.
- **Window and connection.** Rust ties the session to the window that opened it, and each action to the connections open in it at that moment. In a space with several connections each call names its own with `connection` (`state::WindowConnections::target`): without it the answer is `which_connection`, and the console in focus never decides. A tab or a report keeps the connection it works on (`lib/agent/target.ts`), and the agent does not open one that is not connected. An action goes to that window over a `Channel` and waits for one answer (`complete_agent_request`); a late, repeated or foreign one, or one whose connection closed or changed, is dropped. Confirmations show the connection they act on.
- **What the CLI can do.** `services/agent_launch.rs` starts it in an empty folder of the app, without its own shell, files or network: Claude Code with `--tools ""` and `--strict-mcp-config`; Codex with those features disabled, a read-only sandbox and the user's other MCP servers off. Permissions are Rowly's, not the CLI's. The program is found with the PATH of the user's login shell, because an app opened from the desktop does not inherit it. Its state is what its own status command says (`claude auth status`, `codex login status`): Rowly never reads its credentials.
- **Workspace files.** `list_files`, `read_file` and `propose_file` (`services/agent_files.rs`) reach only the `.sql` files inside the folder open in the space, which the window tells Rust (`set_window_folder`). Paths are relative and checked on disk: nothing that goes up, is absolute or hidden, or follows a link out. It needs the permission to share information. A proposal opens in a tab, unsaved: nothing is written until the user saves, and a tab with unsaved changes is not overwritten. Files over 256 KB are refused; `idw/audit.jsonl` keeps sizes, never paths or contents.
- **Tools.** `services/agent_tools.rs` lists them: name, schema and strict validation. The ones that touch the interface are actions in `app/src/lib/agent/actions.ts`, checked again against the state of the window, and they call the use case that already owns the operation. Errors carry a stable code and whether it is worth retrying. An action never takes the focus from the terminal, and the SQL an agent writes in a console is an edit the user can undo.
- **Its panel.** `AgentPanel.svelte` is a card of the work area, on the right, below or on the left; the side and size persist (`stores/agentPanel.ts`), and until the user chooses, a narrow window puts it below. The title bar button or `Ctrl+Shift+A` shows it, and hiding it does not stop the agent. `AgentChooser.svelte` shows the real state of each CLI, and picking one does what is missing (`lib/agent/tasks.ts`): open it, sign in with its own command, or leave the official installer or `doctor` typed in a terminal. Rowly never presses Enter on those.
- **Running SQL.** `run_query` (`services/agent_query.rs`) goes through the same service as the editor, `services/query_execution.rs`; the origin changes the policy, not the path. The engine decides (`proposed_sql.rs`): one statement, its `:name` values written as typed literals, and either a read or a change. It runs on a connection of its own, closed when it ends, so it neither sees nor touches the console session. A read runs in a read-only transaction that is always rolled back, so a function that writes fails and is asked for as a change. Limits are in one place (`AGENT_LIMITS`): 30 seconds, 500 rows, 4 MB. A read opens nothing in the window: it is for the agent, and what the user must see arrives through `show_data` or a report. An approved change shows its result in a console; paging, sorting, counting or exporting it later runs the same way (`isolated`), never in the console session.
- **Changing data.** Two permissions, asked once, cover every agent and are changed in Settings: sharing information and changing data. The second covers ordinary changes (`ordinary_change`); what drops or empties something, and every change in production, is always asked. That approval is a ticket Rust creates and keeps: it holds the hash of the exact SQL, the window, the connection generation and the limits, lasts two minutes and is spent when used. Neither the agent nor the window sees it. The dialog says how many rows it reaches, when that can be counted. The outcome always reaches the Output tab, even if the session is closed; if the connection breaks after sending it, the outcome is reported as unknown.
- **Sending rows.** The agent gets columns, types and counts. Rows leave only with the permission to share information (`services/agent_privacy.rs`). At most 100 rows and 64 KB a time. A database error reaches the agent as its code, an explanation of Rowly's own and the names the agent had written: the server's text can quote row values. `idw/audit.jsonl`, in the app data folder, records what was asked and decided, without SQL or values.
- **Reports and explanations.** `create_report` and `create_explanation` send a definition, never code: `services/report_schema.json` is both the tool's schema and what `validate.ts` checks, all of it before anything changes on screen. `lib/report/surfaces.ts` owns the open ones: definition, revision, parameter values, data and history. Each dataset is one `SELECT` that Rowly runs through the same service, always as an isolated read (`services/report_query.rs`), so changing the month or the city does not call the agent. What is on screen changes only when the whole load ends; if it fails or is stopped, the previous data stays with a notice. `update_report` starts from a revision and applies all its operations or none; undo goes back with the data already read. The agent gets counts, never rows, nor a value the user picked from the database. The agent's conclusion (`finding`) and the notes of its criteria go under the title and into the export; the conclusion is tied to the filter values it was written for, so it hides with any others and disappears when a dataset changes. A name keeps its color in every chart (`tones.ts`). Clicking a value applies the filter that offers it or, if none does, writes a reference in the agent's terminal. An open report lives as long as its tab; what lasts is what the user saves.
- **Saved reports.** `services/artifacts.rs` owns `idw/reports`: one folder per report, one file per version that is never rewritten, and a manifest that can be rebuilt from them. A version keeps the definition and what was chosen, never rows: opening it reads the database again. Saving states the version it starts from, so two windows cannot overwrite each other. Each run and export is noted next to it with counts only.
- **Export.** `lib/report/export.ts` turns what is on screen into one static page: every text escaped, every drawing as an image, no scripts and a CSP that blocks the network. The HTML file and the system print dialog (which also saves PDF) use that same page.
- **Drawings.** The model never writes scripts, and markup only in a `drawing`: SVG rebuilt from an allow list (`lib/report/drawing.ts`), with the theme's colors, inside an `iframe` with an empty `sandbox` and its own CSP. Charts go through one adapter to Apache ECharts (`lib/report/chart.ts`), loaded with the first chart.
- **Texts of a report.** They present and do not explain: title and `subtitle`, a title per section with an optional `caption`, and `notes` at the foot. `finding` is only for a judgement the user asked for. The limits for the agent (`assertTexts` in `validate.ts`) are shorter than the schema's, which also reads reports saved before.
- **Acting on a section.** Each piece has a button to ask the agent about it and another to redraw it as another chart. `lib/report/swap.ts` offers only what its data allows; the change reads nothing, does not call the agent and can be undone.
- **Choosing charts.** The agent names one of 46 kinds and which column plays each role, never ECharts options. `lib/report/charts/catalog.ts` holds what each kind answers, needs and limits; `guide.ts` matches a subject (sales, attendance, stock...) with its usual questions and the charts that answer them. `get_chart_catalog` serves both, and the validator reads the same catalogue. `lib/report/layout.ts` places the pieces in 12 columns, in the agent's order; the agent may ask for a width, never a position.
- **Changes in sight.** `begin_update` says which pieces are about to change, before the agent works on them: the loader covers those pieces, holds the place of a new one, or covers the page when no piece is named. It changes nothing, clears itself if the agent stops, and Escape cancels it.
- **Driving the app.** `lib/agent/appActions.ts` gives the agent the commands of the keyboard registry and the settings, through `list_app_actions`, `run_app_action`, `open_settings` and `change_setting`. It keeps no state: each thing is read and changed in its owner. What needs a decision opens its dialog and waits for the user; what sends changes to the database stays with the user (`user_only`).
- **Working with rows.** `show_data` runs one read in Rust and transforms the grid in sight: a table tab becomes a data tab without changing place (`turnIntoData`; it is a table again when the app reopens), and only `newTab` opens another. Each call is a step of `lib/data/liveData.ts` that the user can go back to. While the read runs, the grid dims under a loader and the step is already named in the trail (`AgentEvent::Reading`). Then `lib/data/transition.ts` compares the two results and `lib/data/motion.ts` decides how to show it from what changed, never from what the agent says: if at least half of the rows in view were already there, the ones that leave fade and the rest travel to their place; a column that moves, enters or leaves makes the others give way; rows and columns that change together move one after the other; a new order whose rows were mostly out of sight is not followed; and if almost everything is different, the new rows just replace the loader. Sorting, filtering and reloading by hand use the same path. `lib/results/gridStage.ts` moves strips copied from what is in view over a body that has already changed, so any key or click ends it, and nothing moves under reduced motion. New columns stay marked until the next step. `mark_rows` highlights the rows that meet a condition: the database evaluates it over the query of the grid, and `lib/data/liveSql.ts` finds those rows by key. The agent gets counts, never rows. There is no mode to switch: the instructions of the server tell the agent to choose between a report and the rows, and to ask when the request is ambiguous, with the question tool of its CLI (the only built-in tool it keeps).
- **Changing rows.** `propose_changes` adds, edits or deletes rows in a draft kept in the same store as the user's edits, so undo and validation are the same; calls add up. New values of saved rows are computed with a `SELECT`. It writes nothing. A draft of the agent always goes through a confirmation, with its connection, environment and SQL one click away, before it is applied, in production or not, and only the user applies it. The call waits for that decision and tells the agent, but ends as soon as the user types in the agent's terminal, so the conversation is never held. Parts of one request go with `more`, so the user decides once. If the database rejects the draft, the call answers with that error and the draft stays. The agent can drop only what it put in the draft: what the user added or corrected stays. `focus` names the column the step is about, and the grid brings it into sight. Undoing and redoing a draft keeps its author, so it is reviewed all the same, and the answer after saving says how many rows the user had changed. If the user went back to another step, the next `show_data` answers `grid_moved` instead of building on rows they no longer see. `run_query` answers `preview_first` to an `UPDATE` or `DELETE` that could be shown this way.
- **Teaching.** `get_app_guide` (`lib/agent/guide.ts`) says how each thing is done by hand, with the button names and shortcuts of that window. The instructions tell the agent to use it with whoever is lost, or asks for something impossible or unwise.
- **What it sees.** `lib/agent/context.ts`: the connection's name, environment, engine and database, the visible tables, the open tabs and the SQL of the active console. Never rows, comments, host, user, file paths, filters, history or the SQL of other consoles.

The app has a strict CSP (`tauri.conf.json`): only its own scripts, no remote origin. Styles allow inline ones, which Svelte, CodeMirror and xterm need. `tauri dev` loads the page from Vite, without it.

Checked with Claude Code 2.1.357 and Codex 0.180.0.

## `khipu-lsp`

`crates/engine-lsp` is a **stub**: it answers `initialize` and `shutdown`, announces no capabilities and returns an empty completion list. It does not call the engine yet (it only depends on the crate). The engine is built to run outside the app, but there is no working language server today.

## The graphs in this repository

- **The architecture graph above** is the canonical one: generated from the code, checked in CI, with the semantic part (domains, allowed arrows, SQL flow anchors) in `tools/architecture/model.json`. Change the model when the design changes; never edit the generated blocks.
- **`graphify-out/`** is a fine-grained symbol graph (thousands of nodes) for exploring the code: `graphify query "<question>"`, `graphify path "A" "B"`. It is not versioned: build it with `graphify update .` (AST, no LLM for code) or take the artifact of the `Graph` workflow. It is not CI evidence: the tool is not part of the build, its call edges are resolved by name, so they point you to code but do not prove a dependency (a graph built before this refactor showed `driver-postgres → driver-mysql`, which no code does), it does not see data files or runtime flow, and its freshness is the commit it records (`built_at_commit`). Use it to find code; use this document and its generated graph to know the rules.
- **`docs/map/FEATURES.md` and `tools/orient/`** answer what a task asks: where does this live and what protects it. The catalogue is the `features` key of `model.json`, FEATURES.md is generated from it, and `node tools/orient/orient.mjs "<task>"` turns a task description into a small card ([tools/orient/README.md](../tools/orient/README.md)). Graphify is an optional extra to it, not its source.

## Known limits

What the architecture does not decide yet. Each is a deliberate gap, not an invitation to work around it:

- **Embedded engines.** `ConnectionConfig` (`crates/driver-core`) assumes a network server: host, port, user, password and TLS. So do the connection form, saved profiles and `TlsStatus`. An engine without a server process (SQLite) needs an architectural decision before its driver; see [ENGINE_GUIDE.md](../ENGINE_GUIDE.md#embedded-engines).
- **`Capability` is a closed enum** (`crates/engine/src/lines.rs`): a new catalog capability is a core change.
- **Mechanism code named after an engine.** Some shared functions in `diagnostics.rs` and `execution_guard.rs` are named `mysql_*` / `postgres_*`; they run by mechanism (`RoutineBodies::Block`, `Quoted`, `select_into_variable_lists`), not by engine. A third engine with a different mechanism adds a variant, not a branch.
- **Base reserved words** live in a shared list in `crates/engine/src/editing.rs` and in each TypeScript profile; only the line data is shared between them.
