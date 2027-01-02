<script lang="ts">
  import { fileSettled, overwritePrompt, refreshCleanFiles, reloadedFile } from "$lib/sqlFiles";
  import { pointerDrag } from "$lib/pointerDrag";
  import { onePerFrame } from "$lib/onePerFrame";
  import { get } from "svelte/store";
  import { focusZone, focusZoneAction, recoverFocus } from "$lib/focusZones";
  import { registerCommand, registerCommands, registerToggle } from "$lib/workspace/commands";
  import { registerTabCommands, stepTab } from "$lib/workspace/tabCommands";
  import { tooltip } from "$lib/tooltip";
  import { tabScroll } from "$lib/tabScroll";
  import WorkIcon from "$lib/components/icons/WorkIcon.svelte";
  import { glide, MOVE_MS, prefersReducedMotion, tabEnter, tabExit } from "$lib/motion";
  import { editorPalette } from "$lib/theming/theme";
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { fade, fly } from "svelte/transition";
  import { ArrowUpFromLine, CircleCheck, FileCode, FileWarning, Pencil, Plus, Save, SaveAll, TriangleAlert, Undo2, X } from "@lucide/svelte";
  import SqlEditor from "$lib/SqlEditor.svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import TilePicker from "$lib/components/TilePicker.svelte";
  import MosaicArea from "$lib/components/MosaicArea.svelte";
  import ExecutionGuard from "$lib/components/ExecutionGuard.svelte";
  import ResultPane from "$lib/components/results/ResultPane.svelte";
  import TableDefinitionModal from "$lib/components/TableDefinitionModal.svelte";
  import type { CatalogTableRef } from "$lib/sqlDefinitionLink";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import {
    profileDatabase,
    addConnection,
    connectToProfile,
    connection,
    connectionIdOf,
    openConnection,
    databaseExplorer,
    engineOf,
    explorerFor,
    homeConnectionId,
    homeEngine,
    homeExplorer,
    homeProfile,
    profileOfConnection,
    sessionFor,
    refreshCatalog,
    spaceConnections,
    targetProfileId,
  } from "$lib/stores/connection";
  import { releaseSession } from "$lib/workspace/consoleTarget";
  import { consoleInTransaction } from "$lib/queryExecution";
  import TargetSelect from "$lib/components/TargetSelect.svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import { clampEditorFraction, editorFraction } from "$lib/stores/editorSplit";
  import { connectionProfiles } from "$lib/stores/connectionProfiles";
  import { shortcuts } from "$lib/stores/shortcuts";
  import { readsAny, writtenTables } from "$lib/workspace/staleResults";
  import { createAgentActions } from "$lib/agent/actions";
  import type { AgentConnection, AgentKind, AgentState } from "$lib/agent/bridge";
  import { createAgentPrompts } from "$lib/agent/prompts";
  import { taskFor, type SessionTask } from "$lib/agent/tasks";
  import { connectionFor } from "$lib/agent/target";
  import { createAgentWorkspace } from "$lib/agent/workspace";
  import Loader from "$lib/components/Loader.svelte";
  import NewTerminalButton from "$lib/components/NewTerminalButton.svelte";
  import AllTabsButton from "$lib/components/AllTabsButton.svelte";
  import StripTab from "$lib/components/StripTab.svelte";
  import { TERMINAL_KEY, type TerminalTab } from "$lib/terminal";
  import { agentActivity, AGENT_HEIGHT, AGENT_WIDTH, agentPanelOpen, agentPlacement, agentQuestion, sideFor } from "$lib/stores/agentPanel";
  import ReportSurface from "$lib/components/report/ReportSurface.svelte";
  import { sources } from "$lib/objectSource/sources";
  import ObjectSourceTab from "$lib/components/objectSource/ObjectSourceTab.svelte";
  import ObjectIcon from "$lib/components/icons/ObjectIcon.svelte";
  import { readFrom, surfaces, typing } from "$lib/report/reports";
  import { saveSurface } from "$lib/report/saved";
  import AgentPermissionDialog from "$lib/components/AgentPermissionDialog.svelte";
  import AgentWriteDialog from "$lib/components/AgentWriteDialog.svelte";

  import { extractFromContext } from "$lib/editor/completionSource";
  import { queryHistory } from "$lib/stores/queryHistory";
  import { windowSpace } from "$lib/stores/spaces";
  import { STANDARD_LEXICAL, type SqlLexical } from "$lib/sqlStatements";
  import { findParameters, parameterNames, substituteParameters } from "$lib/workspace/parameters";
  import { parameterColumns, type ParameterColumn } from "$lib/editor/parameterTypes";
  import QueryHistory from "$lib/components/QueryHistory.svelte";
  import { defaultPageSize } from "$lib/stores/resultPaging";
  import { appendLog, executionLog } from "$lib/stores/executionLog";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import ParametersDialog from "$lib/components/ParametersDialog.svelte";
  import ChangesPreview from "$lib/components/results/ChangesPreview.svelte";
  import DataTrail from "$lib/components/results/DataTrail.svelte";
  import { AGENT_NAMES } from "$lib/agent/bridge";
  import { createLiveData, missingIn } from "$lib/data/liveData";
  import { transition } from "$lib/data/transition";
  import { PRODUCTION_MIN_SECONDS, createResultWatch } from "$lib/results/resultWatch";
  import ExportDialog, { type ExportSummary } from "$lib/components/results/ExportDialog.svelte";
  import TableFilters from "$lib/components/results/TableFilters.svelte";
  import { copySettings } from "$lib/stores/copyFormat";
  import { numberFormat, t, type MessageKey } from "$lib/i18n";
  import {
    addResultTab,
    consoleOfKey,
    pinnedResults,
    resultKey,
    setResultPinned,
  } from "$lib/stores/pinnedResults";
  import { bareStatement } from "$lib/editor/statementRewrite";
  import { rewriteSelect } from "$lib/queryExecution";
  import { filterRequests } from "$lib/results/columnFilters";
  import {
    EMPTY_EDITS,
    pendingCount,
  } from "$lib/results/resultEditing";
  import {
    editStateFor,
    resultEdits,
    commitResultEdits,
    undoResultEdit,
    redoResultEdit,
    clearResultPendingEdits,
  } from "$lib/stores/resultEdits";
  import type {
    CatalogColumn,
    CatalogTable,
    ColumnCatalogInfo,
    QueryExecutionResult,
  } from "$lib/types";
  import {
    consoleDisplayTitle,
    activateQueryConsole,
    createQueryConsole,
    ensureQueryConsole,
    executionForConsole,
    isQueryConsoleDirty,
    hasOwnGrid,
    isSqlConsole,
    openSourceConsole,
    openTableConsole,
    openSurfaceConsole,
    queryConsoles,
    targetOf,
    flushConsoleTexts,
    reorderQueryConsoles,
    setTableFilters,
    tableOpened,
    focusWanted,
    tablesChanged,
    type QueryConsole,
    type TableTab,
    updateQueryConsoleSql,
    fileEncoding,
    setQueryConsoleEncoding,
  } from "$lib/stores/queryConsoles";
  import { moveItem, reorderable } from "$lib/reorder";
  import { editorGroups, setEditorGroups } from "$lib/stores/consoleMosaic";
  import { leaves, neighbor, place, WHOLE, type Mosaic, type Side } from "$lib/workspace/mosaic";
  import {
    choose,
    cornerGroup,
    emptyGroups,
    groupTabs,
    mergeGroup,
    moveTab, shiftTab,
    normalizeGroups,
    renameTab,
    type TabGroups,
  } from "$lib/workspace/tabGroups";
  import { dismissNotice, notice, notifyError, notifySuccess } from "$lib/stores/notifications";
  import {
    OUTPUT_TAB,
    createResultTabActions,
    firstFromTable,
    orderTabs,
    pinnedIdOf,
    replaceTabKey,
    visibleTab,
    type ResultTab,
    distinctLabels,
  } from "$lib/workspace/resultTabs";
  import { filterColumns, oneQueryAtATime, tableSql } from "$lib/workspace/tableQueries";
  import { createExecutionFlow, formatMs as formatDuration } from "$lib/workspace/executionSession";
  import { createResultChanges } from "$lib/workspace/resultChanges";
  import { tableInSight } from "$lib/stores/pinnedTables";
  import { createConsoleFiles } from "$lib/workspace/consoleFiles";

  // Consolas, mosaico y carpeta son del espacio; la conexion principal es la
  // que la ventana abrio (la de un espacio propio tiene su mismo id).
  const spaceId = $derived($windowSpace ?? "default");
  const homeId = $derived($connection.profileId ?? "default");
  const consoles = $derived($queryConsoles.consoles.filter((item) => item.profileId === spaceId));
  const activeId = $derived($queryConsoles.activeByProfile[spaceId]);
  // La pestaña que recibe el teclado: una del editor o, abajo, una tabla.
  const activeConsole = $derived(consoles.find((item) => item.id === activeId));
  // Arriba, lo que se escribe o se lee (consolas, archivos y reportes); abajo,
  // las filas: las tablas y las de datos son pestañas junto a los resultados.
  const editorConsoles = $derived(consoles.filter((item) => !hasOwnGrid(item)));
  const gridConsoles = $derived(consoles.filter(hasOwnGrid));
  const activeGrid = $derived(activeConsole && hasOwnGrid(activeConsole) ? activeConsole.id : null);
  // La consola SQL cuyo resultado se ve abajo: la activa si es SQL; si no, la
  // ultima SQL que tuvo el foco.
  // Solo las de la conexion actual cuentan (consoles ya esta filtrada).
  let lastSqlConsole = $state<string | null>(null);
  $effect(() => {
    const item = activeConsole;
    if (item && isSqlConsole(item)) lastSqlConsole = item.id;
  });
  const resultConsole = $derived(
    activeConsole && isSqlConsole(activeConsole)
      ? activeConsole
      : ([lastSqlConsole, $editorGroups[spaceId]?.selected[$editorGroups[spaceId]?.focus]]
          .map((id) => consoles.find((item) => item.id === id && isSqlConsole(item)))
          .find((item) => item) ?? consoles.find(isSqlConsole)),
  );
  // --- Conexiones -----------------------------------------------------------
  // Cada consola tiene su destino, y
  // cada operacion toma el motor, el catalogo y el entorno de SU conexion.
  const profileFor = (id: string | null) => (id === null ? undefined : $connectionProfiles.find((item) => item.id === id));
  const openFor = (id: string | null) => $spaceConnections.find((item) => item.profileId === id);
  const catalogStateOf = (item: ReturnType<typeof openFor>) =>
    !item || item.explorer ? "ready" : item.connecting ? "loading" : item.error ? "failed" : "ready";
  function targetOfKey(key: string): string {
    const item = consoles.find((candidate) => candidate.id === consoleOfKey(key));
    return item ? targetOf(item) : homeId;
  }
  const explorerOfKey = (key: string) => explorerFor(openFor(targetOfKey(key)), consoleOfKey(key));
  // La conexion que dio un resultado, aunque su consola ya apunte a otra.
  const profileOfResult = (from: number | null) => profileOfConnection($spaceConnections, sessionFor(from)) ?? null;
  const resultOrigin = (key: string) => executionForConsole($queryConsoles, key).connection;
  function engineOfResult(key: string) {
    const from = profileOfResult(resultOrigin(key));
    return engineOf(from ? explorerFor(openFor(from), consoleOfKey(key)) : explorerOfKey(key));
  }
  const tablesOfResult = (key: string) => openFor(profileOfResult(resultOrigin(key)) ?? targetOfKey(key))?.tables ?? [];
  const isProductionProfile = (id: string | null) => profileFor(id)?.environment === "production";
  // Menus, editor y explorador hablan de la conexion de la consola activa.
  $effect(() => {
    const item = activeConsole && isSqlConsole(activeConsole) ? activeConsole : activeConsole?.table ? activeConsole : resultConsole;
    targetProfileId.set(item ? targetOf(item) : null);
  });
  onDestroy(() => targetProfileId.set(null));
  // Lo que se tomo del disco, tambien en su editor.
  // Recien conectado, a escribir.
  onMount(() => void tick().then(() => requestAnimationFrame(recoverFocus)));
  onMount(() => reloadedFile.subscribe((file) => file && editors[file.id]?.replaceText(file.contents)));
  // Las conexiones que sus consolas recuerdan salen en el explorador, sin
  // conectar hasta que se use alguna.
  onMount(() => {
    for (const item of get(queryConsoles).consoles) {
      if (item.profileId === spaceId && profileFor(targetOf(item))) addConnection(targetOf(item));
    }
  });
  // Con varias, cada pestaña dice de cual es. Cuentan las del espacio y las
  // que alguna consola o tabla aun usa, aunque se haya quitado.
  const many = $derived(
    new Set([
      ...$spaceConnections.map((item) => item.profileId),
      ...$queryConsoles.consoles.filter((item) => item.profileId === spaceId).map(targetOf),
    ]).size > 1,
  );

  // De quien son las pestañas de abajo. Sin consola SQL, las tablas tienen
  // las suyas.
  const panelId = $derived(resultConsole?.id ?? (gridConsoles.length > 0 ? `tables:$profileId={spaceId}` : null));

  // --- Pestañas de resultado ------------------------------------------
  // Cada pestaña tiene su propio estado (resultado, pagina, total, cambios,
  // historial) guardado bajo su clave: la consola para la pestaña normal,
  // "<consola>#pin<n>" para cada fijada. `liveExecution` es la normal (la
  // que usa el editor); `execution` es la de la pestaña que se esta viendo.
  const pinnedTabs = $derived(resultConsole ? ($pinnedResults[resultConsole.id] ?? []) : []);
  const liveExecution = $derived(
    resultConsole ? executionForConsole($queryConsoles, resultConsole.id) : executionForConsole($queryConsoles, ""),
  );
  // "output" o la clave de la pestaña elegida, por consola.
  let selectedTabByConsole = $state<Record<string, string>>({});

  function tabExists(consoleId: string, tab: string): boolean {
    if (tab === OUTPUT_TAB) return true;
    if (gridConsoles.some((item) => item.id === tab)) return true;
    if (tab === consoleId) return executionForConsole($queryConsoles, consoleId).result?.type === "resultSet";
    return ($pinnedResults[consoleId] ?? []).some((item) => resultKey(consoleId, item.id) === tab);
  }

  function shownTab(consoleId: string): string {
    return visibleTab(
      consoleId,
      selectedTabByConsole[consoleId],
      (tab) => tabExists(consoleId, tab),
      executionForConsole($queryConsoles, consoleId).result?.type === "resultSet",
    );
  }
  const selectedTab = $derived(panelId ? shownTab(panelId) : OUTPUT_TAB);

  function selectTab(consoleId: string, tab: string) {
    selectedTabByConsole = { ...selectedTabByConsole, [consoleId]: tab };
  }

  // Abierta al buscarla: el teclado va a sus filas o a su codigo.
  $effect(() => {
    const wanted = $focusWanted;
    if (!wanted) return;
    if (consoles.some((item) => item.id === wanted.id && item.object)) {
      if (!$sources[wanted.id]?.server) return;
      focusWanted.set(null);
      return void tick().then(() => focusTab(wanted.id));
    }
    const { result, isExecuting } = executionForConsole($queryConsoles, wanted.id);
    if (!result || isExecuting) return;
    focusWanted.set(null);
    if (result.type !== "resultSet" || result.rows.length === 0) return;
    const column = result.columns.findIndex(({ name }) => name === wanted.column);
    void tick().then(() => paneOf(wanted.id)?.goToCell(0, Math.max(0, column)));
  });

  // Con otro schema a la vista, sus tablas ya se pueden editar.
  const shownSchemas = $derived(JSON.stringify($spaceConnections.map(({ explorer }) => explorer?.schemas.map(({ schema }) => schema))));
  $effect(() => {
    void shownSchemas;
    untrack(() => resultChanges.recheck());
  });

  // Elegir una pestaña de abajo: una tabla pasa a ser la activa y, al dejarla,
  // vuelve a serlo su consola.
  function choosePanelTab(tab: string) {
    if (!panelId) return;
    selectTab(panelId, tab);
    if (gridConsoles.some((item) => item.id === tab)) activateQueryConsole(spaceId, tab);
    else if (activeGrid && resultConsole) activateQueryConsole(spaceId, resultConsole.id);
  }

  // Una tabla recien abierta, o activada desde otra parte, se pone delante.
  $effect(() => {
    $tableOpened;
    const id = activeGrid;
    if (!id || !panelId) return;
    untrack(() => {
      selectTab(panelId, id);
      if (!typing()) terminalActive = false;
    });
  });

  // Clave cuyo estado se muestra (con la Salida elegida, la normal).
  const viewKey = $derived(selectedTab === OUTPUT_TAB ? (panelId ?? "") : selectedTab);
  const resultProfile = (key: string) => profileFor(profileOfResult(resultOrigin(key)) ?? targetOfKey(key));
  // Con varias conexiones, dos pestañas pueden llamarse igual: el globo dice
  // de cual es cada una (el pie de la grilla tambien lo dice).
  const tabHint = (key: string, label: string, table?: string) => {
    const note = many ? resultProfile(key)?.name : undefined;
    return table || note ? { label: table ?? label, note, heading: true } : undefined;
  };
  // Tabla principal (primer FROM) de la consulta que produjo el resultado
  // vigente — no la del texto actual del editor, que puede haber cambiado
  // desde la ejecucion. Solo resuelve el caso simple (sin JOIN); con varias
  // tablas se toma la primera, igual que el resto de heuristicas de
  // editor/completionSource.ts.
  // firstFromTable complementa a extractFromContext, que es del
  // autocompletado y depende de la posicion del cursor: sobre el texto
  // entero a veces no resuelve una consulta simple.
  function resultTableOf(sql: string | null): string | undefined {
    if (!sql) return undefined;
    return extractFromContext(sql, sql.length)?.table ?? firstFromTable(sql)?.table;
  }
  // Rotula un resultado como DataGrip: "schema.tabla". La fuente mas
  // confiable es el analisis de edicion del backend (AST + catalogo); si la
  // consulta no es editable, la primera tabla del FROM; sin tabla ("SELECT
  // 1"), "Resultado".
  function labelForKey(key: string): string | null {
    const sql = executionForConsole($queryConsoles, key).resultSql;
    const profile = resultProfile(key);
    if (!sql || !profile) return null;
    const target = editStateFor($resultEdits, key).info?.target;
    if (target) return `${target.schema}.${target.table}`;
    const from = firstFromTable(sql);
    if (!from) return $t("workspace.result");
    return `${from.schema ?? (profile.database || profile.name)}.${from.table}`;
  }


  // Orden de las pestañas de resultado (arrastrables), por consola: claves
  // en el orden en que el usuario las dejo. Las nuevas se agregan al final
  // y la normal conserva su lugar entre ejecuciones (su clave es la misma).
  let resultTabOrder = $state<Record<string, string[]>>({});

  // Fijadas primero (en el orden en que se fijaron) y la normal al final,
  // salvo que el usuario las haya reordenado.
  const openResultTabs = $derived.by(() => {
    if (!panelId) return [];
    const consoleId = panelId;
    const tabs: ResultTab[] = pinnedTabs.map((item) => {
      const key = resultKey(consoleId, item.id);
      const label = labelForKey(key) ?? $t("workspace.result");
      return { key, label, pinned: item.pinned, hint: tabHint(key, label) };
    });
    if (liveExecution.result?.type === "resultSet") {
      const label = labelForKey(consoleId) ?? $t("workspace.result");
      tabs.push({ key: consoleId, label, pinned: false, hint: tabHint(consoleId, label) });
    }
    for (const item of gridConsoles) {
      const label = consoleDisplayTitle(item.title, $t);
      tabs.push({
        key: item.id,
        label,
        hint: tabHint(item.id, label, item.table ? `${item.table.schema}.${item.table.name}` : undefined),
        pinned: false,
        busy: ($liveTabs[item.id]?.loading ?? false) || !!$surfaces[item.id]?.busy || !!$surfaces[item.id]?.pending,
      });
    }
    return orderTabs(tabs, resultTabOrder[consoleId]);
  });
  const resultTabs = $derived(
    distinctLabels(openResultTabs, resultProfile, (environment) => $t(`connections.environment.${environment}` as MessageKey)).map((tab) => ({
      ...tab,
      dirty: pendingCount(editStateFor($resultEdits, tab.key).edits) > 0,
    })),
  );

  function keepTabPosition(consoleId: string, fromKey: string, toKey: string) {
    const current = resultTabs.map((tab) => tab.key);
    liveData.renamed(fromKey, toKey);
    executions.moveCount(fromKey, toKey);
    resultWatch.moved(fromKey, toKey);
    resultTabOrder = { ...resultTabOrder, [consoleId]: replaceTabKey(resultTabOrder[consoleId], current, fromKey, toKey) };
    // Y en los grupos del resultado, el mismo grupo.
    const layout = resultLayouts[consoleId];
    if (layout) resultLayouts = { ...resultLayouts, [consoleId]: renameTab(layout, fromKey, toKey) };
  }

  // Fijar, desfijar, cerrar y olvidar (workspace/resultTabs.ts).
  const tabActions = createResultTabActions({
    selectTab,
    keepPosition: keepTabPosition,
    confirmDiscard: (key) => confirmDiscardPending(key),
  });
  const pinCurrentResult = tabActions.pin;
  const unpinTab = tabActions.unpin;
  const replaceableKeys = tabActions.replaceableKeys;
  const dropUnpinnedResults = tabActions.dropUnpinned;
  const forgetConsoleResults = tabActions.forgetConsole;
  async function closeResultTab(key: string) {
    if (gridConsoles.some((item) => item.id === key)) requestClose(key);
    else await tabActions.close(key);
  }

  // Para cada columna del resultado que coincide (por nombre) con una
  // columna del catalogo ya cargado, expone si es PK/FK y su comentario —
  // sin pedirle nada nuevo al backend, reusando el catalogo que ya existe
  // para el arbol de tablas y el autocompletado.
  //
  // Busca en TODAS las tablas, no solo en la principal (resultTableOf): con
  // un JOIN (USING/ON), columnas como "clie_codi" vienen de la tabla unida,
  // no de la primera del FROM, y resultTableOf solo resuelve esa primera. Si
  // el mismo nombre de columna existe en mas de una tabla, gana la
  // principal cuando aplica (es la señal mas confiable de a que
  // tabla pertenece), y si no, la primera tabla del catalogo que la tenga.
  //
  // Por pestaña (cada mosaico del resultado tiene la suya): la base con
  // todas las tablas se arma una vez por catalogo, y la de cada tabla
  // principal se guarda, asi el grid recibe siempre el mismo Map.
  function toColumnInfo(column: CatalogColumn, table: CatalogTable): ColumnCatalogInfo {
    const fkColumns = new Set(table.foreignKeys.map((fk) => fk.column.toLowerCase()));
    return {
      isPrimaryKey: column.isPrimaryKey,
      isForeignKey: fkColumns.has(column.name.toLowerCase()),
      comment: column.comment ?? undefined,
    };
  }

  const columnCatalogs = new WeakMap<CatalogTable[], { tables: CatalogTable[]; base: Map<string, ColumnCatalogInfo>; byTable: Map<CatalogTable, Map<string, ColumnCatalogInfo>> }>();
  function columnCatalog(tables: CatalogTable[]) {
    if (tables.length === 0) return null;
    let catalog = columnCatalogs.get(tables);
    if (catalog) return catalog;
    const base = new Map<string, ColumnCatalogInfo>();
    for (const table of tables) {
      for (const column of table.columns) {
        const key = column.name.toLowerCase();
        if (!base.has(key)) base.set(key, toColumnInfo(column, table));
      }
    }
    catalog = { tables, base, byTable: new Map() };
    columnCatalogs.set(tables, catalog);
    return catalog;
  }

  function columnInfoFor(key: string): Map<string, ColumnCatalogInfo> | null {
    const catalog = columnCatalog(tablesOfResult(key));
    if (!catalog) return null;
    const name = resultTableOf(executionForConsole($queryConsoles, key).resultSql)?.toLowerCase();
    const mainTable = name ? catalog.tables.find((table) => table.name.toLowerCase() === name) : undefined;
    if (!mainTable) return catalog.base;
    let map = catalog.byTable.get(mainTable);
    if (!map) {
      map = new Map(catalog.base);
      for (const column of mainTable.columns) map.set(column.name.toLowerCase(), toColumnInfo(column, mainTable));
      catalog.byTable.set(mainTable, map);
    }
    return map;
  }

  // Una vista se abre en su pestaña; una tabla, en la ventana de su definicion.
  function openDefinition(ref: CatalogTableRef, target: string) {
    const schema = openFor(target)?.explorer?.schemas.find((item) => item.schema === ref.schema);
    const kind = schema?.tables.find((table) => table.name === ref.table)?.kind;
    if (kind === "view" || kind === "materializedView")
      openSourceConsole(spaceId, { kind, schema: ref.schema, name: ref.table, arguments: "", table: "" }, target);
    else tableDefinitionRequest = { ...ref, connection: connectionIdOf(target) };
  }

  let tableDefinitionRequest = $state<(CatalogTableRef & { connection: number | null }) | null>(null);
  // "schema@host", igual que labelForKey usa "database || name" como
  // nombre de schema (ver mas abajo) - la misma convencion para las dos
  // etiquetas de origen que puede ver el usuario.
  function dataSourceLabel(from: number | null): string {
    const profile = profileFor(profileOfResult(from));
    return profile ? `${profile.database || profile.name}@${profile.host}` : "";
  }
  let workspaceBody = $state<HTMLElement>();
  let tabMenu = $state<{ x: number; y: number; id: string } | null>(null);
  let renamingId = $state<string | null>(null);
  let renameValue = $state("");
  let renameInput = $state<HTMLInputElement>();

  function shortcutKeys(id: string): string {
    return $shortcuts.find((shortcut) => shortcut.id === id)?.keys ?? "";
  }

  const tabMenuItems = $derived.by((): ContextMenuItem[] => {
    const id = tabMenu?.id;
    if (!id) return [];
    const item = consoles.find((candidate) => candidate.id === id);
    if (!item) return [];
    const rename: ContextMenuItem[] = [
      {
        label: $t("workspace.rename"),
        icon: Pencil,
        shortcut: shortcutKeys("rename-query-console"),
        action: () => startRename(item.id, item.title),
      },
    ];
    return [
      // El codigo de un objeto lleva el nombre del objeto.
      ...(item.object
        ? [
            {
              label: $t("source.apply"),
              icon: ArrowUpFromLine,
              shortcut: shortcutKeys("save-query-console"),
              disabled: !isQueryConsoleDirty(item),
              action: () => applySource(item.id),
            },
          ]
        : rename),
      ...(item.object
        ? []
        : item.surface
        ? [
            {
              label: $t("common.save"),
              icon: Save,
              shortcut: shortcutKeys("save-query-console"),
              separatorBefore: true,
              action: () => saveReport(item.id),
            },
          ]
        : [
            {
              label: $t("common.save"),
              icon: Save,
              shortcut: shortcutKeys("save-query-console"),
              separatorBefore: true,
              action: () => void files.save(item),
            },
            {
              label: $t("workspace.saveAs"),
              icon: SaveAll,
              shortcut: shortcutKeys("save-query-console-as"),
              action: () => void files.saveAs(item),
            },
          ]),
      {
        label: $t(item.surface ? "workspace.menu.closeReport" : item.filePath ? "workspace.menu.closeFile" : "workspace.menu.closeConsole"),
        icon: X,
        shortcut: shortcutKeys("close-query-console"),
        separatorBefore: true,
        action: () => requestClose(item.id),
      },
      {
        label: $t("workspace.newConsole"),
        icon: Plus,
        shortcut: shortcutKeys("new-query-console"),
        separatorBefore: true,
        action: () => {
          createQueryConsole(spaceId);
        },
      },
      {
        label: $t("workspace.menu.openFile"),
        icon: FileCode,
        shortcut: shortcutKeys("open-sql-file"),
        action: () => void files.open(),
      },
    ];
  });

  // --- Archivos y cierre de consolas (workspace/consoleFiles.ts) ----------
  const files = createConsoleFiles({
    profileId: () => spaceId,
    displayTitle: (title) => consoleDisplayTitle(title, $t),
    fallbackTitle: () => $t("workspace.consoleFallback"),
    hasEdits: (key) => pendingCount(editStateFor($resultEdits, key).edits) > 0,
    forgetResults: forgetConsole,
    releaseSession: (id) => void releaseSession(id),
    inTransaction: consoleInTransaction,
    notifyError,
  });

  // Al cerrar una consola, tambien lo que esta vista guarda por su id. Un
  // $state indexado por id crea una fuente por cada clave que se lee, aunque
  // no exista, y la conserva mientras viva el objeto: reasignarlo sin la
  // clave suelta esas fuentes (#74).
  function forgetConsole(consoleId: string) {
    forgetConsoleResults(consoleId);
    selectedTabByConsole = withoutKey(selectedTabByConsole, consoleId);
    resultTabOrder = withoutKey(resultTabOrder, consoleId);
    tableFilterError = withoutKey(tableFilterError, consoleId);
    resultLayouts = withoutKey(resultLayouts, consoleId);
    if (lastSqlConsole === consoleId) lastSqlConsole = null;
    tableLoadAttempted.delete(consoleId);
  }

  function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
    const { [key]: _forgotten, ...rest } = record;
    return rest;
  }
  const pendingClose = files.pendingClose;

  $effect(() => {
    ensureQueryConsole(spaceId);
  });

  function closeConsole(event: Event, id: string) {
    event.stopPropagation();
    requestClose(id);
  }

  function openTabMenu(event: MouseEvent, id: string) {
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    activateQueryConsole(spaceId, id);
    tabMenu = { x: event.clientX, y: event.clientY, id };
  }

  async function startRename(id: string, title: string) {
    renamingId = id;
    renameValue = consoleDisplayTitle(title, $t);
    await tick();
    renameInput?.focus();
    renameInput?.select();
  }

  // Las pestañas de codigo a la vista.
  const sourceTabs: Record<string, ReturnType<typeof ObjectSourceTab> | undefined> = $state({});
  const applySource = (id: string) => sourceTabs[id]?.apply();

  function saveReport(id: string) {
    void saveSurface(id, agentTarget(id) ?? homeId).catch(notifyError);
  }

  function finishRename(save: boolean) {
    const id = renamingId;
    renamingId = null;
    if (!save || !id) return;
    // El nombre de un reporte es el suyo, no solo el de la pestaña.
    if ($surfaces[id]) surfaces.rename(id, renameValue);
    else files.rename(id, renameValue);
  }

  // Terminado con el teclado, se sigue en lo que muestra la pestaña.
  function endRename(save: boolean) {
    const id = renamingId;
    finishRename(save);
    if (id) void tick().then(() => focusTab(id));
  }

  function requestClose(id: string) {
    tabMenu = null;
    // Al cerrar una tabla se vuelve a lo que muestra el editor, no a la
    // pestaña vecina.
    const above = editorLayout?.selected[editorLayout.focus] ?? resultConsole?.id;
    if (id === activeGrid && above) activateQueryConsole(spaceId, above);
    const inResults = !!resultRegion?.contains(document.activeElement);
    void files.requestClose(id).then(async () => {
      await tick();
      // El foco seguia en lo que se cerro: queda en lo que lo reemplaza.
      if (!inResults) return recoverFocus();
      if (document.activeElement !== document.body || !resultRegion) return;
      if (!focusIn(resultRegion, '[role="grid"]')) focusSelf(resultRegion);
    });
  }

  // --- Terminal ------------------------------------------------------------
  // Una por ventana, en el mismo lugar que los datos y en su misma fila de
  // pestañas: elegir una terminal tapa los datos, que siguen debajo tal como
  // estaban. No es de ninguna consola: sigue a la vista al cambiar de consola
  // o sin ninguna abierta.
  let terminalActive = $state(false);
  // Terminal.svelte (y con el, xterm) se carga la primera vez que se abre:
  // quien no la usa no los descarga ni crea un shell.
  let TerminalDock = $state<typeof import("$lib/components/Terminal.svelte").default | null>(null);
  let terminalView = $state<ReturnType<typeof import("$lib/components/Terminal.svelte").default>>();
  // Donde estaba el foco al abrirla: ahi vuelve con el atajo (Alt+F12).
  let terminalReturnFocus: HTMLElement | null = null;

  // Alt+F12: abierta pero con el foco en otro lado, lleva a ella; con el foco
  // dentro, la oculta.
  function toggleTerminal() {
    if (terminalActive && !document.activeElement?.closest("[data-terminal]")) {
      terminalView?.focus();
      return;
    }
    if (terminalActive) closeTerminal();
    else openTerminal();
  }

  // La primera sesion que crea la terminal al abrirse.
  let terminalStart = $state<SessionTask>({ kind: "shell" });
  // Las abiertas, para la fila del resultado.
  let terminalTabs = $state<TerminalTab[]>([]);

  // Una terminal nueva: con la terminal ya cargada se agrega a
  // las suyas, a la vista o no; si no, es la primera al abrirse.
  function openSession(task: SessionTask) {
    if (terminalView) {
      terminalView.openSession(task);
      openTerminal();
      terminalView.focus();
    } else openTerminal(task);
  }

  // La primera vez se carga antes de abrir: el panel no sube vacio.
  function openTerminal(start: SessionTask = { kind: "shell" }) {
    if (terminalActive) return;
    terminalStart = start;
    terminalReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (TerminalDock) {
      terminalActive = true;
      return;
    }
    void import("$lib/components/Terminal.svelte").then((module) => {
      TerminalDock = module.default;
      terminalActive = true;
    });
  }

  const hasOutput = $derived(!!resultConsole && ($executionLog[resultConsole.id] ?? []).length > 0);

  function selectTerminal(key: string) {
    openTerminal();
    terminalView?.select(key.slice(TERMINAL_KEY.length));
  }

  // De una terminal a una pestaña del resultado, en la misma fila.
  function leaveTerminalTo(tab: string) {
    if (!panelId) return;
    terminalActive = false;
    choosePanelTab(tab);
    const group = resultLayout?.member[tab];
    if (group) focusGroup(group);
    void tick().then(() => resultRegion?.querySelector<HTMLElement>('.pane-view [role="tab"][aria-selected="true"]')?.focus({ preventScroll: true }));
  }

  // --- Agente ----------------------------------------------------------------
  // Tiene su panel (AgentPanel.svelte), al lado o debajo de lo demas. Lo que puede
  // hacer en esta ventana esta en lib/agent/actions.ts.
  // Se carga la primera vez que se abre, y oculto sigue trabajando.
  let AgentDock = $state<typeof import("$lib/components/AgentPanel.svelte").default | null>(null);
  let agentView = $state<ReturnType<typeof import("$lib/components/AgentPanel.svelte").default>>();
  let agentCard = $state<HTMLElement>();
  let agentReturnFocus: HTMLElement | null = null;
  let windowWidth = $state(typeof window === "undefined" ? 0 : window.innerWidth);
  const agentSide = $derived(sideFor($agentPlacement.side, windowWidth));
  // El tamaño mientras se arrastra; al soltar se guarda.
  let agentDrag = $state<number | null>(null);
  const agentSize = $derived(agentDrag ?? (agentSide === "bottom" ? $agentPlacement.height : $agentPlacement.width));

  $effect(() => {
    if ($agentPanelOpen && !AgentDock) void import("$lib/components/AgentPanel.svelte").then((module) => (AgentDock = module.default));
  });
  onDestroy(() => agentPanelOpen.set(false));

  async function showAgent() {
    if (!$agentPanelOpen) agentReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    agentPanelOpen.set(true);
    if (!AgentDock) AgentDock = (await import("$lib/components/AgentPanel.svelte")).default;
    await tick();
    agentView?.focus();
  }

  function hideAgent() {
    agentPanelOpen.set(false);
    if (agentReturnFocus?.isConnected) agentReturnFocus.focus({ preventScroll: true });
    void tick().then(recoverFocus);
  }

  // Ctrl+Shift+A: lleva a el; con el foco dentro, lo oculta.
  function toggleAgent() {
    if ($agentPanelOpen && agentCard?.contains(document.activeElement)) hideAgent();
    else void showAgent();
  }

  // Lo que le falta a uno sin instalar se hace en una terminal, a la vista.
  function pickAgent(agent: AgentKind, state: AgentState) {
    const task = taskFor(agent, state);
    if (task.kind === "agent" || task.kind === "login") agentView?.open(task);
    else openSession(task);
  }

  function saveAgentSize(size: number) {
    const [key, range] = agentSide === "bottom" ? (["height", AGENT_HEIGHT] as const) : (["width", AGENT_WIDTH] as const);
    agentPlacement.update((placement) => ({ ...placement, [key]: Math.round(Math.min(range.max, Math.max(range.min, size))) }));
  }

  function startAgentResize(event: PointerEvent) {
    event.preventDefault();
    const side = agentSide;
    const { min, max } = side === "bottom" ? AGENT_HEIGHT : AGENT_WIDTH;
    const from = side === "bottom" ? event.clientY : event.clientX;
    const size = agentSize;
    const live = onePerFrame((next: number) => (agentDrag = next));
    pointerDrag(event, {
      move: (move) => {
        const delta = (side === "bottom" ? move.clientY : move.clientX) - from;
        live.set(Math.min(max, Math.max(min, side === "left" ? size + delta : size - delta)));
      },
      end: () => {
        live.flush();
        if (agentDrag !== null) saveAgentSize(agentDrag);
        agentDrag = null;
      },
    });
  }

  function onAgentResizeKeydown(event: KeyboardEvent) {
    const grow = { right: "ArrowLeft", left: "ArrowRight", bottom: "ArrowUp" }[agentSide];
    const shrink = { right: "ArrowRight", left: "ArrowLeft", bottom: "ArrowDown" }[agentSide];
    if (event.key !== grow && event.key !== shrink) return;
    event.preventDefault();
    saveAgentSize(agentSize + (event.key === grow ? 20 : -20));
  }

  // La grilla que el usuario tiene delante; leyendo un reporte, ninguna.
  function gridInSight(): string | null {
    if (!activeConsole || (activeConsole.surface && !activeGrid)) return null;
    return selectedTab === OUTPUT_TAB ? null : selectedTab;
  }

  // Su tabla, para señalarla en el explorador.
  $effect(() => {
    const target = selectedTab === OUTPUT_TAB || terminalActive ? undefined : (consoles.find((item) => item.id === selectedTab)?.table ?? editStateFor($resultEdits, selectedTab).info?.target);
    tableInSight.set(target ? { schema: target.schema, name: "table" in target ? target.table : target.name } : null);
  });
  onDestroy(() => tableInSight.set(null));

  const agentPrompts = createAgentPrompts();
  const agentPrompt = agentPrompts.current;
  // Las filas con las que se trabaja con el (lib/data/liveData.ts).
  // Solo ve lo de la conexion de la ventana: sus consolas y los resultados que
  // ella dio.
  const agentTarget = (key: string): string | null => {
    const item = get(queryConsoles).consoles.find((candidate) => candidate.id === consoleOfKey(key));
    return item && item.profileId === spaceId ? targetOf(item) : null;
  };
  // Un resultado que dio otra conexion que la de su consola no se toca.
  function agentSees(key: string): boolean {
    const target = agentTarget(key);
    if (target === null) return false;
    const from = executionForConsole(get(queryConsoles), key).connection;
    return from === null || from === connectionIdOf(target);
  }
  const agentGrid = (connection?: string | null) => {
    const key = gridInSight();
    return key !== null && agentSees(key) && (!connection || agentTarget(key) === connection) ? key : null;
  };
  const liveData = createLiveData({
    flow: () => executions,
    engine: (key) => engineOf(openFor(agentTarget(key))?.explorer ?? null),
    connection: (key) => connectionIdOf(agentTarget(key) ?? homeId),
    read: (sql, limit, signal, key) => readFrom(openFor(agentTarget(key))?.explorer?.context.generation ?? null, limit)(sql, {}, signal),
    activeTab: agentGrid,
    openTab: (title, connection) => openSurfaceConsole(spaceId, title, "data", !typing(), connection ?? homeId),
    focusTab: (key) => {
      const consoleId = consoleOfKey(key);
      if (!typing()) activateQueryConsole(spaceId, consoleId);
      const item = consoles.find((candidate) => candidate.id === consoleId);
      if (item && !hasOwnGrid(item)) selectTab(consoleId, key);
    },
    nameOf: (key) => labelForKey(key) ?? $t("workspace.result"),
    rewritten: (key, from, to) => {
      const { result } = executionForConsole($queryConsoles, key);
      editors[consoleOfKey(key)]?.writeStatement({ base: from, text: to, next: to, executionTimeMs: result?.type === "resultSet" ? result.executionTimeMs : undefined });
    },
    tableSql: (id) => {
      const table = consoles.find((item) => item.id === id)?.table;
      return executionForConsole($queryConsoles, id).resultSql ?? (table ? tableSql(table, quoteFor(id)) : "");
    },
    selectedRows: (key) => gridPane(key)?.selectedRows() ?? [],
    reveal: async (key, range) => {
      await tick();
      await gridPane(key)?.reveal(range);
    },
    leave: async (key, change) => void (await paneOf(key)?.leave(change)),
    enter: async (key, change) => void (await paneOf(key)?.enter(change)),
    showColumn: (key, column) => gridPane(key)?.showColumn(column),
    play: (key, played) => void gridPane(key)?.play(played),
  });
  const liveTabs = liveData.tabs;
  // El boton de la barra de titulo lo dice aunque el panel este oculto.
  $effect(() => {
    const review = Object.values($liveTabs).some((live) => live.proposal !== null);
    agentActivity.update((now) => (now.review === review ? now : { ...now, review }));
  });
  onDestroy(() => agentActivity.update((now) => ({ ...now, review: false })));
  onDestroy(liveData.destroy);

  async function goToStep(id: string, index: number) {
    const error = await liveData.goTo(id, index);
    if (error) notifyError(error);
  }

  // Lo que el agente mueve de la grilla. Devuelve por que no se pudo.
  async function controlGrid(key: string, action: string, column?: string): Promise<string | null> {
    const pane = gridPane(key);
    const { page, result, totalRows } = executionForConsole($queryConsoles, key);
    if (!pane || result?.type !== "resultSet") return "That tab is not a grid in sight.";
    if (action === "undo") return pane.undo() ? null : "There is nothing to undo.";
    if (action === "redo") return redoResultEdit(key) ? null : "There is nothing to redo.";
    if (action === "restore") {
      if (pendingEditsCount(key) > 0) return "There are unapplied changes in the grid: apply or discard them first.";
      if (await resultChanges.openRestore(key)) {
        // Responde cuando el usuario decide: antes no hay nada devuelto.
        const put = await new Promise<boolean>((resolve) => {
          let stop = () => {};
          stop = resultChanges.preview.subscribe((value) => {
            if (value && !value.dismiss) return;
            resolve(value !== null);
            queueMicrotask(() => stop());
          });
        });
        return put ? null : "The user cancelled in the dialog: nothing was put back, the saved values stay.";
      }
      return "The last save cannot be put back: only edits of existing rows made in this session can.";
    }
    if (action === "show_column") {
      const index = result.columns.findIndex(({ name }) => name.toLowerCase() === column?.toLowerCase());
      if (index < 0) return "That column is not in the grid.";
      pane.showColumn(index);
      return null;
    }
    if (pendingEditsCount(key) > 0) return "There are unapplied changes in the grid: they would be lost.";
    if (action === "reload") {
      await reloadResult(key);
      return null;
    }
    if (!page) return "That result has a single page.";
    const total = action === "last_page" ? (totalRows ?? (await countTotalRows(key))) : null;
    if (action === "last_page" && total === null) return "The rows could not be counted, or the count was cancelled.";
    // Mientras contaba se pudo editar.
    if (pendingEditsCount(key) > 0) return "There are unapplied changes in the grid: they would be lost.";
    const last = Math.max(0, Math.floor(((total ?? 0) - 1) / page.pageSize) * page.pageSize);
    const offset = { first_page: 0, previous_page: page.offset - page.pageSize, next_page: page.offset + page.pageSize, last_page: last }[action];
    if (offset === undefined || offset < 0 || (action === "next_page" && !result.truncated)) return "There is no such page.";
    await navigatePage(key, offset, page.pageSize);
    return null;
  }

  function missingCells(key: string) {
    const { edits, info } = editStateFor($resultEdits, key);
    const { result } = executionForConsole($queryConsoles, key);
    return info && result?.type === "resultSet" ? missingIn(edits, info, result.rows.length) : [];
  }
  function proposedBy(key: string) {
    const agent = liveData.proposed(key);
    return agent && { agent, shared: liveData.shared(key) };
  }
  // La ventana vista desde una accion del agente, contra la conexion `target`.
  const agentResultTab = new Map<string, string>();
  function agentViewFor(target: string) {
    return createAgentWorkspace({
      profileId: () => spaceId,
      homeId: () => target,
      resultTab: agentResultTab,
      editor: (id) => editors[id],
      showTerminal: () => agentPanelOpen.set(true),
      results: () => executions,
      pendingChanges: (key) => pendingEditsCount(key),
      prompts: agentPrompts,
      visible: agentSees,
      data: {
        ...liveData,
        selectedRows: (key) => (agentSees(key) ? (gridPane(key)?.selectedRows() ?? []) : []),
        pending: (key) => pendingEditsCount(key),
        inSight: agentGrid,
        nameOf: (key) => labelForKey(key) ?? $t("workspace.result"),
        control: controlGrid,
      },
      view: {
        terminalOpen: () => terminalActive,
        historyOpen: () => historyOpen,
        hideTerminal: () => closeTerminal(),
        newTerminal: () => openSession({ kind: "shell" }),
        focusEditor: () => {
          sqlEditor?.focus();
          return !!sqlEditor;
        },
        // Sin llevar el teclado al grupo nuevo: quien pide escribe en la terminal.
        splitEditor: (side) => pickTile(null, side, false, false),
        exportResults,
        resultTab: showResultTab,
      },
    });
  }
  const agentConnection: AgentConnection = {
    ontyping: () => liveData.typing(),
    onreading: liveData.reading,
    handle: createAgentActions(
      // Solo de reserva: cada accion elige su conexion en la segunda funcion.
      untrack(() => agentViewFor(homeId)),
      (action, args) =>
        agentViewFor(
          connectionFor(action, args, {
            home: homeId,
            connections: get(spaceConnections).map((item) => ({ id: item.profileId, open: item.explorer !== null })),
            targetOfTab: agentTarget,
          }),
        ),
    ),
    generations: () => get(spaceConnections).flatMap((item) => (item.explorer ? [item.explorer.context.generation] : [])),
  };

  // Señalar una pieza o pedir otra explicacion: queda escrito en la
  // conversacion del agente, para que el usuario siga la frase. false sin
  // agente. Lo señalado en un reporte, vacio, retira lo que se habia escrito
  // sin mover el foco.
  function referForAgent(text: string) {
    if (agentView?.insert(text, true) && text) void showAgent();
  }

  // El boton de una pieza: lo mismo, pero sin conversacion se elige con quien.
  function askAboutPiece(text: string) {
    agentView?.insert(text, true);
    void showAgent();
  }

  // «Preguntar a la IA» deja escrito de que se habla; sin conversacion abierta,
  // se elige con quien.
  function askAgent(about: string) {
    if (!insertForAgent(about)) void showAgent();
  }
  // Tambien desde el explorador.
  $effect(() => {
    const about = $agentQuestion;
    if (about === null) return;
    untrack(() => {
      agentQuestion.set(null);
      askAgent(about);
    });
  });

  const authorNames = (key: string) => (row: number, col: number) => {
    const who = liveData.authorOf(key, row, col);
    return who && (who === "user" ? $t("data.byYou") : AGENT_NAMES[who]);
  };

  function insertForAgent(text: string): boolean {
    if (!agentView?.insert(text)) return false;
    void showAgent();
    return true;
  }

  // Con la conexion de la que salio; si ya no esta, se elige.
  function openReportSql(sql: string, target: string) {
    updateQueryConsoleSql(createQueryConsole(spaceId, openFor(target) ? target : ""), sql);
  }

  function closeTerminal() {
    if (!terminalActive) return;
    terminalActive = false;
    if (terminalReturnFocus?.isConnected) terminalReturnFocus.focus({ preventScroll: true });
    // De donde se vino puede ya no verse: al editor.
    const active = document.activeElement;
    if (active === document.body || active?.closest("[data-terminal]")) void focusZone("editor", false);
  }

  $effect(() => registerToggle("toggle-terminal", { shown: () => terminalActive, hide: closeTerminal }));

  $effect(() =>
    registerCommands("global", {
      "toggle-terminal": toggleTerminal,
      "new-database-terminal": () => openSession({ kind: "database" }),
      "open-agent": () => {
        if (document.querySelector("dialog[open]")) return false;
        toggleAgent();
      },
    }),
  );

  // Ctrl+Tab y Ctrl+1..9 fuera del panel inferior y de la terminal: las
  // consolas del grupo enfocado (workspace/tabCommands.ts).
  $effect(() =>
    registerTabCommands("global", {
      // Las del grupo enfocado, como en la fila del resultado.
      keys: () => (editorLayout ? groupTabs(editorLayout, editorLayout.focus, consoleIds) : consoleIds),
      current: () => editorLayout?.selected[editorLayout.focus] ?? activeId,
      select: (id) => activateQueryConsole(spaceId, id),
      applies: () => $pendingClose === null,
    }),
  );

  // Comandos de las pestañas (lib/workspace/commands.ts); la tecla la pone
  // keybindings.ts. Con el modal de cerrar pendiente, ninguno aplica.
  $effect(() => {
    const whenIdle = (run: () => boolean | void) => () => $pendingClose === null && run() !== false;
    return registerCommands("global", {
      "new-query-console": whenIdle(() => {
        tabMenu = null;
        renamingId = null;
        const id = createQueryConsole(spaceId);
        // El cursor en la consola nueva, aunque el foco estuviera en la terminal.
        void tick().then(() => focusTab(id));
      }),
      "rename-query-console": whenIdle(() => {
        const item = activeConsole;
        if (!item || item.object) return false;
        void startRename(item.id, item.title);
      }),
      "save-query-console-as": whenIdle(() => {
        const item = activeConsole;
        if (!item || !isSqlConsole(item)) return false;
        void files.saveAs(item);
      }),
      "save-query-console": whenIdle(() => {
        const item = activeConsole;
        if (item?.object) return applySource(item.id);
        if (item?.surface && item.surface !== "data") return saveReport(item.id);
        if (!item || !isSqlConsole(item)) return false;
        void files.save(item);
      }),
      "next-result-page": whenIdle(() => stepPage(1)),
      "previous-result-page": whenIdle(() => stepPage(-1)),
      "open-sql-file": whenIdle(() => {
        void files.open();
      }),
      "query-history": whenIdle(() => {
        if (!activeConsole || !isSqlConsole(activeConsole)) return false;
        if (historyOpen) closeHistory(true);
        else historyOpen = true;
      }),
      "close-query-console": whenIdle(() => {
        const item = activeConsole;
        if (!item) return false;
        requestClose(item.id);
      }),
      "move-tab-left": whenIdle(() => shiftConsole(-1)),
      "move-tab-right": whenIdle(() => shiftConsole(1)),
    });
  });

  // Con el foco en el resultado, lo mismo para sus pestañas.
  $effect(() => {
    const onResult = (run: (key: string) => boolean | void) => () =>
      $pendingClose === null && !terminalActive && resultKeys.includes(selectedTab) && run(selectedTab) !== false;
    return registerCommands("results", {
      "close-query-console": onResult((key) => {
        void closeResultTab(key).then(tick).then(recoverFocus);
      }),
      "move-tab-left": onResult((key) => shiftResult(key, -1)),
      "move-tab-right": onResult((key) => shiftResult(key, 1)),
      refresh: onResult((key) => {
        if (executionForConsole($queryConsoles, key).isExecuting) return false;
        void reloadResult(key);
      }),
    });
  });

  function shiftConsole(step: 1 | -1): boolean {
    const id = editorLayout?.selected[editorLayout.focus];
    const moved = id && editorLayout ? shiftTab(editorLayout, id, step, consoleIds) : null;
    if (moved && "from" in moved) reorderGroupConsoles(moved.group, moved.from, moved.to);
    else if (moved && id) void arrangeEditor(moved, id);
    return true;
  }

  function shiftResult(key: string, step: 1 | -1) {
    const moved = resultLayout ? shiftTab(resultLayout, key, step, resultKeys) : null;
    if (moved && "from" in moved) reorderGroupTabs(moved.group, moved.from, moved.to);
    else if (moved) void arrangeResults(moved);
  }

  // --- Pestañas de tabla ----------------------------------------------------
  // Doble clic en una tabla del explorador: sus datos en el panel de abajo,
  // con el constructor visual de filtros. Por dentro es una consulta
  // "SELECT * FROM tabla ..." en la pestaña, asi que tiene TODO lo del
  // resultado: editar, paginar, ordenar, buscar, exportar, fijar.
  let tableFilterError = $state<Record<string, string | null>>({});
  const tableLoadAttempted = new Set<string>();

  function quoteFor(key: string): (name: string) => string {
    const engine = engineOf(explorerOfKey(key));
    // Sin conexion no hay pestaña de tabla que armar.
    return (name) => (engine ? engine.identifier(name) : name);
  }

  // Una sola consulta a la vez por pestaña (oneQueryAtATime); la vuelta
  // extra lee los filtros del store. La ejecucion es la del flujo.
  const runTableQuery = oneQueryAtATime(runTableQueryOnce);

  async function runTableQueryOnce(consoleId: string) {
    const item = get(queryConsoles).consoles.find((candidate) => candidate.id === consoleId);
    // Los nombres se entrecomillan con las reglas de su motor: primero conectada.
    if (!item?.table || !(await ensureConnected(consoleId))) return;
    const error = await executions.table(consoleId, tableSql(item.table, quoteFor(consoleId)));
    if (error !== undefined) tableFilterError = { ...tableFilterError, [consoleId]: error };
  }

  function applyTableFilters(consoleId: string, filters: Pick<TableTab, "where" | "conditions">) {
    setTableFilters(consoleId, filters);
    void runTableQuery(consoleId);
  }

  // Al abrir (o volver a) una pestaña de tabla sin datos todavia, se carga:
  // la elegida de cada grupo de abajo (se ven todas a la vez).
  $effect(() => {
    const shown = new Set(Object.values(resultLayout?.selected ?? {}));
    for (const item of gridConsoles) {
      if (!item.table || !shown.has(item.id) || tableLoadAttempted.has(item.id)) continue;
      const state = executionForConsole($queryConsoles, item.id);
      if (state.result !== null || state.isExecuting) continue;
      tableLoadAttempted.add(item.id);
      void runTableQuery(item.id);
    }
  });

  // Renombrada o vaciada desde el explorador. Las que no se abrieron todavia se
  // leeran al verse.
  $effect(() => {
    const changed = $tablesChanged;
    if (!changed) return;
    untrack(() => {
      for (const id of changed.ids) if (tableLoadAttempted.has(id)) void runTableQuery(id);
    });
  });

  // --- Buscar segun la zona activa ------------------------------------------
  // El comando find sale en la zona activa (foco o ultimo clic,
  // focusZones.ts), nunca en la que tiene el mouse encima: editor -> su
  // barra de buscar/reemplazar; resultado -> la barra del grid. El sidebar
  // lo resuelve +layout.svelte.
  // Un editor por mosaico; el de la consola activa es el enfocado.
  let editors = $state<Record<string, ReturnType<typeof SqlEditor> | undefined>>({});
  const sqlEditor = $derived(activeConsole ? editors[activeConsole.id] : undefined);

  // Primer foco de una zona a la que se llega con el teclado (focusZones.ts).
  function focusIn(zone: HTMLElement, selector: string): boolean {
    const target = zone.querySelector<HTMLElement>(selector);
    target?.focus({ preventScroll: true });
    return !!target;
  }
  // Sin grid, la seccion de abajo se enfoca entera: ningun boton (la pestaña
  // Terminal tiene su atajo) queda con el anillo de foco.
  function focusSelf(zone: HTMLElement): boolean {
    zone.focus({ preventScroll: true });
    return true;
  }
  let resultPane = $state<ReturnType<typeof ResultPane>>();
  let editorPane = $state<HTMLElement>();
  let resultRegion = $state<HTMLElement>();

  const usesEscape = (element: Element | null) =>
    !!element?.closest('input, textarea, select, [role="dialog"], [role="menu"], [role="listbox"]') || !!document.querySelector(".cm-tooltip-autocomplete");

  // Solo mientras algo corre: asi Esc sigue su camino y el menu lo apaga.
  $effect(() => {
    const id = activeConsole?.id;
    if (!id) return;
    const counting = Object.entries($queryConsoles.executionByConsole).some(([key, state]) => state.counting && consoleOfKey(key) === id);
    const executing = executionForConsole($queryConsoles, id).isExecuting;
    if (!counting && !executing) return;
    return registerCommand("cancel-query", "global", () => {
      if ($pendingClose !== null) return false;
      // Contando se sigue trabajando: Esc es antes de la celda que se edita, del
      // buscador o de la lista que esten abiertos.
      if (!executing && usesEscape(document.activeElement)) return false;
      return cancelExecution(id, selectedTab);
    });
  });

  $effect(() => {
    const cleanupEditor = registerCommand("find", "editor", () => {
      if (!sqlEditor) return false;
      sqlEditor.toggleSearch();
    });
    const cleanupResults = registerCommand("find", "results", () => {
      ((resultLayout && resultGroups[resultLayout.focus]) || resultPane)?.toggleFind();
    });
    const cleanupReplace = registerCommand("replace", "editor", () => {
      if (!sqlEditor) return false;
      sqlEditor.toggleReplace();
    });
    return () => {
      cleanupEditor();
      cleanupResults();
      cleanupReplace();
    };
  });

  // --- Salida -----------------------------------------------------------
  function logSchema(from: number | null): string {
    const profile = profileFor(profileOfResult(from) ?? homeId);
    return profile ? profile.database || profile.name : "";
  }

  const formatMs = (elapsedMs: number) => formatDuration(elapsedMs, (value) => $numberFormat.format(value));

  // --- Historial (Ctrl+Shift+H) ---------------------------------------------------
  // Capa flotante sobre el editor; al cerrarla, el foco vuelve al editor en
  // la posicion exacta del cursor.
  let historyOpen = $state(false);
  const historyEntries = $derived($queryHistory[activeConsole ? targetOf(activeConsole) : homeId] ?? []);

  function closeHistory(refocusEditor: boolean) {
    historyOpen = false;
    if (refocusEditor) sqlEditor?.focus();
  }

  function insertFromHistory(sql: string) {
    historyOpen = false;
    sqlEditor?.insertAtCursor(sql);
  }

  function executeFromHistory(sql: string) {
    const consoleId = activeConsole?.id;
    closeHistory(true);
    terminalActive = false;
    if (consoleId) void requestExecution(consoleId, sql);
  }

  // --- Cambios del grid -------------------------------------------------
  // Borrador, vista previa y aplicacion (workspace/resultChanges.ts).
  const resultChanges = createResultChanges({
    text: (key, params) => $t(key, params),
    number: (value) => $numberFormat.format(value),
    schema: logSchema,
    production: (from) => isProductionProfile(profileOfResult(from)),
    proposed: (key) => liveData.proposed(key) !== null,
    applied: (key, affected) => {
      const { row, col } = lastEdited(key);
      // Lo que propuso el agente se decide desde su panel: el teclado vuelve
      // alli, no a una celda donde lo que se escriba seria otro cambio.
      const back = $agentPanelOpen && liveData.proposed(key) !== null;
      savedAt = back ? null : { key, row, col };
      if (back) void tick().then(() => agentView?.focus());
      if (editStateFor($resultEdits, key).edits.inserted.length > 0) insertedIn = key;
      liveData.applied(key, affected);
    },
    failed: (key, error) => liveData.failed(key, error.message),
    session: sessionFor,
    saved: (affected, restore, restored, left) => {
      const done = restored ? $t("results.restored") : $t(affected === 1 ? "results.savedOne" : "results.savedOther", { count: $numberFormat.format(affected) });
      const gone = left && $t(`results.gone${left.paged ? "FromPage" : ""}${left.gone === 1 ? "One" : "Other"}`, { count: $numberFormat.format(left.gone) });
      notifySuccess(gone ? `${done}. ${gone}` : done, restore ? { label: $t("results.undoAction"), run: restore } : undefined);
    },
    showCell: (key, row, col) => void paneOf(key)?.goToCell(row, col),
    notifyError,
    reload: (key) => reloadResult(key).then(tick).then(() => showInserted(key)).then(focusSaved),
  });

  // El panel que tiene la grilla de esa pestaña: el del grupo que la muestra.
  function paneOf(key: string) {
    return gridPane(key) ?? resultPane;
  }

  // Solo si esa grilla esta montada.
  function gridPane(key: string) {
    const group = resultLayout && leaves(resultLayout.tree).find((id) => resultLayout.selected[id] === key || (resultLayout.selected[id] === OUTPUT_TAB && panelId === key));
    return group ? resultGroups[group] : undefined;
  }

  // Una fila recien guardada queda al final de la tabla, quiza en otra pagina:
  // sin ir a ella pareceria perdida. Con un orden, un filtro o pasos no se sabe
  // donde queda.
  let insertedIn: string | null = null;
  async function showInserted(key: string) {
    if (insertedIn !== key) return;
    insertedIn = null;
    const table = consoles.find((item) => item.id === key)?.table;
    const shown = () => executionForConsole($queryConsoles, key);
    const { result, resultSql } = shown();
    if (!table || result?.type !== "resultSet" || !result.truncated || resultSql?.trim().replace(/;$/, "") !== tableSql({ ...table, where: "" }, quoteFor(key))) return;
    if (await controlGrid(key, "last_page")) return;
    await tick();
    const last = shown().result;
    if (last?.type !== "resultSet" || last.rows.length === 0) return;
    const row = last.rows.length - 1;
    if (savedAt?.key === key) savedAt = { ...savedAt, row };
    const pane = paneOf(key);
    await pane?.reveal({ minRow: row, maxRow: row, minCol: 0, maxCol: 0 });
    void pane?.play({ cells: [], inserted: [row], deleted: [] });
  }

  // Guardar recarga la grilla, y la celda enfocada deja de existir: el foco
  // vuelve a lo recien guardado, salvo que ya este en otra parte.
  let savedAt: { key: string; row: number; col: number } | null = null;
  function lastEdited(key: string) {
    const at = editStateFor($resultEdits, key).history.at(-1)?.at;
    return { row: at?.minRow ?? 0, col: at?.minCol ?? 0 };
  }
  function focusSaved() {
    if (!savedAt || document.querySelector("dialog[open]")) return;
    const { key, row, col } = savedAt;
    savedAt = null;
    const { result } = executionForConsole($queryConsoles, key);
    if (result?.type !== "resultSet" || result.rows.length === 0) return;
    if (document.activeElement && document.activeElement !== document.body && !document.activeElement.closest('[role="grid"], [role="toolbar"], .trail')) return;
    void paneOf(key)?.goToCell(Math.min(row, result.rows.length - 1), col);
  }
  const preview = resultChanges.preview;
  // Quien propuso lo que se revisa. Al guardar deja de haber propuesta, pero el
  // dialogo que se esta cerrando sigue diciendo lo mismo.
  let reviewed = $state.raw<ReturnType<typeof proposedBy>>(null);
  $effect.pre(() => {
    if ($preview && !$preview.dismiss && !$applyingChanges) reviewed = $preview.restore ? null : proposedBy($preview.consoleId);
  });
  const applyingChanges = resultChanges.applying;
  const applyError = resultChanges.error;
  const restorable = resultChanges.restorable;
  const discardPrompt = resultChanges.discardPrompt;
  const prepareResultEditing = resultChanges.prepare;
  const pendingEditsCount = resultChanges.pendingCount;
  const confirmDiscardPending = resultChanges.confirmDiscard;
  const openChangesPreview = resultChanges.openPreview;
  const submitChanges = resultChanges.submit;


  // Lo que propuso el agente se descarta con el; lo del usuario se puede
  // deshacer.
  function discardChanges(key: string) {
    if (liveData.proposed(key)) clearResultPendingEdits(key);
    else commitResultEdits(key, EMPTY_EDITS, null);
  }

  // Filtrar u ordenar un resultado se lee en la sentencia que lo produjo. Si no
  // se puede decir ahi (un JOIN, un LIMIT), la sentencia queda como estaba.
  async function writeHeaders(key: string) {
    const engine = engineOfResult(key);
    const { connection: origin, resultSql, result, sort, columnFilters, localFilters } = executionForConsole($queryConsoles, key);
    const editor = editors[consoleOfKey(key)];
    // Si la consola ya apunta a otra conexion, su texto no se reescribe.
    if (!editor || !engine || !resultSql || result?.type !== "resultSet") return;
    if (origin !== connectionIdOf(targetOfKey(key))) return;
    const filters = localFilters ? [] : filterRequests(result.columns, columnFilters);
    const columns = result.columns.map(({ name }) => ({ name, written: engine.identifier(name) }));
    const text = filters.length > 0 || sort.length > 0 ? await rewriteSelect(origin, consoleOfKey(key), resultSql, filters, sort, columns).catch(() => null) : null;
    // Entretanto llego otro resultado: lo escribe el.
    if (executionForConsole($queryConsoles, key).result !== result) return;
    editor.writeStatement({ base: resultSql, text: text ?? resultSql, executionTimeMs: result.executionTimeMs });
  }

  // «Restablecer»: la sentencia vuelve a lo que escribio el usuario y, si hay
  // cambios sin aplicar, las filas se quedan como estan.
  async function resetStatement(consoleId: string, from: string, original: string) {
    const same = (sql: string | null) => sql !== null && bareStatement(sql) === from;
    const key = [consoleId, ...($pinnedResults[consoleId] ?? []).map((item) => resultKey(consoleId, item.id))].find((candidate) =>
      same(executionForConsole($queryConsoles, candidate).resultSql),
    );
    const write = () => void editors[consoleId]?.writeStatement({ base: from, text: original, next: original });
    if (key === undefined || pendingEditsCount(key) > 0) return write();
    const { sort, columnFilters } = executionForConsole($queryConsoles, key);
    if (from !== original) {
      const step = liveData.of(key).steps.findIndex(({ sql }) => bareStatement(sql) === original);
      if (step >= 0) return goToStep(key, step);
      write();
      if (key === consoleId) return executions.request(consoleId, original);
      const error = await executions.table(key, original, true);
      if (error) notifyError(error);
    } else if (sort.length > 0 || columnFilters.size > 0) await executions.clearHeaders(key);
    else write();
  }

  // --- Ejecucion --------------------------------------------------------
  // Pedir, confirmar, ejecutar, paginar, ordenar, recargar y scripts, con su
  // registro en la Salida (workspace/executionSession.ts). Cada ejecucion
  // lleva un id: mientras corre, cancelExecution() le pide al servidor que
  // la interrumpa; termina como "cancelada", no como error.
  // La conexion de la consola, abierta si hace falta. Una que ya no existe no
  // se sustituye por otra: se elige en el selector.
  async function ensureConnected(key: string): Promise<boolean> {
    const target = targetOfKey(key);
    if (connectionIdOf(target) !== null) return true;
    const profile = profileFor(target);
    if (!profile) {
      // Sin elegir (o quitada del espacio) no es lo mismo que borrada.
      notifyError($t(target === "" || target === spaceId ? "connections.target.none" : "connections.target.missing"));
      return false;
    }
    const result = await connectToProfile(profile);
    if (result.ok) return true;
    notifyError(
      result.reason === "no-password"
        ? $t("connections.target.noPassword", { name: profile.name })
        : $t("connections.target.failed", { name: profile.name }),
    );
    return false;
  }

  const executions = createExecutionFlow({
    profileId: (from) => profileOfResult(from) ?? homeId,
    connection: (key) => connectionIdOf(targetOfKey(key)),
    target: (key) => {
      if (!consoles.some((item) => item.id === consoleOfKey(key))) return null;
      // Con la base: un perfil sin base fija puede pasar a otra.
      const profile = profileFor(targetOfKey(key));
      return profile ? `${profile.id}/${profileDatabase(profile)}` : null;
    },
    openDatabase: (key) => openConnection(targetOfKey(key))?.explorer?.database ?? null,
    textSettled: async (key) => {
      if (await fileSettled(consoleOfKey(key))) return true;
      notifyError($t("workspace.overwrite.message"));
      return false;
    },
    ensureConnected,
    isOpen: (from) => profileOfResult(from) !== null,
    session: sessionFor,
    schema: logSchema,
    lexical: (key) => engineOf(explorerOfKey(key))?.lexical ?? STANDARD_LEXICAL,
    text: (key, params) => $t(key, params),
    number: (value) => $numberFormat.format(value),
    defaultPageSize: () => $defaultPageSize,
    showTab: selectTab,
    shownTab,
    resultReady: (key, sql, result) => {
      prepareResultEditing(key, sql, result);
      liveData.resultReady(key);
    },
    leaving: (key, result) => liveData.leaving(key, result),
    refreshed: (key, before, after, apply) => {
      const pane = paneOf(key);
      pane?.keepView();
      apply();
      const change = before.type === "resultSet" && after.type === "resultSet" ? transition(before, after) : null;
      if (change) void tick().then(() => pane?.enter(change));
    },
    headersChanged: (key) => void writeHeaders(key),
    confirmDiscard: confirmDiscardPending,
    replaceableKeys,
    dropUnpinned: dropUnpinnedResults,
    newScriptTab: (consoleId) => resultKey(consoleId, addResultTab(consoleId, false)),
    fillParameters,
    markStatement: (consoleId, index, outcome) => editors[consoleId]?.markStatement(index, outcome),
    refreshCatalog: async (from) => {
      const target = profileOfResult(from);
      if (target) await refreshCatalog(target);
      resultChanges.recheck();
    },
    dataChanged,
    notifyError,
  });

  // Lo que el agente escribio con SQL: las grillas que leen esas tablas se
  // recargan al verse. Con cambios sin guardar se quedan como estan.
  let stale = $state<string[]>([]);
  function dataChanged(sql: string, from: number | null) {
    const open = openFor(profileOfResult(from));
    const lexical = engineOf(open?.explorer ?? null)?.lexical ?? STANDARD_LEXICAL;
    const written = writtenTables(sql, (open?.tables ?? []).map((table) => table.name), lexical);
    if (written.size === 0) return;
    stale = Object.entries($queryConsoles.executionByConsole).flatMap(([key, { resultSql, connection: origin }]) => (resultSql && origin === from && readsAny(resultSql, written, lexical) ? [key] : []));
  }
  $effect(() => {
    const seen = [activeConsole?.id, viewKey].filter((key) => key !== undefined && stale.includes(key)) as string[];
    if (seen.length === 0) return;
    untrack(() => {
      stale = stale.filter((key) => !seen.includes(key));
      for (const key of seen) if (pendingEditsCount(key) === 0) void reloadResult(key);
    });
  });
  // "Vigilar" un resultado (results/resultWatch.ts): solo se lee lo que esta a
  // la vista y sin nada a medias.
  const resultWatch = createResultWatch({
    sql: (key) => executionForConsole($queryConsoles, key).resultSql,
    paused: (key) => {
      const pane = paneOf(key);
      if (document.hidden || !pane?.shows(key)) return "hidden";
      return pane.busy() || pendingEditsCount(key) > 0 ? "editing" : null;
    },
    read: (key) => executions.watchRead(key),
    failed: (_key, message) => notifyError(message),
  });
  const watchedResults = resultWatch.watching;
  onDestroy(resultWatch.destroy);

  const cancelling = executions.cancelling;
  const cancelExecution = executions.cancel;
  const requestExecution = executions.request;
  const confirmPendingExecution = executions.confirmPending;
  const cancelPendingExecution = executions.cancelPending;
  const reloadResult = executions.reload;
  const navigatePage = executions.navigate;
  const sortResult = executions.sort;
  const countTotalRows = executions.count;
  const filterResult = executions.filter;

  // --- Exportar datos ---------------------------------------------------
  // Clave de la pestaña que se exporta.
  let exportFor = $state<string | null>(null);
  const exportSource = $derived.by(() => {
    if (!exportFor) return null;
    const source = executionForConsole($queryConsoles, exportFor);
    if (source.result?.type !== "resultSet" || !source.resultSql) return null;
    return {
      label: labelForKey(exportFor) ?? $t("workspace.result"),
      connection: sessionFor(source.connection),
      console: consoleOfKey(exportFor),
      engine: engineOfResult(exportFor),
      sql: source.resultSql,
      sort: source.sort,
      isolated: source.isolated,
      result: source.result,
      tableName: exportTableName(exportFor),
    };
  });

  // La pestaña de abajo a la vista, como al paginar.
  function exportResults(): boolean {
    const key = panelId ? viewKey : null;
    if (key === null || executionForConsole($queryConsoles, key).result?.type !== "resultSet") return false;
    exportFor = key;
    return true;
  }

  // Como Ctrl+Tab y Ctrl+1..9 con el foco en el resultado: las del grupo
  // enfocado.
  function showResultTab(to: { delta: 1 | -1 } | { index: number }): boolean {
    if (!panelId || resultTabs.length === 0) return false;
    const keys = resultLayout ? groupTabs(resultLayout, resultLayout.focus, resultKeys) : resultKeys;
    const key = "delta" in to ? stepTab(keys, selectedTab, to.delta) : keys[to.index];
    if (!key) return false;
    choosePanelTab(key);
    return true;
  }

  function exportTableName(key: string): string {
    const info = editStateFor($resultEdits, key).info;
    return info ? `${info.target.schema}.${info.target.table}` : (labelForKey(key) ?? $t("grid.defaultTableName"));
  }

  function onExported(key: string, summary: ExportSummary) {
    const one = summary.rows === 1;
    const params = { count: $numberFormat.format(summary.rows), path: summary.path };
    appendLog(consoleOfKey(key), {
      kind: "info",
      text: $t(one ? "workspace.output.exportedOne" : "workspace.output.exportedOther", {
        ...params,
        ms: formatMs(summary.elapsedMs),
      }),
    });
    notifySuccess($t(one ? "workspace.notify.exportedOne" : "workspace.notify.exportedOther", params));
  }

  // Alt+→ / Alt+←: la pestaña elegida de abajo.
  function stepPage(direction: 1 | -1): boolean {
    const key = panelId ? viewKey : null;
    if (key === null) return false;
    const target = executionForConsole($queryConsoles, key);
    if (target.isExecuting) return false;
    const { page, result } = target;
    if (!page?.pageable || result?.type !== "resultSet") return false;
    if (direction === 1 && !result.truncated) return false;
    if (direction === -1 && page.offset === 0) return false;
    const offset = Math.max(0, page.offset + direction * page.pageSize);
    void navigatePage(key, offset, page.pageSize);
    return true;
  }

  // Parametros con nombre (:nombre, workspace/parameters.ts): se piden antes de
  // ejecutar, cada uno con el tipo de la columna con que se compara
  // (editor/parameterTypes.ts, del catalogo ya cargado), y se reemplazan en el
  // texto. null: se cancelo el dialogo.
  let parametersPrompt = $state<{
    parameters: { name: string; column: ParameterColumn | null }[];
    lexical: SqlLexical;
    resolve: (values: Map<string, string> | null) => void;
  } | null>(null);

  function fillParameters(sql: string, lexical: SqlLexical): Promise<string | null> {
    const parameters = findParameters(sql, lexical);
    if (parameters.length === 0) return Promise.resolve(sql);
    const columns = parameterColumns(sql, parameters, lexical, openFor($targetProfileId ?? homeId)?.tables ?? []);
    return new Promise((resolve) => {
      parametersPrompt = {
        parameters: parameterNames(parameters).map((name) => ({ name, column: columns.get(name) ?? null })),
        lexical,
        resolve: (values) => {
          parametersPrompt = null;
          resolve(values ? substituteParameters(sql, parameters, values) : null);
        },
      };
    });
  }

  // --- Grupos de consolas en el editor (workspace/tabGroups.ts) -------------
  // Como los grupos de VS Code y con el mismo sistema que el resultado: el
  // editor se parte en grupos (MosaicArea), cada uno con su fila de
  // carpetas (las consolas, archivos y reportes que tiene) y debajo la elegida.
  // La consola activa es la elegida del grupo enfocado. Una consola vive en
  // un solo grupo; las nuevas entran en el enfocado. Una pestaña de tabla
  // muestra sus datos en su grupo; abajo sigue el resultado de la ultima
  // consola SQL enfocada (resultConsole). Los grupos se guardan por conexion
  // (stores/consoleMosaic.ts).
  const FIRST_EDITOR_GROUP = "e0";
  let editorGroupCount = 0;
  const editorLayout = $derived($editorGroups[spaceId] ?? null);
  // Al verse un archivo sin cambios, y al volver a la ventana, muestra lo que
  // hay en el disco. Los ocultos se leen cuando se ven.
  // El texto grande aun no leido entra cuando llega.
  const visibleConsoles = $derived(
    [...new Set([...Object.values(editorLayout?.selected ?? {}), activeId ?? ""])]
      .filter((id) => !$queryConsoles.consoles.find((item) => item.id === id)?.textPending)
      .join("\n"),
  );
  function refreshFiles() {
    flushConsoleTexts();
    void refreshCleanFiles(visibleConsoles.split("\n"));
  }
  $effect(() => {
    const ids = visibleConsoles;
    untrack(() => void refreshCleanFiles(ids.split("\n")));
  });
  const editorGrouped = $derived(leaves(editorLayout?.tree ?? null).length > 1);
  const consoleIds = $derived(editorConsoles.map((item) => item.id));
  let editorMosaic = $state<ReturnType<typeof MosaicArea>>();
  function consoleLabel(id: string): string {
    const item = consoles.find((candidate) => candidate.id === id);
    return item ? consoleDisplayTitle(item.title, $t) : "";
  }

  function freshEditorGroup(): string {
    const used = new Set(leaves(editorLayout?.tree ?? null));
    let id: string;
    do id = `e${++editorGroupCount}`;
    while (used.has(id));
    return id;
  }

  $effect(() => {
    const ids = consoleIds;
    // Con una tabla activa (abajo), el editor se queda como esta.
    const below = activeGrid !== null;
    const chosen = below ? null : (activeId ?? null);
    const profile = spaceId;
    untrack(() => {
      const previous = get(editorGroups)[profile] ?? null;
      let groups = normalizeGroups(previous ?? emptyGroups(FIRST_EDITOR_GROUP), ids);
      // La elegida del grupo enfocado se cerro: la reemplaza otra de su
      // grupo (o la de su hermano), salvo que la que eligio cerrar sea del mismo.
      const lost = previous && previous.selected[previous.focus] && !ids.includes(previous.selected[previous.focus]);
      const replacement = groups.selected[groups.focus];
      if (!below && lost && replacement && replacement !== chosen && (!chosen || groups.member[chosen] !== groups.focus)) {
        setEditorGroups(profile, groups);
        activateQueryConsole(profile, replacement);
        return;
      }
      if (chosen) groups = choose(groups, chosen);
      setEditorGroups(profile, groups);
      if (chosen) void followFocus(chosen);
    });
  });

  // Elegir en otra parte (Ctrl+Tab, el explorador, un archivo) una consola
  // de otro grupo la activa, pero el foco del teclado seguia en el editor
  // anterior: se escribia en uno con el resultado del otro abajo. Si el foco
  // esta en el editor de otro grupo, pasa al de la activa.
  async function followFocus(id: string) {
    await tick();
    const holder = document.activeElement?.closest<HTMLElement>('[data-focus-zone="editor"] [data-tile-id]');
    const group = get(editorGroups)[spaceId]?.member[id];
    if (holder && group && holder.dataset.tileId !== group) focusTab(id);
  }

  // El foco del teclado, a lo que muestra la pestaña: su editor o su reporte.
  function focusTab(id: string) {
    if (gridConsoles.some((item) => item.id === id)) {
      const holder = resultLayout?.member[id];
      if (holder) focusGroupContent(holder);
      return;
    }
    const shown = editors[id] ?? sourceTabs[id];
    if (shown) {
      shown.focus();
      return;
    }
    const group = get(editorGroups)[spaceId]?.member[id];
    const tile = group ? editorMosaic?.tileElement(group) : null;
    tile?.querySelector<HTMLElement>('[role="grid"], [data-surface]')?.focus({ preventScroll: true });
  }

  // Cambiar los grupos y activar una consola en el mismo paso: el efecto de
  // arriba ya la encuentra en su lugar.
  async function arrangeEditor(groups: TabGroups, focus: string | null) {
    setEditorGroups(spaceId, normalizeGroups(groups, consoleIds));
    if (focus) activateQueryConsole(spaceId, focus);
    await tick();
    if (focus) focusTab(focus);
  }

  function focusEditorGroup(group: string) {
    const id = editorLayout?.selected[group];
    if (id && id !== activeId) activateQueryConsole(spaceId, id);
  }

  // Sacar una pestaña de consola de la fila de su grupo: al borde de un
  // grupo, uno nuevo de ese lado; en su fila o en su centro, entra en el.
  let pendingEditorDrag: { id: string; from: string } | null = null;

  function beginConsoleDrag(id: string, start: PointerEvent, source: HTMLElement, grab: { x: number; y: number }): boolean {
    if (!editorMosaic || !editorLayout) return false;
    const from = editorLayout.member[id];
    const alone = groupTabs(editorLayout, from, consoleIds).length === 1;
    pendingEditorDrag = { id, from };
    return editorMosaic.beginDrag(freshEditorGroup(), start, {
      source,
      grab,
      vacate: alone ? from : undefined,
      origin: from,
      merge: true,
      landing: () => editorPane?.querySelector<HTMLElement>(`.console-tab[data-console-id="${CSS.escape(id)}"]`) ?? null,
    });
  }

  function dropConsoleInNewGroup(tree: Mosaic, group: string) {
    const drag = pendingEditorDrag;
    pendingEditorDrag = null;
    if (!drag || !editorLayout) return;
    void arrangeEditor(moveTab({ ...editorLayout, tree }, drag.id, group, consoleIds), drag.id);
  }

  function dropConsoleInGroup(target: string) {
    const drag = pendingEditorDrag;
    pendingEditorDrag = null;
    if (!drag || !editorLayout || target === drag.from) return;
    void arrangeEditor(moveTab(editorLayout, drag.id, target, consoleIds), drag.id);
  }

  // Reordenar en la fila de un grupo: los indices son de sus pestañas; el
  // orden de la conexion se reacomoda solo en esos lugares.
  function reorderGroupConsoles(group: string, from: number, to: number) {
    if (!editorLayout) return;
    const layout = editorLayout;
    const mine = consoleIds.filter((id) => layout.member[id] === group);
    const fromIndex = consoleIds.indexOf(mine[from]);
    const toIndex = consoleIds.indexOf(mine[to]);
    if (fromIndex >= 0 && toIndex >= 0) reorderQueryConsoles(spaceId, fromIndex, toIndex);
  }

  // + de la fila de un grupo: una consola nueva en ese grupo.
  function newConsoleIn(group: string) {
    if (editorLayout && editorLayout.focus !== group) setEditorGroups(spaceId, { ...editorLayout, focus: group });
    const id = createQueryConsole(spaceId);
    // El cursor en ella: si no, lo siguiente que se escribe vuelve a pulsar +.
    void tick().then(() => focusTab(id));
  }

  // Ctrl+Shift+M con el foco en el editor: una consola que no se ve pasa a un
  // grupo nuevo junto al enfocado (o una nueva).
  let pickerOpen = $state(false);
  const pickerItems = $derived.by(() => {
    const shown = new Set(Object.values(editorLayout?.selected ?? {}));
    return editorConsoles
      .filter((item) => !shown.has(item.id))
      .map((item) => ({
        id: item.id,
        title: consoleDisplayTitle(item.title, $t),
        icon: item.surface ? ("result" as const) : item.filePath ? ("file" as const) : ("console" as const),
        engine: profileFor(targetOf(item)),
      }));
  });

  // false: no se pudo partir.
  function pickTile(id: string | null, side: "right" | "bottom", whole: boolean, focus = true): boolean {
    pickerOpen = false;
    if (!editorLayout) return false;
    const group = freshEditorGroup();
    const tree = place(editorLayout.tree, whole ? WHOLE : editorLayout.focus, group, side);
    if (editorMosaic && !editorMosaic.fits(tree)) {
      notifyError($t("mosaic.noRoom"));
      return false;
    }
    const chosen = id ?? createQueryConsole(spaceId);
    const ids = consoleIds.includes(chosen) ? consoleIds : [...consoleIds, chosen];
    setEditorGroups(spaceId, normalizeGroups(moveTab({ ...editorLayout, tree }, chosen, group, ids), ids));
    activateQueryConsole(spaceId, chosen);
    if (focus) void tick().then(() => focusTab(chosen));
    return true;
  }

  function closePicker(refocus: boolean) {
    pickerOpen = false;
    if (refocus) sqlEditor?.focus();
  }

  $effect(() => {
    const whenIdle = (run: () => boolean | void) => () => $pendingClose === null && run() !== false;
    return registerCommands("global", {
      "tile-console": whenIdle(() => {
        if (!editorLayout) return false;
        historyOpen = false;
        pickerOpen = true;
      }),
      "untile-console": whenIdle(() => {
        if (!editorLayout) return false;
        const merged = mergeGroup(editorLayout, editorLayout.focus);
        if (!merged) return false;
        void arrangeEditor(merged, merged.selected[merged.focus] ?? null);
      }),
    });
  });

  // Sin una consola a la vista, un reporte no tiene resultado debajo: se queda
  // con todo el alto y, del panel, solo su fila.
  const reading = $derived(
    !!activeConsole?.surface &&
      activeGrid === null &&
      !terminalActive &&
      !gridConsoles.some((item) => item.id === selectedTab) &&
      !Object.values(editorLayout?.selected ?? {}).some((id) => consoles.some((item) => item.id === id && isSqlConsole(item))),
  );

  // Al abrirse o plegarse, el panel de abajo se desliza desde donde este, tambien
  // a media animacion. Su contenido va desde el principio al alto final y se
  // descubre: ni la cuadricula ni la terminal se recalculan en cada cuadro.
  let panelSlide: Animation | null = null;
  let panelSliding = $state(false);
  // Las pestañas de la terminal que se oculta bajan con el panel.
  let terminalLeaving = $state(false);
  let hadTerminal = false;
  let wasReading: boolean | null = null;
  $effect.pre(() => {
    const folded = reading;
    const pane = editorPane;
    const leaving = hadTerminal && !terminalActive && terminalTabs.length > 0;
    hadTerminal = terminalActive;
    const change = wasReading !== null && wasReading !== folded && !!pane?.isConnected;
    wasReading = folded;
    if (!change || prefersReducedMotion()) return;
    // Plegado no hay franja entre las tarjetas: la fila de pestañas arranca
    // donde estaba.
    const gap = resultRegion?.previousElementSibling?.getBoundingClientRect().height ?? 0;
    const from = pane.getBoundingClientRect().height + (folded ? gap : 0);
    const height = resultRegion?.getBoundingClientRect().height ?? 0;
    void tick().then(() => {
      panelSlide?.cancel();
      const to = pane.getBoundingClientRect().height;
      if (!pane.isConnected || Math.abs(to - from) < 1) return;
      const strip = folded ? 0 : (resultRegion?.previousElementSibling?.getBoundingClientRect().height ?? 0);
      const open = resultRegion?.getBoundingClientRect().height ?? 0;
      resultRegion?.style.setProperty("--panel-height", `${Math.max(height, open)}px`);
      panelSliding = true;
      terminalLeaving = folded && leaving;
      const slide = pane.animate([{ flexBasis: `${from - strip}px` }, { flexBasis: `${to}px` }], { duration: MOVE_MS, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
      panelSlide = slide;
      slide.onfinish = slide.oncancel = () => {
        if (panelSlide !== slide) return;
        panelSlide = null;
        panelSliding = false;
        terminalLeaving = false;
      };
    });
  });

  // --- Resultado en grupos (workspace/tabGroups.ts) -------------------------
  // El mismo sistema que el editor: los resultados de resultConsole y las
  // tablas abiertas se parten en grupos, cada uno con su fila de carpetas y la pestaña elegida debajo. La
  // elegida de la consola es la del grupo enfocado y ejecutar agrega el
  // resultado nuevo a ese grupo. La Salida no entra en el mosaico: es
  // siempre la primera del grupo de arriba a la izquierda. Vive en memoria,
  // por consola, como sus pestañas.
  const FIRST_GROUP = "g0";
  // Alto de la fila de pestañas de un grupo (--card-header): soltar
  // una pestaña ahi la acopla a ese grupo.
  const GROUP_STRIP_PX = 40;
  const RESULT_PINNED = { [OUTPUT_TAB]: "left" } as const;
  let resultGroupCount = 0;
  let resultLayouts = $state<Record<string, TabGroups>>({});
  let resultMosaicArea = $state<ReturnType<typeof MosaicArea>>();
  // Un panel por grupo; el del enfocado recibe buscar.
  let resultGroups = $state<Record<string, ReturnType<typeof ResultPane> | undefined>>({});
  const resultKeys = $derived([OUTPUT_TAB, ...resultTabs.map((tab) => tab.key)]);
  const resultLayout = $derived(panelId ? (resultLayouts[panelId] ?? null) : null);
  const resultGrouped = $derived(leaves(resultLayout?.tree ?? null).length > 1);

  function setLayout(consoleId: string, groups: TabGroups) {
    resultLayouts = { ...resultLayouts, [consoleId]: normalizeGroups(groups, resultKeys, RESULT_PINNED) };
  }

  function freshResultGroup(): string {
    const used = new Set(leaves(resultLayout?.tree ?? null));
    let id: string;
    do id = `g${++resultGroupCount}`;
    while (used.has(id));
    return id;
  }

  // Al aparecer o irse pestañas, y al elegir una.
  $effect(() => {
    const id = panelId;
    if (!id) return;
    const keys = resultKeys;
    const chosen = selectedTab;
    untrack(() => {
      const previous = resultLayouts[id] ?? null;
      let groups = normalizeGroups(previous ?? emptyGroups(FIRST_GROUP), keys, RESULT_PINNED);
      // La elegida que se fue: otra de su mismo grupo, no la que elija el
      // respaldo de la consola (podia saltar a otro grupo).
      const lost = previous && previous.selected[previous.focus] && !keys.includes(previous.selected[previous.focus]);
      const replacement = groups.selected[groups.focus];
      if (lost && replacement && replacement !== chosen) {
        resultLayouts = { ...resultLayouts, [id]: groups };
        selectTab(id, replacement);
        return;
      }
      groups = choose(groups, chosen);
      resultLayouts = { ...resultLayouts, [id]: groups };
    });
  });

  function resultLabel(key: string): string {
    if (key === OUTPUT_TAB) return $t("results.tab.output");
    return resultTabs.find((tab) => tab.key === key)?.label ?? $t("workspace.result");
  }

  // Lo que se enfoca al llegar a un grupo: su grid o, sin el (la Salida), el
  // grupo mismo.
  function focusGroupContent(group: string): HTMLElement | null {
    const element = resultMosaicArea?.tileElement(group) ?? null;
    const target = element?.querySelector<HTMLElement>('[role="grid"]') ?? element;
    target?.focus({ preventScroll: true });
    return element;
  }

  async function arrangeResults(groups: TabGroups) {
    if (!panelId) return;
    setLayout(panelId, groups);
    const layout = resultLayouts[panelId];
    choosePanelTab(layout.selected[layout.focus]);
    await tick();
    focusGroupContent(layout.focus);
  }

  // Sacar una pestaña de la fila de su grupo: al borde de un grupo, uno
  // nuevo de ese lado; en su fila o en su centro, entra en el.
  let pendingDrag: { key: string; from: string } | null = null;

  function beginResultDrag(key: string, start: PointerEvent, source: HTMLElement, grab: { x: number; y: number }): boolean {
    if (!resultMosaicArea || !resultLayout) return false;
    const from = resultLayout.member[key];
    const alone = groupTabs(resultLayout, from, resultKeys).length === 1;
    pendingDrag = { key, from };
    return resultMosaicArea.beginDrag(freshResultGroup(), start, {
      source,
      grab,
      vacate: alone ? from : undefined,
      origin: from,
      merge: true,
      landing: () => resultRegion?.querySelector<HTMLElement>(`.result-tab[data-result-key="${CSS.escape(key)}"]`) ?? null,
    });
  }

  function dropTabInNewGroup(tree: Mosaic, group: string) {
    const drag = pendingDrag;
    pendingDrag = null;
    if (!drag || !resultLayout) return;
    void arrangeResults(moveTab({ ...resultLayout, tree }, drag.key, group, resultKeys));
  }

  function dropTabInGroup(target: string) {
    const drag = pendingDrag;
    pendingDrag = null;
    if (!drag || !resultLayout || target === drag.from) return;
    void arrangeResults(moveTab(resultLayout, drag.key, target, resultKeys));
  }

  // Reordenar en la fila de un grupo: los indices son de sus pestañas de
  // resultado; el orden de la consola se reacomoda solo en esos lugares.
  function reorderGroupTabs(group: string, from: number, to: number) {
    if (!panelId || !resultLayout) return;
    const layout = resultLayout;
    const all = resultTabs.map((tab) => tab.key);
    const mine = all.filter((key) => layout.member[key] === group);
    const moved = moveItem(mine, from, to);
    let index = 0;
    resultTabOrder = { ...resultTabOrder, [panelId]: all.map((key) => (layout.member[key] === group ? moved[index++] : key)) };
  }

  function focusGroup(group: string) {
    const key = resultLayout?.selected[group];
    if (!key) return;
    const active = gridConsoles.some((item) => item.id === key) ? key === activeId : activeGrid === null;
    if (key !== selectedTab || !active) choosePanelTab(key);
  }

  // Ctrl+Shift+M con el foco en el resultado: una pestaña que no se ve pasa a
  // un grupo nuevo junto al enfocado (sin la Salida, que no entra en el
  // mosaico, ni "nueva": las crea ejecutar).
  let resultPickerOpen = $state(false);
  const resultPickerItems = $derived.by(() => {
    if (!resultLayout) return [];
    const shown = new Set(Object.values(resultLayout.selected));
    return resultTabs
      .filter((tab) => !shown.has(tab.key))
      .map((tab) => ({ id: tab.key, title: tab.label, icon: tab.pinned ? ("pinned" as const) : ("result" as const) }));
  });

  function pickResultTile(key: string | null, side: "right" | "bottom", whole: boolean) {
    resultPickerOpen = false;
    if (key === null || !resultLayout) return;
    const group = freshResultGroup();
    const tree = place(resultLayout.tree, whole ? WHOLE : resultLayout.focus, group, side);
    if (resultMosaicArea && !resultMosaicArea.fits(tree)) {
      notifyError($t("mosaic.noRoom"));
      return;
    }
    void arrangeResults(moveTab({ ...resultLayout, tree }, key, group, resultKeys));
  }

  function closeResultPicker(refocus: boolean) {
    resultPickerOpen = false;
    if (refocus && resultLayout) focusGroupContent(resultLayout.focus);
  }

  $effect(() => {
    const whenIdle = (run: () => boolean | void) => () => $pendingClose === null && run() !== false;
    return registerCommands("results", {
      "tile-console": whenIdle(() => {
        if (resultPickerItems.length === 0) return false;
        resultPickerOpen = true;
      }),
      "untile-console": whenIdle(() => {
        if (!resultLayout) return false;
        const merged = mergeGroup(resultLayout, resultLayout.focus);
        if (!merged) return false;
        void arrangeResults(merged);
      }),
    });
  });

  function startResize(event: PointerEvent) {
    event.preventDefault();
    // A lo sumo un cambio de tamaño por cuadro (ver onePerFrame); el
    // rectangulo se mide una vez, no en cada pointermove.
    const rect = workspaceBody?.getBoundingClientRect();
    const live = onePerFrame((fraction: number) => ($editorFraction = fraction));

    pointerDrag(event, {
      move: (moveEvent) => {
        if (!rect) return;
        const fraction = (moveEvent.clientY - rect.top) / rect.height;
        live.set(clampEditorFraction(fraction));
      },
      end: () => live.flush(),
    });
  }

  function onSplitterKeydown(event: KeyboardEvent) {
    const step = 0.02;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      $editorFraction = clampEditorFraction($editorFraction - step);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      $editorFraction = clampEditorFraction($editorFraction + step);
    }
  }
</script>



<svelte:window bind:innerWidth={windowWidth} onfocus={refreshFiles} />

<!-- Sobre las filas de una tabla, de una pestaña de datos o de un resultado. -->
{#snippet dataTrail(key: string, base: string | undefined)}
  {@const live = $liveTabs[key]}
  {@const edit = editStateFor($resultEdits, key)}
  <DataTrail
    {live}
    {base}
    shared={live.proposal !== null && edit.edits !== EMPTY_EDITS && liveData.shared(key)}
    missing={live.proposal !== null ? [...new Set(missingCells(key).map(({ name }) => name))] : []}
    pending={pendingCount(edit.edits)}
    deleting={edit.edits.deleted.size}
    inserting={edit.edits.inserted.length}
    busy={executionForConsole($queryConsoles, key).isExecuting || $applyingChanges}
    onstep={(index) => void goToStep(key, index)}
    onsql={(sql) => openReportSql(sql, profileOfResult(resultOrigin(key)) ?? targetOfKey(key))}
    onrow={(row) => void gridPane(key)?.reveal({ minRow: row, maxRow: row, minCol: 0, maxCol: Number.MAX_SAFE_INTEGER })}
    onunmark={() => liveData.unmark(key)}
    oncomplete={() => {
      const [first] = missingCells(key);
      if (first) void gridPane(key)?.goToCell(first.row, first.col);
    }}
  />
{/snippet}

{#snippet emptyEditor()}
  <div class="workspace-empty" in:fade={{ duration: 150 }}>
    <WorkIcon kind="console" size={34} class="workspace-empty-icon" />
    <div class="workspace-empty-actions">
      <button type="button" onclick={() => createQueryConsole(spaceId)}>
        <span>{$t("workspace.newConsole")}</span>
        <kbd>{shortcutKeys("new-query-console")}</kbd>
      </button>
      <button type="button" onclick={() => void files.open()}>
        <span>{$t("workspace.openFile")}</span>
        <kbd>{shortcutKeys("open-sql-file")}</kbd>
      </button>
    </div>
  </div>
{/snippet}

<div class="workspace" data-agent-side={agentSide}>
  <div class="workspace-main">
  {#if !activeConsole && !terminalActive}
    {@render emptyEditor()}
  {/if}
  <!-- Sin consola, el panel inferior existe solo si ya se abrio la terminal
       (para no perder sus sesiones), y se ve solo con ella activa. -->
  {#if activeConsole || TerminalDock}
  <section class="workspace-body" class:idle={!activeConsole && !terminalActive} class:reading bind:this={workspaceBody}>
    {#if activeConsole}
    <div
      class="editor-pane"
      bind:this={editorPane}
      use:focusZoneAction={{
        zone: "editor",
        focusDefault: (zone) => {
          const group = CSS.escape(editorLayout?.focus ?? "");
          return focusIn(zone, `[data-tile-id="${group}"] .cm-content`) || focusIn(zone, `[data-tile-id="${group}"] [role="grid"]`) || focusIn(zone, `[data-tile-id="${group}"] [data-surface]`) || focusIn(zone, ".cm-content");
        },
      }}
      style:flex-basis={reading ? "calc(100% - var(--card-header))" : `${$editorFraction * 100}%`}
    >
      <MosaicArea
        bind:this={editorMosaic}
        tree={editorLayout?.tree ?? null}
        focused={editorLayout?.focus ?? null}
        minSize={{ row: 220, column: 110 }}
        label={(group) => consoleLabel(editorLayout?.selected[group] ?? "")}
        onresize={(tree) => editorLayout && setEditorGroups(spaceId, { ...editorLayout, tree })}
        onarrange={dropConsoleInNewGroup}
        onmerge={(target) => dropConsoleInGroup(target)}
        onfocus={focusEditorGroup}
        stripHeight={GROUP_STRIP_PX}
      >
        {#snippet tile(group)}
          <div class="editor-group">
            {@render consoleStrip(group)}
            {@render consoleBody(group)}
          </div>
        {/snippet}
        {#if pickerOpen}
          <TilePicker
            items={pickerItems}
            label={$t("mosaic.picker.label")}
            placeholder={$t("mosaic.picker.search")}
            newLabel={$t("mosaic.picker.new")}
            onpick={(id, side, whole) => pickTile(id, side, whole)}
            onclose={closePicker}
          />
        {/if}
      </MosaicArea>
      {#snippet consoleStrip(group: string)}
        {@const layout = editorLayout}
        {@const mine = layout ? editorConsoles.filter((item) => layout.member[item.id] === group) : editorConsoles}
        {@const chosen = layout?.selected[group] ?? activeId}
        <!-- La fila de un grupo: carpetas como las del resultado (tabs.css),
             con lo propio de una consola: cambios sin guardar, renombrar, su
             menu y guardar o descartar al cerrar. -->
        <div
          class="result-tabs tab-strip console-strip"
          class:dimmed={editorGrouped && group !== layout?.focus}
          role="tablist"
          aria-label={$t("workspace.tabs.aria")}
        >
          <div
            class="result-tabs-scroll"
            use:glide={".result-tab.active"}
            use:tabScroll={`${chosen}|${mine.length}`}
            use:reorderable={{
              items: ".result-tab.closable",
              onmove: (from, to) => reorderGroupConsoles(group, from, to),
              detach: (tab, event, grab) => !!tab.dataset.consoleId && beginConsoleDrag(tab.dataset.consoleId, event, tab, grab),
            }}
          >
            {#each mine as item (item.id)}
              {@const dirty = isQueryConsoleDirty(item)}
              {@const own = profileFor(targetOf(item))}
              {@const title = consoleDisplayTitle(item.title, $t)}
              <div
                class="result-tab closable console-tab"
                class:active={item.id === chosen}
                class:dirty
                data-console-id={item.id}
                role="presentation"
                oncontextmenu={(event) => openTabMenu(event, item.id)}
                in:tabEnter
                out:tabExit
              >
                {#if renamingId === item.id}
                  <input
                    class="rename-input"
                    aria-label={$t("workspace.tabs.renameAria")}
                    bind:this={renameInput}
                    bind:value={renameValue}
                    onclick={(event) => event.stopPropagation()}
                    onkeydown={(event) => {
                      event.stopPropagation();
                      if (event.key === "Enter") endRename(true);
                      if (event.key === "Escape") endRename(false);
                    }}
                    onblur={() => finishRename(true)}
                  />
                {:else}
                  <button
                    type="button"
                    role="tab"
                    class="tab-select"
                    aria-selected={item.id === chosen}
                    onclick={() => activateQueryConsole(spaceId, item.id)}
                  >
                    {#if item.surface && item.id !== chosen && ($surfaces[item.id]?.busy || $surfaces[item.id]?.pending)}
                      <Loader size={12} label={$t("report.querying")} />
                    {:else if item.object}
                      <ObjectIcon kind={item.object.kind} size={15} />
                    {:else if own}
                      <span class="tab-engine" use:tooltip={own.name}>
                        <DriverLogo driver={own.driver} color={own.color} size={15} tile />
                      </span>
                    {:else}
                      <WorkIcon kind={item.filePath ? "file" : "console"} />
                    {/if}
                    <span
                      class="console-tab-title"
                      use:tooltip={item.object
                        ? { label: `${item.object.schema}.${title}`, note: own?.name }
                        : { label: item.filePath ?? title, whenCut: !item.filePath }}>{title}</span
                    >
                  </button>
                {/if}
                <button
                  type="button"
                  class="tab-close"
                  aria-label={$t(dirty ? "workspace.tabs.closeDirty" : "workspace.tabs.close", { title })}
                  use:tooltip={dirty
                    ? $t(item.object ? "source.unapplied" : item.filePath ? "workspace.tabs.unsavedFile" : "workspace.tabs.unsavedConsole", {
                        shortcut: shortcutKeys("save-query-console"),
                      })
                    : undefined}
                  onclick={(event) => closeConsole(event, item.id)}
                >
                  <span class="dirty-dot" aria-hidden="true"></span>
                  <X size={11} class="close-icon" aria-hidden="true" />
                </button>
              </div>
            {/each}
          </div>
          <AllTabsButton />
          <button
            type="button"
            class="new-console"
            use:tooltip={$t("workspace.tabs.newTitle", { shortcut: shortcutKeys("new-query-console") })}
            aria-label={$t("workspace.tabs.newAria")}
            onclick={() => newConsoleIn(group)}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        </div>
      {/snippet}
      {#snippet consoleBody(group: string)}
        {@const id = editorLayout?.selected[group] ?? activeId}
        {@const item = editorConsoles.find((candidate) => candidate.id === id)}
        {#if !item}
          {@render emptyEditor()}
        {:else if item.object}
          {#key item.id}
            {@const target = targetOf(item)}
            <ObjectSourceTab
              bind:this={sourceTabs[item.id]}
              {item}
              profile={profileFor(target)}
              explorer={openFor(target)?.explorer}
              tables={openFor(target)?.tables}
              connect={() => ensureConnected(item.id)}
              onopen={(object) => openSourceConsole(spaceId, object, target)}
              ondata={({ schema, name }) => openTableConsole(spaceId, schema, name, target)}
              ondefinition={(ref) => openDefinition(ref, target)}
              onconsole={(sql) => openReportSql(sql, target)}
            />
          {/key}
        {:else if item.surface}
          {@const surface = $surfaces[item.id]}
          {#if surface}
            {#key item.id}
              <ReportSurface {surface} saveKeys={shortcutKeys("save-query-console")} connection={profileFor(targetOf(item))?.name ?? ""} onsave={() => saveReport(item.id)} onrefer={referForAgent} onask={askAboutPiece} profile={engineOf(openFor(targetOf(item))?.explorer ?? null)} onexplain={(text) => insertForAgent(text) || void showAgent()} onopensql={(sql) => openReportSql(sql, targetOf(item))} />
            {/key}
          {/if}
        {:else if !item.textPending}
          <!-- Una consola grande cuyo texto todavia se lee del disco (al
               arrancar) no monta el editor hasta tenerlo. -->
          <div class="editor-host">
            <!-- Un bloque con clave por consola: al pasar a otra del grupo, el
                 editor que se va guarda su texto (al desmontarse) en SU
                 consola. Con `item` directo, el callback ya apuntaba a la
                 nueva y el texto terminaba en ella. -->
            {#each [item] as editing (editing.id)}
              {@const tileExecution = executionForConsole($queryConsoles, editing.id)}
              <SqlEditor
                bind:this={editors[editing.id]}
                value={editing.sql}
                explorer={explorerFor(openFor(targetOf(editing)), editing.id)}
                tables={openFor(targetOf(editing))?.tables}
                catalogState={catalogStateOf(openFor(targetOf(editing)))}
                onretrycatalog={() => void ensureConnected(editing.id)}
                onchange={(sql) => updateQueryConsoleSql(editing.id, sql)}
                onexecute={(sql) => {
                  // Ejecutar desde el editor (o el historial) muestra el
                  // resultado; una ejecucion que termina sola no saca de la
                  // terminal.
                  terminalActive = false;
                  void requestExecution(editing.id, sql);
                }}
                executing={tileExecution.isExecuting}
                result={tileExecution.result}
                destination={targetOf(editing)}
                onopentabledefinition={(ref) => openDefinition(ref, targetOf(editing))}
                onreset={(base, original) => void resetStatement(editing.id, base, original)}
              >
                {#snippet target()}
                  <TargetSelect console={editing} active={editing.id === activeId} />
                {/snippet}
              </SqlEditor>
            {/each}
          </div>

          {#if historyOpen && item.id === activeId}
            <QueryHistory
              entries={historyEntries}
              oninsert={insertFromHistory}
              onexecute={executeFromHistory}
              onclose={closeHistory}
            />
          {/if}
        {/if}
      {/snippet}
    </div>
    {#if liveExecution.pendingConfirmation && resultConsole}
      <!-- Cada confirmacion nueva abre su propio modal. -->
      {#key liveExecution.pendingConfirmation}
        <ExecutionGuard
          confirmations={liveExecution.pendingConfirmation.script?.confirmations ?? [liveExecution.pendingConfirmation.statement]}
          subject={liveExecution.pendingConfirmation.subject}
          statements={liveExecution.pendingConfirmation.script?.statements ?? [liveExecution.pendingConfirmation.sql]}
          profile={profileFor(profileOfResult(liveExecution.pendingConfirmation.connection)) ?? null}
          schema={openFor(profileOfResult(liveExecution.pendingConfirmation.connection))?.explorer?.defaultSchema ?? null}
          oncancel={() => cancelPendingExecution(resultConsole.id)}
          onconfirm={() => confirmPendingExecution(resultConsole.id)}
        />
      {/key}
    {/if}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="splitter panel-divider"
      role="separator"
      aria-orientation="horizontal"
      aria-valuenow={Math.round($editorFraction * 100)}
      aria-valuemin={15}
      aria-valuemax={85}
      tabindex="0"
      onpointerdown={startResize}
      onkeydown={onSplitterKeydown}
    ></div>
    {/if}
    <div
      class="result-region"
      class:sliding={panelSliding}
      class:leaving={terminalLeaving}
      class:card={!terminalActive && !(!reading && resultLayout)}
      bind:this={resultRegion}
      tabindex="-1"
      use:focusZoneAction={{
        zone: "results",
        focusDefault: (zone) =>
          focusIn(zone, `[data-tile-id="${CSS.escape(selectedTab)}"] [role="grid"]`) || focusIn(zone, '[role="grid"]') || focusSelf(zone),
      }}
    >
      <!-- El panel de la ventana: sin fila ni cuerpo propios, dibuja los
           grupos del resultado (resultTiles) y la terminal, que no se
           vuelve a montar. Sin consola SQL, solo su fila (Salida y Terminal). -->
      <ResultPane
        bind:this={resultPane}
        isExecuting={false}
        result={null}
        outputLog={resultConsole ? ($executionLog[resultConsole.id] ?? []) : []}
        consoleRunning={liveExecution.isExecuting}
        terminal={TerminalDock ? terminalDock : undefined}
        {terminalActive}
        tiles={panelId && !reading ? resultTiles : undefined}
        terminals={panelId && !reading ? undefined : { tabs: reading ? readingStrip : terminalStrip, add: terminalAdd, keys: terminalTabs.map((tab) => tab.key), select: selectTerminal }}
      />
      {#snippet resultTiles()}
        {#if resultLayout}
          {@const layout = resultLayout}
          <MosaicArea
            bind:this={resultMosaicArea}
            tree={layout.tree}
            focused={layout.focus}
            minSize={{ row: 320, column: 150 }}
            label={(group) => resultLabel(layout.selected[group] ?? OUTPUT_TAB)}
            onresize={(tree) => panelId && setLayout(panelId, { ...layout, tree })}
            onarrange={dropTabInNewGroup}
            onmerge={(target) => dropTabInGroup(target)}
            onfocus={focusGroup}
            stripHeight={GROUP_STRIP_PX}
          >
            {#snippet tile(group)}
              <div class="result-host">{@render resultGroup(group)}</div>
            {/snippet}
            {#if resultPickerOpen}
              <TilePicker
                items={resultPickerItems}
                label={$t("mosaic.picker.resultLabel")}
                placeholder={$t("mosaic.picker.resultSearch")}
                onpick={pickResultTile}
                onclose={closeResultPicker}
              />
            {/if}
          </MosaicArea>
        {/if}
      {/snippet}
      {#snippet resultGroup(group: string)}
        {#if panelId && resultLayout}
          {@const layout = resultLayout}
          {@const consoleId = panelId}
          {@const tab = layout.selected[group] ?? OUTPUT_TAB}
          {@const key = tab === OUTPUT_TAB ? consoleId : tab}
          {@const view = executionForConsole($queryConsoles, key)}
          {@const edit = editStateFor($resultEdits, key)}
          {@const live = $liveTabs[key]}
          <!-- Una tabla lleva su constructor de filtros; una de datos, sus
               pasos. Cada una es su propia consola. -->
          {@const own = gridConsoles.find((item) => item.id === key)}
          {@const table = own?.table}
          <ResultPane
            bind:this={resultGroups[group]}
            isExecuting={view.isExecuting}
            result={view.result}
            resultSql={view.resultSql}
            resultAt={view.resultAt}
            sourceLabel={labelForKey(key)}
            quoteString={engineOfResult(key)?.quoteString}
            from={view.result && (many || resultProfile(key)?.environment === "production") ? resultProfile(key) : undefined}
            columnCatalogInfo={columnInfoFor(key)}
            page={view.page}
            totalRows={view.totalRows}
            counting={view.counting}
            nextPageShortcut={shortcutKeys("next-result-page")}
            previousPageShortcut={shortcutKeys("previous-result-page")}
            onnavigate={(offset, pageSize) => void navigatePage(key, offset, pageSize)}
            sort={view.sort}
            onsort={(column, additive, direction) => void sortResult(key, column, additive, direction)}
            oncount={() => countTotalRows(key)}
            oncancelcount={() => executions.cancelCount(key)}
            editInfo={edit.info ?? null}
            editBlockedReason={edit.blockedReason ?? null}
            edits={edit.edits ?? EMPTY_EDITS}
            onedits={(edits, at) => commitResultEdits(key, edits, at)}
            lastEditStep={edit.history.at(-1) ?? null}
            onundo={() => undoResultEdit(key)}
            canRedo={edit.undone.length > 0}
            onredo={() => redoResultEdit(key)}
            onrestore={$restorable.has(key) ? () => void resultChanges.openRestore(key) : undefined}
            onreload={() => void reloadResult(key)}
            watching={$watchedResults[key] ?? null}
            production={resultProfile(key)?.environment === "production"}
            onwatch={(seconds) => resultWatch.start(key, resultProfile(key)?.environment === "production" ? Math.max(PRODUCTION_MIN_SECONDS, seconds) : seconds)}
            onstopwatch={() => resultWatch.stop(key)}
            outputLog={$executionLog[own?.id ?? consoleId] ?? []}
            consoleRunning={own ? view.isExecuting : liveExecution.isExecuting}
            oncancelquery={() => cancelExecution(own?.id ?? consoleId)}
            cancellingQuery={$cancelling[own?.id ?? consoleId] === true}
            tabs={resultTabs.filter((candidate) => layout.member[candidate.key] === group)}
            showOutputTab={!!resultConsole && layout.member[OUTPUT_TAB] === group}
            activeTab={tab}
            onselecttab={choosePanelTab}
            onreordertabs={(from, to) => reorderGroupTabs(group, from, to)}
            onclosetab={(closing) => void closeResultTab(closing)}
            columnFilters={view.columnFilters}
            onfilterchange={(filters) => void filterResult(key, filters)}
            loadColumnValues={(column) => executions.columnValues(key, column)}
            authorOf={authorNames(key)}
            onask={askAgent}
            ondetach={beginResultDrag}
            onexport={() => (exportFor = key)}
            onpin={() => pinCurrentResult(consoleId)}
            fileEncoding={resultConsole && !own && group === layout.focus ? fileEncoding(resultConsole) : null}
            onencodingchange={(encoding) => setQueryConsoleEncoding(consoleId, encoding)}
            onunpin={() => unpinTab(key)}
            onrepin={() => {
              const id = pinnedIdOf(key);
              if (id !== null) setResultPinned(consoleId, id, true);
            }}
            onpreview={() => void openChangesPreview(key)}
            onsubmit={() => void submitChanges(key)}
            onnotice={notifyError}
            tableView={!!own}
            filters={table ? tableFiltersBar : undefined}
            filterCount={table?.where ? table.conditions.filter((condition) => condition.column).length : 0}
            filterError={!!tableFilterError[key]}
            onprevious={own && live && live.at > 0 ? { label: live.steps[live.at - 1].label, run: () => void goToStep(key, live.at - 1) } : null}
            trail={live && (live.steps.length > 0 || live.mark || live.proposal || live.reading !== null) ? resultTrail : undefined}
            reading={(live?.reading ?? null) !== null}
            loading={live?.loading ?? false}
            markedRows={live?.mark?.rows ?? null}
            freshColumns={live?.change?.columns ?? null}
            compare={!!live?.proposal}
            tabCommands={group === layout.focus}
            terminals={group === cornerGroup(layout.tree, "right") ? { tabs: terminalStrip, add: terminalAdd, keys: terminalTabs.map((tab) => tab.key), select: selectTerminal } : undefined}
            dimmed={resultGrouped && group !== layout.focus}
          />
          {#snippet resultTrail()}{@render dataTrail(key, table?.name)}{/snippet}
          {#snippet tableFiltersBar()}
            {@const engine = engineOfResult(key)}
            {#if engine && table}
              <TableFilters
                filters={table}
                columns={filterColumns(table, tablesOfResult(key), view.result)}
                {engine}
                error={tableFilterError[key] ?? null}
                busy={view.isExecuting}
                onapply={(filters) => applyTableFilters(key, filters)}
                onclose={() => gridPane(key)?.closeFilters()}
              />
            {/if}
          {/snippet}
        {/if}
      {/snippet}
      {#snippet terminalStrip()}
        {#each terminalTabs as tab (tab.key)}
          <StripTab kind="terminal" label={tab.label} hint={tab.hint} onselect={() => selectTerminal(tab.key)} onclose={() => terminalView?.close(tab.key.slice(TERMINAL_KEY.length))} />
        {/each}
      {/snippet}
      {#snippet readingStrip()}
        {@render resultTabStrip()}
        {@render terminalStrip()}
      {/snippet}
      {#snippet terminalAdd()}
        <NewTerminalButton onnew={openSession} />
      {/snippet}
      {#snippet resultLead()}
        {#if resultConsole}<StripTab kind="output" label={$t("results.tab.output")} onselect={() => leaveTerminalTo(OUTPUT_TAB)} />{/if}
        {@render resultTabStrip()}
      {/snippet}
      {#snippet resultTabStrip()}
        {#each resultTabs as tab (tab.key)}
          <StripTab kind="result" label={tab.label} hint={tab.hint} onselect={() => leaveTerminalTo(tab.key)} onclose={() => void closeResultTab(tab.key)} />
        {/each}
      {/snippet}
      {#snippet terminalDock()}
        {#if TerminalDock}
          <TerminalDock
            bind:this={terminalView}
            visible={terminalActive}
            profileId={spaceId}
            onerror={notifyError}
            onback={closeTerminal}
            backKeys={shortcutKeys("toggle-terminal")}
            start={terminalStart}
            lead={panelId && (resultTabs.length > 0 || hasOutput) ? resultLead : undefined}
            leadKeys={panelId && (resultTabs.length > 0 || hasOutput) ? [...(resultConsole ? [OUTPUT_TAB] : []), ...resultTabs.map((tab) => tab.key)] : []}
            onlead={leaveTerminalTo}
            onsessions={(tabs) => (terminalTabs = tabs)}
          />
        {/if}
      {/snippet}
    </div>
  </section>
  {/if}
  </div>
  {#if AgentDock}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="agent-splitter panel-divider"
      class:hidden={!$agentPanelOpen}
      role="separator"
      aria-label={$t("agent.resize")}
      aria-orientation={agentSide === "bottom" ? "horizontal" : "vertical"}
      aria-valuenow={agentSize}
      aria-valuemin={agentSide === "bottom" ? AGENT_HEIGHT.min : AGENT_WIDTH.min}
      aria-valuemax={agentSide === "bottom" ? AGENT_HEIGHT.max : AGENT_WIDTH.max}
      tabindex="0"
      onpointerdown={startAgentResize}
      onkeydown={onAgentResizeKeydown}
    ></div>
    <div
      class="agent-card"
      data-focus-part="agent"
      class:hidden={!$agentPanelOpen}
      bind:this={agentCard}
      style:flex-basis={`${agentSize}px`}
      style:background={$editorPalette.background}
    >
      <AgentDock
        bind:this={agentView}
        visible={$agentPanelOpen}
        side={agentSide}
        profileId={spaceId}
        connection={agentConnection}
        onpick={pickAgent}
        onhide={hideAgent}
        onerror={notifyError}
      />
    </div>
  {/if}
</div>

{#if $agentPrompt}
  {@const prompt = $agentPrompt}
  {#key prompt}
    {#if prompt.kind === "write"}
      <AgentWriteDialog {prompt} profile={profileFor(prompt.request.connection ?? homeId) ?? null} />
    {:else}
      <AgentPermissionDialog {prompt} />
    {/if}
  {/key}
{/if}

{#if tableDefinitionRequest}
  <TableDefinitionModal
    dataSource={dataSourceLabel(tableDefinitionRequest.connection)}
    connection={tableDefinitionRequest.connection}
    schema={tableDefinitionRequest.schema}
    table={tableDefinitionRequest.table}
    onclose={() => (tableDefinitionRequest = null)}
  />
{/if}

{#if tabMenu}
  <ContextMenu
    x={tabMenu.x}
    y={tabMenu.y}
    items={tabMenuItems}
    onclose={() => (tabMenu = null)}
  />
{/if}

{#if parametersPrompt}
  {@const prompt = parametersPrompt}
  <ParametersDialog
    parameters={prompt.parameters}
    lexical={prompt.lexical}
    onconfirm={(values) => prompt.resolve(values)}
    oncancel={() => prompt.resolve(null)}
  />
{/if}

{#if $discardPrompt}
  {@const prompt = $discardPrompt}
  <ConfirmDialog
    icon={Undo2}
    title={$t("workspace.discard.title")}
    message={$t("workspace.discard.message")}
    confirmLabel={$t("common.discard")}
    onconfirm={() => prompt.resolve(true)}
    oncancel={() => prompt.resolve(false)}
  />
{/if}

{#if exportFor && exportSource}
  {@const consoleId = exportFor}
  <ExportDialog
    connection={exportSource.connection}
    console={exportSource.console}
    quoteString={exportSource.engine?.quoteString}
    source={exportSource.label}
    sql={exportSource.sql}
    sort={exportSource.sort}
    isolated={exportSource.isolated}
    columns={exportSource.result.columns}
    rows={exportSource.result.rows}
    tableName={exportSource.tableName}
    initialFormat={$copySettings.format === "tsv" ? "csv" : $copySettings.format}
    initialHeaders={true}
    onexported={(summary) => onExported(consoleId, summary)}
    oncopied={(count) =>
      notifySuccess(
        $t(count === 1 ? "workspace.notify.copiedOne" : "workspace.notify.copiedOther", {
          count: $numberFormat.format(count),
        }),
      )}
    onclose={() => (exportFor = null)}
  />
{/if}

{#if $preview}
  {@const current = $preview}
  {@const proposal = reviewed}
  {@const target = profileFor(profileOfResult(current.connection)) ?? null}
  <ChangesPreview
    statements={current.statements}
    changes={current.changes}
    profile={target}
    restore={current.restore}
    table={current.target.table}
    applying={$applyingChanges || current.dismiss === true}
    error={$applyError}
    dismiss={current.dismiss}
    {proposal}
    onapply={() => void submitChanges(current.consoleId, true)}
    onrevert={(kind, index) => void resultChanges.revert(kind, index)}
    ondiscard={() => {
      discardChanges(current.consoleId);
      resultChanges.closePreview();
    }}
    onclose={() => {
      // Antes de cerrar: sin vista previa, `current` ya es null.
      const { consoleId } = current;
      const toTerminal = !!proposal && terminalActive;
      resultChanges.closePreview();
      if (toTerminal) return void tick().then(() => terminalView?.focus());
      if (!savedAt) savedAt = { key: consoleId, ...lastEdited(consoleId) };
      void tick().then(focusSaved);
    }}
  />
{/if}

{#if $notice}
  {@const current = $notice}
  <div class="notice" class:success={current.kind === "success"} role="alert" transition:fly={{ y: 8, duration: 160 }}>
    {#if current.kind === "success"}
      <CircleCheck size={14} class="notice-icon" aria-hidden="true" />
    {:else}
      <TriangleAlert size={14} class="notice-icon" aria-hidden="true" />
    {/if}
    <span>{current.message}</span>
    {#if current.action}
      {@const action = current.action}
      <!-- La accion se toma antes de cerrar: sin aviso ya no hay de donde leerla. -->
      <button type="button" class="notice-action" onclick={() => { const { run } = action; dismissNotice(current.id); run(); }}>{action.label}</button>
    {/if}
    <button type="button" class="notice-close" aria-label={$t("workspace.notice.close")} onclick={() => dismissNotice(current.id)}>
      <X size={12} aria-hidden="true" />
    </button>
  </div>
{/if}

{#if $overwritePrompt}
  {@const prompt = $overwritePrompt}
  <ConfirmDialog
    tone="warning"
    icon={FileWarning}
    title={$t("workspace.overwrite.title", { name: prompt.name })}
    message={$t("workspace.overwrite.message")}
    confirmLabel={$t("workspace.overwrite.reload")}
    alternateLabel={$t("workspace.overwrite.confirm")}
    onconfirm={() => prompt.resolve("reload")}
    onalternate={() => prompt.resolve("overwrite")}
    oncancel={() => prompt.resolve("cancel")}
  />
{/if}

{#if $pendingClose}
  {@const closing = $pendingClose}
  {@const isObject = consoles.some((item) => item.id === closing.id && item.object)}
  {@const lost = [
    closing.text && $t(isObject ? "source.close.message" : "workspace.close.message"),
    closing.edits && $t(closing.text ? "workspace.close.edits" : "connections.remove.pending"),
    closing.rollback && $t("connections.rollback.message"),
  ]
    .filter(Boolean)
    .join(" ")}
  {#if closing.text && !isObject}
    <ConfirmDialog
      tone="accent"
      icon={Save}
      title={$t("workspace.close.title", { title: closing.title })}
      message={lost}
      confirmLabel={$t("common.save")}
      alternateLabel={$t("workspace.close.without")}
      onconfirm={() => void files.saveAndClose()}
      onalternate={files.discardAndClose}
      oncancel={files.cancelClose}
    />
  {:else}
    <ConfirmDialog
      tone={closing.text || closing.edits ? "danger" : "warning"}
      title={closing.text ? $t("source.closeAsk", { name: closing.title }) : $t("connections.rollback.title", { title: closing.title })}
      message={lost}
      confirmLabel={$t(closing.text ? "source.close" : "common.close")}
      onconfirm={files.discardAndClose}
      oncancel={files.cancelClose}
    />
  {/if}
{/if}

<style>
  /* Al conectar, la mesa de trabajo aparece en vez de saltar. Solo opacidad:
     adentro hay piezas fijas que un desplazamiento descolocaria. */
  .workspace {
    animation: workspace-in var(--duration-move) var(--ease-out);
  }

  @keyframes workspace-in {
    from {
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .workspace {
      animation: none;
    }
  }

  .workspace {
    display: flex;
    min-height: 0;
    height: 100%;
  }

  .workspace[data-agent-side="bottom"] {
    flex-direction: column;
  }

  .workspace-main {
    display: flex;
    min-width: 0;
    min-height: 0;
    flex: 1;
    flex-direction: column;
  }

  /* El orden es de CSS: mover el panel no vuelve a montar su terminal. */
  .agent-card {
    min-width: 0;
    max-width: 60%;
    min-height: 0;
    flex: 0 0 auto;
    overflow: hidden;
    border-radius: var(--card-radius);
  }

  [data-agent-side="bottom"] > .agent-card {
    max-width: none;
    /* En una ventana baja la grilla conserva filas y su pie. */
    max-height: max(7rem, min(60%, 100% - 24rem));
  }

  [data-agent-side="left"] > .agent-card {
    order: -2;
  }

  [data-agent-side="left"] > .agent-splitter {
    order: -1;
  }

  .agent-splitter {
    position: relative;
    z-index: 2;
    flex: 0 0 var(--frame-gap);
    outline: none;
    cursor: col-resize;
    touch-action: none;
  }

  [data-agent-side="bottom"] > .agent-splitter {
    cursor: row-resize;
  }


  .agent-card.hidden,
  .agent-splitter.hidden {
    display: none;
  }

  /* La fila de cada grupo del editor: las carpetas de tabs.css, con lo
     propio de una consola. El + queda fijo a la derecha de sus pestañas. */
  .console-strip {
    flex-shrink: 0;
  }

  .new-console {
    display: inline-flex;
    flex-shrink: 0;
    align-self: center;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    margin-left: var(--space-1);
    padding: 0;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transition:
      background-color var(--duration-fast) ease,
      color var(--duration-fast) ease;
  }

  .new-console:hover {
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
    color: var(--text-primary);
  }

  .new-console:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .console-tab-title {
    white-space: nowrap;
  }


  /* La bolita de "sin guardar" y la X ocupan el mismo lugar del boton de
     cierre, asi la pestaña no cambia de ancho al alternar. Con cambios
     pendientes se ve la bolita; al pasar el mouse por la pestaña (o enfocar
     el boton) se cambia por la X, como en los editores de codigo. */
  .console-tab .tab-close {
    position: relative;
  }

  .dirty-dot {
    position: absolute;
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent);
    opacity: 0;
    transform: scale(0.4);
    transition:
      opacity 140ms ease,
      transform 180ms cubic-bezier(0.2, 0.9, 0.3, 1.3);
  }

  .console-tab .tab-close :global(.close-icon) {
    transition: opacity 120ms ease;
  }

  .console-tab.dirty .dirty-dot {
    opacity: 1;
    transform: scale(1);
  }

  .console-tab.dirty .tab-close :global(.close-icon) {
    opacity: 0;
  }

  .console-tab.dirty:hover .dirty-dot,
  .console-tab.dirty .tab-close:focus-visible .dirty-dot {
    opacity: 0;
    transform: scale(0.4);
  }

  .console-tab.dirty:hover .tab-close :global(.close-icon),
  .console-tab.dirty .tab-close:focus-visible :global(.close-icon) {
    opacity: 1;
  }

  @media (prefers-reduced-motion: reduce) {
    .dirty-dot,
    .console-tab .tab-close :global(.close-icon) {
      transition: none;
    }
  }

  .rename-input {
    width: 7rem;
    min-width: 0;
    padding: 2px var(--space-1);
    border: 1px solid var(--focus-ring);
    border-radius: calc(var(--radius-sm) - 2px);
    outline: none;
    background: var(--surface);
    color: var(--text-primary);
    font: inherit;
  }

  /* Un grupo: su fila y debajo la consola elegida. */
  .editor-group {
    position: relative;
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
  }

  /* Sin pestañas abiertas: accesos directos centrados, al estilo de la
     pantalla vacia de un editor. */
  .workspace-empty {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-5);
    border-radius: var(--card-radius);
    background: var(--surface-content);
    user-select: none;
  }

  .workspace-empty :global(.workspace-empty-icon) {
    color: color-mix(in srgb, var(--text-secondary) 55%, transparent);
  }

  .workspace-empty-actions {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 15rem;
  }

  .workspace-empty-actions button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-5);
    padding: var(--space-2) var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
    transition:
      background-color var(--duration-fast) ease,
      color var(--duration-fast) ease;
  }

  .workspace-empty-actions button:hover {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .workspace-empty-actions button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .workspace-empty-actions kbd {
    color: color-mix(in srgb, var(--text-secondary) 75%, transparent);
    font: inherit;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }

  .workspace-body {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    overflow: hidden;
  }

  .editor-pane {
    position: relative;
    display: flex;
    min-height: 0;
    flex-direction: column;
    flex-shrink: 0;
    overflow: hidden;
  }

  .editor-host {
    position: relative;
    min-height: 0;
    flex: 1;
  }

  /* El panel de una pestaña dentro de su mosaico, debajo de la barra. */
  .result-host {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
  }




  /* Una franja de 6px para agarrar comodo con el mouse, pero solo pinta una
     linea de 1px centrada adentro (no un bloque con borde arriba y abajo:
     dos lineas a 4px de distancia se leen como una "linea doblada", no
     como una barra). El resto de la franja es hit-area invisible. */
  .workspace-body.idle {
    display: none;
  }

  /* Encima de sus vecinos, sin ocupar alto: la linea queda justo en el
     borde y no deja franjas a los lados (con la franja de pestañas debajo se
     veia doble). */
  .splitter {
    position: relative;
    z-index: 2;
    flex-shrink: 0;
    height: var(--frame-gap);
    background: transparent;
    cursor: row-resize;
    touch-action: none;
  }


  .result-region {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    overflow: hidden;
  }

  /* Con el agente debajo, quien cede alto es el editor: a los resultados les
     quedan la barra, unas filas y el pie. */
  [data-agent-side="bottom"] .workspace-body:not(.reading) > .editor-pane {
    flex-shrink: 1;
  }

  [data-agent-side="bottom"] .workspace-body:not(.reading) > .result-region:not(.sliding, .leaving) {
    min-height: 16rem;
  }

  /* Sin grupos (una tabla o un reporte arriba), la tarjeta es el panel. */
  .result-region.card {
    border-radius: var(--card-radius);
    background: var(--surface-content);
  }

  /* Mientras se desliza (panelSlide), su contenido conserva el alto. */
  .result-region.sliding > :global(.result-pane) {
    height: var(--panel-height);
    flex: none;
  }

  .result-region.leaving :global(.terminal-view.hidden) {
    display: flex;
    pointer-events: none;
    animation: terminal-leave var(--duration-move) ease-out both;
  }

  @keyframes terminal-leave {
    to {
      opacity: 0;
    }
  }

  .reading .splitter {
    display: none;
  }

  /* Plegado es el pie de la tarjeta de arriba: mismo fondo, sin hueco y con
     una linea fina. Sube por detras de ella para llenar sus esquinas. */
  .reading .editor-pane {
    z-index: 1;
  }

  .reading .result-region {
    position: relative;
    box-sizing: border-box;
    margin-top: calc(var(--card-radius) * -1);
    padding-top: var(--card-radius);
    border-radius: 0 0 var(--card-radius) var(--card-radius);
    background: var(--surface-content);
  }

  .reading .result-region::before {
    content: "";
    position: absolute;
    z-index: 1;
    top: var(--card-radius);
    right: var(--space-4);
    left: var(--space-4);
    height: 1px;
    background: var(--grid-line);
  }

  .reading .result-region :global(.pane-view) {
    visibility: hidden;
  }

  /* Enfocada entera (sin grid), con el contorno por dentro: lo de afuera se recorta. */
  .result-region:focus {
    outline: none;
  }

  .result-region:focus-visible {
    outline: 1px solid var(--focus-ring);
    outline-offset: -1px;
  }

  .notice {
    position: fixed;
    right: var(--space-4);
    bottom: var(--space-4);
    z-index: 1000;
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    max-width: min(26rem, calc(100vw - 2rem));
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
    box-sizing: border-box;
    border: 1px solid color-mix(in srgb, var(--danger) 35%, var(--border));
    border-radius: var(--radius-md);
    background: var(--surface-elevated);
    box-shadow: var(--shadow-elevated);
    color: var(--text-primary);
    font-size: 0.8125rem;
    line-height: 1.4;
  }

  .notice :global(.notice-icon) {
    flex-shrink: 0;
    margin-top: 2px;
    color: var(--danger);
  }

  .notice.success {
    border-color: color-mix(in srgb, var(--success) 35%, var(--border));
  }

  .notice.success :global(.notice-icon) {
    color: var(--success);
  }

  .notice span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .notice-action {
    flex: none;
    padding: 2px var(--space-2);
    border: 0;
    border-radius: 6px;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 500;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .notice-close {
    display: inline-flex;
    flex-shrink: 0;
    padding: 2px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .notice-close:hover {
    background: var(--surface);
    color: var(--text-primary);
  }
</style>
