<script lang="ts">
  import {
    connectionIdOf,
    refreshCatalog,
  } from "$lib/stores/connection";
  import { consoleOfKey, removePinnedTab } from "$lib/stores/pinnedResults";
  import { clearQueryResult } from "$lib/stores/queryConsoles";
  import { editStateFor, resultEdits } from "$lib/stores/resultEdits";
  import { pendingCount } from "$lib/results/resultEditing";
  import { pinnedIdOf } from "$lib/workspace/resultTabs";
  import { get } from "svelte/store";
  import AgentLogo from "$lib/components/AgentLogo.svelte";
  import { tooltip } from "$lib/tooltip";
  import { onMount, onDestroy, tick, untrack } from "svelte";
  import { pointerDrag } from "$lib/pointerDrag";
  import { onePerFrame } from "$lib/onePerFrame";
  import { installMenuKey } from "$lib/menuKey";
  import { focusZone, focusZoneAction, installFocusZones, zoneOf, setSidebarRevealer } from "$lib/focusZones";
  import { registerCommands, runCommand } from "$lib/workspace/commands";
  import { AGENT_NAMES } from "$lib/agent/bridge";
  import { agentActivity, agentPanelOpen, agentQuestion } from "$lib/stores/agentPanel";
  import { installKeybindings } from "$lib/keybindings";
  import { installNumpadFix } from "$lib/numpadKeys";
  import type { Snippet } from "svelte";
  import { connectionTone } from "$lib/connections/connectionTone";
  import { effectiveScheme, initThemeEffects } from "$lib/theming/theme";
  import "$lib/styles/tokens.css";
  import "$lib/styles/buttons.css";
  import "$lib/styles/controls.css";
  import "$lib/styles/start.css";
  import "$lib/styles/tabs.css";
  import "$lib/styles/native.css";
  import "$lib/styles/alert-dialog.css";
  import "$lib/styles/review-dialog.css";
  import "$lib/styles/side-tree.css";
  import "$lib/styles/print.css";
  import "$lib/styles/syntax.css";
  import "$lib/styles/tooltip.css";
  import "$lib/styles/scrollbars.css";
  import { installScrollbars } from "$lib/scrollbars";
  import { installMiddleClickGuard } from "$lib/middleClick";
  import {
    activeProfile,
    connection,
    connectToProfile,
    disconnect,
    engineOf,
    openConnection,
    pendingEdit,
    reloadExplorer,
    removeConnection,
    setVisibleSchemas,
    spaceConnections,
    switchDatabase,
    targetProfileId,
  } from "$lib/stores/connection";
  import { consoleInTransaction } from "$lib/queryExecution";
  import { connectionProfiles, type ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { addMenu, finder } from "$lib/stores/connectionFlow";
  import { followSpace, windowSpace } from "$lib/stores/spaces";
  import SpaceSwitcher from "$lib/components/SpaceSwitcher.svelte";
  import { shortcuts } from "$lib/stores/shortcuts";
  import {
    DEFAULT_SIDEBAR_WIDTH,
    MAX_SIDEBAR_WIDTH,
    MIN_SIDEBAR_WIDTH,
    clampSidebarWidth,
    releaseSidebarDrag,
    sidebarCollapsed,
    sidebarWidth,
  } from "$lib/stores/sidebarLayout";
  import { registerShellControls } from "$lib/shellControls";
  import { closeSettings, openSettings, settingsPanel } from "$lib/stores/settingsPanel";
  import { initLocaleEffects, t } from "$lib/i18n";
  import { checkOnStartup, newerRelease } from "$lib/stores/updates";
  import { getAllWindows, getCurrentWindow } from "@tauri-apps/api/window";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import { backendText } from "$lib/backend";
  import { applyAction, reviewAction, takenNames, type ActionKind, type ActionPlan, type ObjectTarget } from "$lib/objectActions/objectActions";
  import { releaseSession } from "$lib/workspace/consoleTarget";
  import { sources } from "$lib/objectSource/sources";
  import { renamePinnedTable } from "$lib/stores/pinnedTables";
  import { exitRequest, requestExit } from "$lib/stores/resultEdits";
  import WindowResizeEdges from "$lib/components/WindowResizeEdges.svelte";
  import {
    Minus,
    Settings,
    Square,
    X,
    Bot,
  } from "@lucide/svelte";
  import ShortcutSheet from "$lib/components/ShortcutSheet.svelte";
  import { setLucideProps } from "@lucide/svelte";
  import { ICON_STROKE } from "$lib/iconStroke";
  import RowlyMark from "$lib/components/RowlyMark.svelte";
  import AppMenu from "$lib/components/AppMenu.svelte";
  import { answerSpaceFocus, openNewWindow, openSpaceWindow } from "$lib/connectionWindow";
  import { openUrl } from "@tauri-apps/plugin-opener";
  import ObjectFinder from "$lib/components/ObjectFinder.svelte";
  import type { ObjectRef } from "$lib/types";
  import SchemaTree from "$lib/components/SchemaTree.svelte";
  import { holderOf, isRoutine, objectKey, sourceOf, type FoundObject } from "$lib/objectFinder/search";
  import { rememberObject } from "$lib/stores/recentObjects";
  import FileTree from "$lib/components/FileTree.svelte";
  import SavedReports from "$lib/components/report/SavedReports.svelte";
  import { installDialogMotion } from "$lib/dialogMotion";
  import { closeQueryConsole, createQueryConsole, followRenamed, tablesChanged, tableTabs, flushConsolePersistence, flushConsoleTexts, flushDiskTexts, hasUnappliedSource, openSourceConsole, openTableConsole, focusWanted, queryConsoles, targetOf, updateQueryConsoleSql, setOwnSpace, dropQueryConsoleTarget } from "$lib/stores/queryConsoles";
  import { forgetResultEdits } from "$lib/stores/resultEdits";
  import { flushQueryHistory } from "$lib/stores/queryHistory";
  import { openSqlFileWithDialog, pickSqlFolder } from "$lib/sqlFiles";
  import { MIN_FILE_PANEL_HEIGHT, setFilePanelCollapsed, setFilePanelHeight, setSqlFolder, sqlFolders } from "$lib/stores/sqlFolders";
  import { notifyError, notifySuccess } from "$lib/stores/notifications";

  let cleanupThemeEffects: (() => void) | undefined;
  let cleanupLocaleEffects: (() => void) | undefined;

  // Hoja de atajos (Ctrl+?): al cerrarla con Esc, el foco vuelve a donde
  // estaba.
  let sheetOpen = $state(false);
  let focusBeforeSheet: HTMLElement | null = null;

  function toggleShortcutSheet() {
    if (sheetOpen) {
      closeShortcutSheet(true);
      return;
    }
    focusBeforeSheet = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheetOpen = true;
  }

  function closeShortcutSheet(restoreFocus: boolean) {
    sheetOpen = false;
    if (restoreFocus) focusBeforeSheet?.focus({ preventScroll: true });
    focusBeforeSheet = null;
  }

  function customizeShortcuts() {
    closeShortcutSheet(false);
    openSettings("shortcuts");
  }
  let refreshingTables = $state(false);
  let sidebar = $state<HTMLElement>();
  // Ancho en vivo mientras se arrastra el borde del sidebar; null fuera del
  // arrastre. Puede bajar de MIN_SIDEBAR_WIDTH (hasta 0) para que el panel
  // siga al mouse; al soltar, releaseSidebarDrag() decide si queda o cierra.
  let dragWidth = $state<number | null>(null);
  const liveSidebarWidth = $derived(dragWidth ?? $sidebarWidth);
  const toggleSidebarKeys = $derived($shortcuts.find((shortcut) => shortcut.id === "toggle-sidebar")?.keys ?? "");
  // Las raices del explorador, en el orden en que entraron al espacio.
  const roots = $derived(
    $spaceConnections.flatMap(({ profileId, explorer, connecting, error, loading }) => {
      const profile = $connectionProfiles.find((candidate) => candidate.id === profileId);
      return profile ? [{ profile, explorer, connecting, error, loading }] : [];
    }),
  );
  let { children }: { children: Snippet } = $props();

  // El trazo de todos los iconos, en px de pantalla (iconOptics.ts).
  setLucideProps({ strokeWidth: ICON_STROKE, absoluteStrokeWidth: true });

  // --- Panel de archivos (parte inferior del sidebar) -------------------
  // La conexion principal de la ventana y su espacio, que la del propio
  // perfil comparte con ella.
  const homeId = $derived($connection.profileId ?? "default");
  const spaceId = $derived($windowSpace ?? "default");
  // Sus conexiones se restauran y se guardan mientras la ventana este abierta.
  $effect(() => {
    const id = $windowSpace;
    const home = $connection.profileId;
    untrack(() => setOwnSpace(id));
    if (id && home) return untrack(() => followSpace(id, home));
  });
  // Otra ventana pide este espacio: se enfoca en vez de abrirlo dos veces.
  onMount(() => {
    const stop = answerSpaceFocus(() => get(windowSpace));
    return () => void stop.then((unlisten) => unlisten());
  });
  const sqlFolder = $derived($sqlFolders.folderByProfile[spaceId] ?? null);
  let sidebarContent = $state<HTMLElement>();
  // Alto en vivo mientras se arrastra el divisor; null fuera del arrastre.
  let dragFilePanelHeight = $state<number | null>(null);
  // El arbol de la base conserva siempre al menos este alto.
  const MIN_SCHEMA_PANE_HEIGHT = 120;

  function clampFilePanelHeight(height: number): number {
    const available = (sidebarContent?.clientHeight ?? 0) - MIN_SCHEMA_PANE_HEIGHT;
    return Math.max(MIN_FILE_PANEL_HEIGHT, Math.min(height, Math.max(MIN_FILE_PANEL_HEIGHT, available)));
  }

  function startFilePanelResize(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = clampFilePanelHeight($sqlFolders.panelHeight);
    dragFilePanelHeight = startHeight;
    const live = onePerFrame((height: number) => (dragFilePanelHeight = height));

    pointerDrag(event, {
      move: (moveEvent) => live.set(clampFilePanelHeight(startHeight - (moveEvent.clientY - startY))),
      end: () => {
        live.flush();
        if (dragFilePanelHeight !== null) setFilePanelHeight(dragFilePanelHeight);
        dragFilePanelHeight = null;
      },
    });
  }

  function onFilePanelHandleKeydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 40 : 10;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const delta = event.key === "ArrowUp" ? step : -step;
      setFilePanelHeight(clampFilePanelHeight($sqlFolders.panelHeight + delta));
    }
  }

  async function handleOpenFolder() {
    try {
      const picked = await pickSqlFolder();
      if (picked) setSqlFolder(spaceId, picked);
    } catch (error) {
      notifyError(error);
    }
  }
  const appWindow = getCurrentWindow();
  const ISSUES_URL = "https://github.com/anderson-andres-dev/rowly-db/issues";
  let menuOpen = $state(false);

  // Cada ventana pasa por su propio aviso de cambios sin aplicar; esta, al
  // final, para que las demas alcancen a recibir el pedido.
  async function quit() {
    const windows = await getAllWindows();
    for (const other of windows) if (other.label !== appWindow.label) await other.close();
    await appWindow.close();
  }

  // Lo que solo aplica con una conexion abierta: sin ella, el menu lo apaga.
  $effect(() => {
    if (!$connection.connected || $connection.connecting) return;
    return registerCommands("global", {
      "toggle-sidebar": toggleSidebar,
      "open-sql-folder": () => void handleOpenFolder(),
      "find-object": () => void (finding = ""),
      // El panel plegado se despliega; sin carpeta, se elige una.
      // Otra vez, con el foco ya ahi, lo oculta.
      "focus-explorer": () => {
        if ($sidebarCollapsed || zoneOf(document.activeElement) !== "explorer") return void focusZone("explorer");
        toggleSidebar();
      },
      "focus-files": () => {
        if (!sqlFolder) return void handleOpenFolder();
        setFilePanelCollapsed(false);
        void tick().then(() => focusZone("files"));
      },
    });
  });

  // Cierra cuando los textos grandes estan en el disco. Si no se pudo, avisa y
  // se queda: se puede guardar en otro lado. Volver a cerrar ya cierra, salvo
  // que se haya escrito algo mas: de eso no se aviso.
  let warnedAbout: unknown = null;
  async function leaveWindow() {
    for (;;) {
      flushConsoleTexts();
      const kept = flushConsolePersistence();
      const writing = flushDiskTexts();
      if (kept && !writing) break;
      const late = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000));
      if (kept && (await Promise.race([writing, late]))) continue;
      if (warnedAbout === $queryConsoles.consoles) break;
      warnedAbout = $queryConsoles.consoles;
      return notifyError($t("workspace.persistFailed"));
    }
    // destroy no vuelve a pedir el cierre.
    await appWindow.destroy();
  }

  // Pasa por aqui todo cierre: el boton de la app y el del sistema. Lo que se
  // guarda con retraso (consolas, textos grandes, historial) sale antes, sin
  // depender de que el webview dispare pagehide. Las ediciones del grid no se
  // guardan: si hay pendientes, se pregunta.
  onMount(() => {
    const unlisten = appWindow.onCloseRequested((event) => {
      flushConsoleTexts();
      const kept = flushConsolePersistence();
      flushQueryHistory();
      let leave = false;
      requestExit(() => (leave = true));
      if (leave && kept && !flushDiskTexts()) return;
      event.preventDefault();
      if (leave) void leaveWindow();
      // Al descartar lo pendiente de la grilla.
      else exitRequest.set(() => void leaveWindow());
    });
    return () => void unlisten.then((stop) => stop());
  });

  const shownProfileId = $derived($targetProfileId ?? homeId);
  const profileOf = (id: string) => $connectionProfiles.find((candidate) => candidate.id === id);

  // Lo que hace el explorador con una conexion, de a una cosa por vez.
  async function whileRefreshing(id: string, run: (profile: ConnectionProfile) => ReturnType<typeof connectToProfile>) {
    const profile = profileOf(id);
    if (!profile || refreshingTables) return;
    refreshingTables = true;
    try {
      const result = await run(profile);
      if (!result.ok) pendingEdit.set({ profile, error: result.reason === "connect-failed" ? result.error : null });
    } catch (error) {
      notifyError(error);
    } finally {
      refreshingTables = false;
    }
  }

  const handleRefreshTables = () => whileRefreshing(shownProfileId, reloadExplorer);

  // Otra base en el explorador (#105), para un perfil sin base fija. Es otra
  // conexion: las sesiones de sus consolas se sueltan.
  async function askDatabase(id: string, database: string) {
    if (await rollsBack(consolesOn(id))) leaving = { action: "database", id, name: database, rollback: true, pending: false };
    else changeDatabase(id, database);
  }

  const changeDatabase = (id: string, database: string) =>
    void whileRefreshing(id, (profile) => switchDatabase(profile, database));

  // Abrir una raiz: si no responde, el error se queda en ella y el resto del
  // espacio sigue. Solo una sin contraseña guardada abre el formulario.
  async function openRoot(id: string) {
    const profile = profileOf(id);
    if (!profile) return;
    const result = await connectToProfile(profile);
    if (!result.ok && result.reason === "no-password") pendingEdit.set({ profile, error: null });
  }

  // Las pestañas de este espacio cuyo resultado dio esa conexion.
  function resultKeys(id: string): string[] {
    const open = connectionIdOf(id);
    if (open === null) return [];
    const own = new Set($queryConsoles.consoles.filter((item) => item.profileId === spaceId).map((item) => item.id));
    return Object.entries($queryConsoles.executionByConsole)
      .filter(([key, execution]) => execution.connection === open && own.has(consoleOfKey(key)))
      .map(([key]) => key);
  }

  function removeFromSpace(id: string) {
    // Sin la conexion, sus filas quedarian en pantalla sin decir de donde son.
    for (const key of resultKeys(id)) {
      const pin = pinnedIdOf(key);
      clearQueryResult(key);
      forgetResultEdits(key);
      if (pin !== null) removePinnedTab(consoleOfKey(key), pin);
    }
    for (const table of dropQueryConsoleTarget(spaceId, id)) forgetResultEdits(table);
    removeConnection(id);
  }

  // Desconectar, quitar o cambiar de base avisa antes de revertir una
  // transaccion abierta. `name`: la conexion o, al cambiar, la base nueva.
  let leaving = $state<{ action: "disconnect" | "remove" | "database"; id: string; name: string; rollback: boolean; pending: boolean } | null>(null);

  const consolesOn = (id: string) => $queryConsoles.consoles.filter((item) => item.profileId === spaceId && targetOf(item) === id);
  const rollsBack = async (consoles: { id: string }[]) => (await Promise.all(consoles.map((item) => consoleInTransaction(item.id)))).includes(true);

  async function askLeave(id: string, remove: boolean) {
    const consoles = consolesOn(id);
    const rollback = await rollsBack(consoles);
    if (remove) flushConsoleTexts();
    const pending = remove && (hasUnappliedSource(id) || resultKeys(id).some((key) => pendingCount(editStateFor($resultEdits, key).edits) > 0));
    if (!rollback && !pending) return remove ? removeFromSpace(id) : disconnect(id);
    leaving = { action: remove ? "remove" : "disconnect", id, name: profileOf(id)?.name ?? "", rollback, pending };
  }

  // Buscar con el sidebar como zona activa (foco o ultimo clic, nunca el
  // mouse encima; focusZones.ts): lleva al filtro del explorador; si ya se
  // esta en el filtro, lo deja (toggle). En el editor y en el grid lo
  // resuelve el Workspace (su propia barra de busqueda).
  function findInSidebar(): boolean {
    const filterInput = sidebar?.querySelector<HTMLInputElement>(".filter input");
    if (!filterInput) return false;
    if (document.activeElement === filterInput) {
      filterInput.blur();
    } else {
      filterInput.focus();
      filterInput.select();
    }
    return true;
  }

  // Al llegar con el teclado a una zona del sidebar sin foco previo: la
  // primera fila del arbol, no los botones de la cabecera.
  function focusFirstTreeRow(zone: HTMLElement): boolean {
    const row = zone.querySelector<HTMLElement>('[role="tree"] .row');
    row?.focus({ preventScroll: true });
    return !!row;
  }

  // La primera vez en el explorador: la primera tabla, no la fila de la
  // conexion (que solo pliega todo).
  function focusFirstTable(zone: HTMLElement): boolean {
    const row = zone.querySelector<HTMLElement>('[role="tree"] .row-wrap.relation > .row');
    if (!row) return focusFirstTreeRow(zone);
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
    return true;
  }


  // --- Buscar un objeto en toda la conexion ----------------------------------
  // Lo escrito al abrirlo; null: cerrado.
  let finding = $state<string | null>(null);
  let defining = $state<{ target: string; schema: string; table: string } | null>(null);

  const openTable = (target: string, schema: string, name: string) => {
    rememberObject(target, objectKey({ kind: "table", schema, name, arguments: "" }));
    return openTableConsole(spaceId, schema, name, target);
  };

  function viewSource(target: string, object: ObjectRef) {
    if (object.kind !== "trigger") rememberObject(target, objectKey({ ...object, kind: object.kind }));
    return openSourceConsole(spaceId, object, target);
  }

  // Lo de un schema que no se ve tambien se edita y se completa: pasa a verse.
  async function showSchema(target: string, schema: string) {
    const shown = openConnection(target)?.explorer?.schemas.map((item) => item.schema) ?? [];
    if (!shown.includes(schema)) await setVisibleSchemas([...shown, schema], target);
  }

  function openFound(found: FoundObject) {
    const source = isRoutine(found) ? sourceOf(found) : null;
    if (source) return focusWanted.set({ id: viewSource(found.profileId, source), column: null });
    const { profileId, schema, name } = holderOf(found);
    focusWanted.set({ id: openTable(profileId, schema, name), column: found.owner ? found.name : null });
    void showSchema(profileId, schema).catch(notifyError);
  }

  function codeOfFound(found: FoundObject) {
    const source = sourceOf(found);
    if (source) focusWanted.set({ id: viewSource(found.profileId, source), column: null });
    else defining = { target: found.profileId, schema: found.schema, table: found.name };
  }

  async function revealFound(found: FoundObject) {
    const { profileId, kind, schema, name, arguments: args } = holderOf(found);
    $sidebarCollapsed = false;
    try {
      await showSchema(profileId, schema);
      await schemaTree?.show(profileId, { kind: kind as ObjectTarget["kind"], schema, name, arguments: args, table: "" });
    } catch (error) {
      notifyError(error);
    }
  }

  // La tabla que se esta diseñando (`table`: la que se modifica) y donde.
  let designing = $state<{ target: string; schema: string; table?: string } | null>(null);

  function tableApplied(target: string, table: string, existing: boolean) {
    designing = null;
    notifySuccess($t(existing ? "tableDesign.altered" : "tableDesign.created", { table }));
    void refreshCatalog(target).catch(notifyError);
  }

  // --- Renombrar, duplicar, vaciar y eliminar desde el explorador ------------
  let schemaTree = $state<ReturnType<typeof SchemaTree>>();
  let acting = $state<{ target: string; object: ObjectTarget; kind: ActionKind; to: string; unsaved: boolean; reviewed: ActionPlan | null; problem: string; done: (plan: ActionPlan, name: string, warning: string) => void } | null>(null);

  // Una rutina puede llamarse igual que una tabla.
  const dataTabs = (target: string, { kind, schema, name }: ObjectTarget) =>
    kind === "table" || kind === "view" || kind === "materializedView" ? tableTabs(target, schema, name) : [];

  // Un nombre nuevo que no rompe ni pierde nada se aplica sin preguntar. Los
  // cambios sin guardar de sus filas se dicen en el mismo aviso.
  async function objectAction(target: string, object: ObjectTarget, kind: ActionKind, to = ""): Promise<void> {
    const unsaved = kind !== "duplicate" && dataTabs(target, object).some((item) => resultEditsOf(item.id) > 0);
    const ask = (reviewed: ActionPlan | null = null, problem = "") => void (acting = { target, object, kind, to, unsaved, reviewed, problem, done: (plan, name, warning) => void actionApplied(target, object, kind, plan, name, warning) });
    if (kind !== "rename") return ask();
    let plan: ActionPlan | null = null;
    try {
      const connection = connectionIdOf(target);
      const action = { action: kind, to } as const;
      plan = await reviewAction(connection, object, action);
      if (profileOf(target)?.environment === "production" || plan.breaks.length > 0 || unsaved) return ask(plan);
      const outcome = await applyAction(connection, object, action, plan.statements);
      if (outcome.status === "changed") ask(outcome.plan);
      else if (outcome.status === "failed") ask(plan, outcome.unsure ? $t("actions.unsure") : backendText(outcome.message));
      else await actionApplied(target, object, kind, plan, to, outcome.warning === null ? "" : backendText(outcome.warning));
    } catch (error) {
      ask(plan, backendText(error));
    }
  }

  async function actionApplied(target: string, object: ObjectTarget, kind: ActionKind, plan: ActionPlan, name: string, warning: string) {
    const refresh = () => refreshCatalog(target).catch(notifyError);
    if (warning) notifyError(warning);
    else if (kind === "rename" && plan.grantsUnknown) notifyError($t("actions.grantsUnread", { name: object.name }));
    const tabs = kind === "duplicate" ? [] : dataTabs(target, object);
    for (const item of tabs) forgetResultEdits(item.id);
    if (kind === "drop") {
      for (const item of tabs) {
        closeQueryConsole(item.profileId, item.id);
        void releaseSession(item.id);
      }
      await (schemaTree ? schemaTree.leave(target, object, refresh) : refresh());
      return;
    }
    if (kind === "rename") {
      if (object.kind === "table" || object.kind === "view" || object.kind === "materializedView") renamePinnedTable(target, object.schema, object.name, name);
      for (const id of followRenamed(target, object, name)) void sources.read(id);
    } else if (kind === "truncate") tablesChanged.set({ ids: tabs.map((item) => item.id) });
    await (schemaTree ? schemaTree.reveal(target, { ...object, name }, refresh) : refresh());
  }

  const resultEditsOf = (key: string) => pendingCount(editStateFor($resultEdits, key).edits);

  function designToConsole(target: string, sql: string) {
    designing = null;
    updateQueryConsoleSql(createQueryConsole(spaceId, target), sql);
  }

  function toggleSidebar(): boolean {
    if (!$connection.connected) return false;
    const inside = ["explorer", "files"].includes(zoneOf(document.activeElement) ?? "");
    $sidebarCollapsed = !$sidebarCollapsed;
    // Lo que se oculta no se queda con el teclado.
    if ($sidebarCollapsed && inside) void focusZone("editor");
    return true;
  }

  // El colapso usa la misma transicion de width que Ctrl+Shift+B: al soltar por
  // debajo del minimo, .resizing (que la apaga) se quita en el mismo frame
  // en que el width pasa a 0, asi que el panel anima lo que le falta desde
  // donde lo dejo el mouse. $sidebarWidth no se toca: al reabrir vuelve al
  // ultimo ancho util.
  //
  // Abrir y cerrar animan el ancho con el panel en el flujo del grid: el
  // area principal va pegada a su borde y por encima, asi su fondo tapa
  // cualquier cosa del panel que WebKitGTK recorte un cuadro tarde. (Se
  // probo deslizar el panel por encima del area principal con transform, y
  // luego recortandolo: en ambos el texto del arbol quedaba un instante
  // sobre la consola.) Maquetar el area principal en cada cuadro de la
  // animacion es barato desde que el grid esta virtualizado.
  //
  // El ancho del arrastre se aplica a lo sumo una vez por cuadro.
  function startSidebarResize(event: PointerEvent) {
    if (event.button !== 0 || !sidebar) return;
    event.preventDefault();
    const left = sidebar.getBoundingClientRect().left;
    dragWidth = $sidebarWidth;
    const live = onePerFrame((width: number) => (dragWidth = width));

    pointerDrag(event, {
      move: (moveEvent) => live.set(Math.min(MAX_SIDEBAR_WIDTH, Math.max(0, moveEvent.clientX - left))),
      end: () => {
        live.flush();
        const release = releaseSidebarDrag(dragWidth ?? $sidebarWidth);
        if (release.collapse) $sidebarCollapsed = true;
        else sidebarWidth.set(release.width);
        dragWidth = null;
      },
    });
  }

  function onSidebarHandleKeydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 40 : 10;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if ($sidebarWidth <= MIN_SIDEBAR_WIDTH) $sidebarCollapsed = true;
      else sidebarWidth.set(clampSidebarWidth($sidebarWidth - step));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      sidebarWidth.set(clampSidebarWidth($sidebarWidth + step));
    }
  }

  // El menu contextual del navegador (Recargar, Inspeccionar elemento...)
  // no es parte de la app: un clic derecho descuidado no debe ofrecerlo. Se
  // bloquea donde la app no tiene menu propio, salvo en campos de texto,
  // donde el nativo da cortar/copiar/pegar. El inspector sigue a mano con su
  // atajo de teclado en desarrollo.
  function blockNativeContextMenu(event: MouseEvent) {
    if (event.defaultPrevented) return;
    const target = event.target;
    if (target instanceof HTMLElement && target.closest("input, textarea, [contenteditable='true']")) return;
    event.preventDefault();
  }

  let cleanupFocusZones: (() => void) | undefined;
  let cleanupKeybindings: (() => void) | undefined;
  let cleanupMenuKey: (() => void) | undefined;
  let cleanupNumpadFix: (() => void) | undefined;
  let cleanupScrollbars: (() => void) | undefined;
  let cleanupMiddleClick: (() => void) | undefined;
  let cleanupCommands: (() => void) | undefined;
  let cleanupShellControls: (() => void) | undefined;

  // El selector se abre como con un clic; elegir sigue siendo del usuario.
  function openPicker(kind: "schemas" | "databases"): boolean {
    const button = sidebar?.querySelector<HTMLButtonElement>(`[data-profile="${shownProfileId}"] [data-picker="${kind}"]`);
    if (!button) return false;
    button.focus({ preventScroll: true });
    if (button.getAttribute("aria-expanded") !== "true") button.click();
    return true;
  }

  onMount(() => {
    installDialogMotion();
    cleanupScrollbars = installScrollbars();
    cleanupMiddleClick = installMiddleClickGuard();
    window.addEventListener("contextmenu", blockNativeContextMenu);
    cleanupThemeEffects = initThemeEffects();
    cleanupLocaleEffects = initLocaleEffects();
    // Solo la ventana principal busca versiones al arrancar: las de conexión
    // no repiten la consulta a GitHub.
    if (getCurrentWindow().label === "main") void checkOnStartup();
    // Los atajos se apagan con cualquier modal abierto; en Ajustes, ademas,
    // se pueden estar capturando combinaciones nuevas.
    // Un menu abierto recibe sus teclas: Esc lo cierra, no cancela la consulta.
    const shortcutsBlocked = () => $settingsPanel.open || menuOpen || $finder !== null || finding !== null || !!document.querySelector("dialog[open], .context-menu");
    // Antes que todo: el teclado numerico que llega como flechas no puede
    // mover zonas ni disparar atajos.
    cleanupNumpadFix = installNumpadFix();
    cleanupFocusZones = installFocusZones(shortcutsBlocked);
    cleanupMenuKey = installMenuKey();
    cleanupKeybindings = installKeybindings(shortcutsBlocked);
    const cleanupSidebarCommands = registerCommands("global", {
      "shortcut-sheet": toggleShortcutSheet,
      "open-settings": () => openSettings("general"),
      "open-updates": () => openSettings("updates"),
      "new-window": () => void openNewWindow().catch(notifyError),
      "report-problem": () => void openUrl(ISSUES_URL).catch(notifyError),
      quit: () => void quit().catch(notifyError),
    });
    const cleanupExplorerFind = registerCommands("explorer", {
      find: findInSidebar,
      refresh: () => {
        if (!$activeProfile || refreshingTables) return false;
        void handleRefreshTables();
      },
    });
    const cleanupFilesFind = registerCommands("files", { find: findInSidebar });
    cleanupCommands = () => {
      cleanupSidebarCommands();
      cleanupExplorerFind();
      cleanupFilesFind();
    };
    cleanupShellControls = registerShellControls({
      refreshExplorer: () => {
        if (!$activeProfile || refreshingTables) return false;
        void handleRefreshTables();
        return true;
      },
      openPicker,
    });

    // Ir al sidebar con el teclado lo abre si estaba plegado.
    setSidebarRevealer(async () => {
      if (!$connection.connected) return;
      $sidebarCollapsed = false;
      await tick();
    });
  });

  onDestroy(() => {
    cleanupThemeEffects?.();
    cleanupLocaleEffects?.();
    cleanupCommands?.();
    cleanupShellControls?.();
    cleanupKeybindings?.();
    cleanupMenuKey?.();
    cleanupNumpadFix?.();
    cleanupScrollbars?.();
    cleanupMiddleClick?.();
    cleanupFocusZones?.();
    setSidebarRevealer(null);

    window.removeEventListener("contextmenu", blockNativeContextMenu);
  });

  const identity = $derived($connection.connected && $activeProfile?.color ? connectionTone($activeProfile.color, $effectiveScheme).ink : undefined);
</script>

<WindowResizeEdges />

<div
  class="shell"
  class:with-sidebar={$connection.connected}
  class:tinted={!!identity}
  class:resizing-sidebar={dragWidth !== null}
  style:--identity={identity}
>
  <!-- El color de la conexion activa tiñe la barra con un degradado que
       nace a la izquierda y se desvanece. Sin conexion no hay color. -->
  <header class="topbar">
    <!-- En la pantalla de conexiones, el logo toma el acento
         del tema elegido; con una conexion abierta, el color de la
         conexion. -->
    {#if $connection.connected}
      <button
        class="topbar-brand home"
        type="button"
        use:tooltip={$t("shell.home")}
        aria-label={$t("shell.home")}
        onclick={() => runCommand("close-connection", null)}
      >
        <RowlyMark size="1.5rem" mono />
      </button>
      <SpaceSwitcher />
      <AppMenu bind:open={menuOpen} />
    {/if}
    {#if !$connection.connected}
      <span class="topbar-brand">
        <RowlyMark size="1.5rem" mono />
        <span class="wordmark">Rowly<span class="wordmark-db">DB</span></span>
      </span>
    {/if}
    <div class="drag-region" data-tauri-drag-region></div>
    {#if $connection.connected}
      <button
        class="icon-button agent-button"
        class:active={$agentPanelOpen}
        type="button"
        use:tooltip={{ label: $t("agent.open"), shortcut: $shortcuts.find((item) => item.id === "open-agent")?.keys ?? "" }}
        aria-label={$agentActivity.working && $agentActivity.agent ? $t("agent.working", { agent: AGENT_NAMES[$agentActivity.agent] }) : $agentActivity.review ? $t("agent.review") : $t("agent.open")}
        aria-pressed={$agentPanelOpen}
        onclick={() => ($agentPanelOpen ? agentPanelOpen.set(false) : runCommand("open-agent", null))}
      >
        {#if $agentActivity.agent}<AgentLogo agent={$agentActivity.agent} size={16} />{:else}<Bot size={17} aria-hidden="true" />{/if}
        {#if $agentActivity.working || $agentActivity.review}<span class="agent-dot" class:working={$agentActivity.working} aria-hidden="true"></span>{/if}
      </button>
    {/if}
    <button
      class="icon-button"
      type="button"
      use:tooltip={$t("shell.settings")}
      aria-label={$settingsPanel.open ? $t("shell.closeSettings") : $t("shell.openSettings")}
      aria-expanded={$settingsPanel.open}
      aria-pressed={$settingsPanel.open}
      onclick={() => ($settingsPanel.open ? closeSettings() : openSettings("general"))}
    >
      <Settings size={17} aria-hidden="true" />
      {#if $newerRelease}
        <span class="update-dot" aria-hidden="true"></span>
      {/if}
    </button>
    <div class="window-controls" aria-label={$t("shell.windowControls")}>
      <button
        type="button"
        use:tooltip={$t("shell.minimize")}
        aria-label={$t("shell.minimize")}
        onclick={() => appWindow.minimize()}
      >
        <Minus size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        use:tooltip={$t("shell.maximizeRestore")}
        aria-label={$t("shell.maximizeRestore")}
        onclick={() => appWindow.toggleMaximize()}
      >
        <Square size={12} aria-hidden="true" />
      </button>
      <button
        class="close-window"
        type="button"
        use:tooltip={$t("common.close")}
        aria-label={$t("common.close")}
        onclick={() => appWindow.close()}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  </header>

  <aside
    class="sidebar"
    class:collapsed={$sidebarCollapsed}
    class:resizing={dragWidth !== null}
    style:--sidebar-width={`${liveSidebarWidth}px`}
    aria-hidden={!$connection.connected || $sidebarCollapsed}
    bind:this={sidebar}
  >
    {#if $connection.connected}
      <!-- El contenido no baja de MIN_SIDEBAR_WIDTH: al cerrar (o arrastrar
           por debajo del minimo) se recorta en vez de reacomodarse, asi el
           arbol se desliza fuera sin saltos de layout. -->
      <div
        class="sidebar-content"
        class:resizing-files={dragFilePanelHeight !== null}
        bind:this={sidebarContent}
        style:width={`calc(${Math.max(liveSidebarWidth, MIN_SIDEBAR_WIDTH)}px - var(--frame-gap))`}
      >
        <div class="schema-pane" use:focusZoneAction={{ zone: "explorer", focusDefault: focusFirstTable }}>
        <SchemaTree
          bind:this={schemaTree}
          onaction={objectAction}
          {roots}
          home={homeId}
          fixed={spaceId}
          target={shownProfileId}
          refreshing={refreshingTables}
          hideShortcut={toggleSidebarKeys}
          onrefresh={handleRefreshTables}
          onhide={() => ($sidebarCollapsed = true)}
          onopenfile={() => void openSqlFileWithDialog(spaceId).catch(notifyError)}
          onopenfolder={() => void handleOpenFolder()}
          onopentable={openTable}
          onedittable={(target, schema, table) => (designing = { target, schema, table })}
          onviewsource={viewSource}
          onsearch={(text) => (finding = text)}
          onnewtable={(target, schema) => (designing = { target, schema })}
          onask={(about) => agentQuestion.set(about)}
          onschemaschange={(target, schemas) => void setVisibleSchemas(schemas, target).catch(() => {})}
          ondatabasechange={(id, database) => void askDatabase(id, database)}
          onconnect={(id) => void openRoot(id)}
          ondisconnect={(id) => void askLeave(id, false)}
          onremove={(id) => void askLeave(id, true)}
          onedit={(id) => {
            const profile = profileOf(id);
            if (profile) pendingEdit.set({ profile, error: null, intent: "edit" });
          }}
          onopenwindow={(id) => {
            const profile = profileOf(id);
            if (profile) void openSpaceWindow(profile).catch(notifyError);
          }}
          onadd={(place) => addMenu.set(place)}
          adding={$addMenu !== null && !$addMenu.console}
        />
        <SavedReports connections={$spaceConnections.map((item) => item.profileId)} {spaceId} />
        </div>
        {#if sqlFolder}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <div
            class="files-resize-handle panel-divider"
            class:disabled={$sqlFolders.collapsed}
            role="separator"
            aria-orientation="horizontal"
            aria-label={$t("shell.resizeFilesPanel")}
            tabindex={$sqlFolders.collapsed ? -1 : 0}
            onpointerdown={startFilePanelResize}
            onkeydown={onFilePanelHandleKeydown}
          ></div>
          <!-- Plegado, queda solo la cabecera. El alto siempre es explicito
               (nunca auto) para que la transicion pueda interpolarlo. -->
          <div
            class="files-pane"
            use:focusZoneAction={{ zone: "files", focusDefault: focusFirstTreeRow }}
            class:collapsed={$sqlFolders.collapsed}
            style:height={$sqlFolders.collapsed
              ? undefined
              : `${dragFilePanelHeight ?? clampFilePanelHeight($sqlFolders.panelHeight)}px`}
          >
            <FileTree profileId={spaceId} folder={sqlFolder} />
          </div>
        {/if}
      </div>
      {#if !$sidebarCollapsed}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div
          class="sidebar-resize-handle panel-divider"
          role="separator"
          aria-orientation="vertical"
          aria-label={$t("shell.resizeTablesPanel")}
          aria-valuenow={$sidebarWidth}
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          tabindex="0"
          use:tooltip={$t("shell.resizeSidebarHint")}
          onpointerdown={startSidebarResize}
          ondblclick={() => sidebarWidth.set(DEFAULT_SIDEBAR_WIDTH)}
          onkeydown={onSidebarHandleKeydown}
        ></div>
      {/if}
    {/if}
  </aside>

  <main class="main">
    <div class="route-content">
      {@render children()}
    </div>
  </main>

  {#if sheetOpen}
    <ShortcutSheet onclose={closeShortcutSheet} oncustomize={customizeShortcuts} />
  {/if}
  <!-- Ajustes (con sus vistas previas) se carga al abrirlo por primera vez. -->
  {#if $settingsPanel.open}
    {#await import("$lib/components/SettingsPanel.svelte") then { default: SettingsPanel }}
      <SettingsPanel />
    {/await}
  {/if}
  {#if leaving}
    {@const prompt = leaving}
    <ConfirmDialog
      tone={prompt.pending ? "danger" : "warning"}
      title={$t(`connections.${prompt.action}.title`, { name: prompt.name })}
      message={prompt.action === "database"
        ? $t("connections.database.message")
        : prompt.rollback
          ? $t("connections.disconnect.message")
          : `${$t("connections.remove.message")}${prompt.pending ? ` ${$t("connections.remove.pending")}` : ""}`}
      confirmLabel={$t(prompt.action === "database" ? "connections.database.confirm" : prompt.rollback ? "connections.disconnect.confirm" : "connections.remove.confirm")}
      onconfirm={() => {
        // Se lee antes de cerrar: prompt sigue a leaving y quedaria en null.
        const { action, id, name } = prompt;
        leaving = null;
        if (action === "database") changeDatabase(id, name);
        else if (action === "remove") removeFromSpace(id);
        else disconnect(id);
      }}
      oncancel={() => (leaving = null)}
    />
  {/if}
  {#if finding !== null && $connection.connected}
    <ObjectFinder query={finding} onopen={openFound} oncode={codeOfFound} onreveal={(found) => void revealFound(found)} onclose={() => (finding = null)} />
  {/if}
  {#if defining}
    {@const { target, schema, table } = defining}
    {@const profile = profileOf(target)}
    {#await import("$lib/components/TableDefinitionModal.svelte") then { default: TableDefinitionModal }}
      <TableDefinitionModal
        dataSource={profile ? `${profile.database || profile.name}@${profile.host}` : ""}
        connection={connectionIdOf(target)}
        {schema}
        {table}
        onclose={() => (defining = null)}
      />
    {/await}
  {/if}
  {#if designing}
    {@const { target, schema, table } = designing}
    {#await import("$lib/components/tableDesigner/TableDesigner.svelte") then { default: TableDesigner }}
      <TableDesigner
        connection={connectionIdOf(target)}
        profile={profileOf(target)}
        {schema}
        {table}
        onclose={() => (designing = null)}
        onapplied={(name) => tableApplied(target, name, !!table)}
        onconsole={(sql) => designToConsole(target, sql)}
      />
    {/await}
  {/if}
  {#if acting}
    {@const { target, object, kind, to, unsaved, reviewed, problem } = acting}
    {#await import("$lib/components/objectActions/ObjectActionDialog.svelte") then { default: ObjectActionDialog }}
      <ObjectActionDialog
        connection={connectionIdOf(target)}
        profile={profileOf(target)}
        {object}
        {kind}
        {to}
        {unsaved}
        {reviewed}
        {problem}
        taken={takenNames(openConnection(target)?.explorer?.schemas.find(({ schema }) => schema === object.schema), object.kind)}
        onclose={() => (acting = null)}
        onapplied={acting.done}
      />
    {/await}
  {/if}
  {#if $exitRequest}
    <ConfirmDialog
      title={$t("workspace.discard.title")}
      message={$t("workspace.discard.message")}
      confirmLabel={$t("common.discard")}
      onconfirm={() => {
        // Se lee antes de vaciarlo: vaciarlo desmonta el dialogo.
        const leave = $exitRequest;
        exitRequest.set(null);
        leave?.();
      }}
      oncancel={() => exitRequest.set(null)}
    />
  {/if}
</div>

<style>
  :global(html, body) {
    margin: 0;
    height: 100%;
    overflow: hidden;
    background: var(--frame);
    color: var(--text-primary);
    font-family: var(--font-family);
    font-size: var(--font-size-base);
  }

  .shell {
    position: fixed;
    inset: 0;
    display: grid;
    grid-template-areas: "topbar topbar" "sidebar main";
    grid-template-rows: auto 1fr;
    grid-template-columns: 0 minmax(0, 1fr);
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--frame);
  }

  .shell.with-sidebar {
    grid-template-columns: auto minmax(0, 1fr);
  }

  .topbar {
    position: relative;
    grid-area: topbar;
    display: flex;
    align-items: center;
    min-height: 2.625rem;
    box-sizing: border-box;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-3);
    border-bottom: 1px solid transparent;
  }

  /* Marca en el topbar de inicio: el pajaro y "Rowly" con peso, "DB" en
     tono secundario, mas chico y espaciado, como una etiqueta. */
  .topbar-brand {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    margin-left: var(--space-1);
    color: var(--text-primary);
    user-select: none;
  }

  .home {
    margin-left: 0;
    padding: var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    cursor: pointer;
  }

  .home:hover {
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
  }

  .home:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .wordmark {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    font-size: 0.9375rem;
    font-weight: 600;
    letter-spacing: -0.015em;
  }

  .wordmark-db {
    color: var(--text-secondary);
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.14em;
  }

  /* El color de la conexion pinta el marco, no la barra: sigue sin corte por
     los huecos entre las tarjetas y se apaga hacia abajo. */
  .shell::before {
    content: "";
    position: absolute;
    inset: 0 0 auto;
    height: 24rem;
    mask-image: linear-gradient(
      to bottom,
      #000 2.625rem,
      rgb(0 0 0 / 0.72) 5.5rem,
      rgb(0 0 0 / 0.42) 10rem,
      rgb(0 0 0 / 0.16) 16rem,
      transparent
    );
    background: linear-gradient(
      90deg,
      color-mix(in srgb, var(--identity, transparent) 15%, transparent) 0%,
      color-mix(in srgb, var(--identity, transparent) 13%, transparent) 8%,
      color-mix(in srgb, var(--identity, transparent) 10.5%, transparent) 17%,
      color-mix(in srgb, var(--identity, transparent) 7.5%, transparent) 27%,
      color-mix(in srgb, var(--identity, transparent) 5%, transparent) 38%,
      color-mix(in srgb, var(--identity, transparent) 4%, transparent) 50%,
      color-mix(in srgb, var(--identity, transparent) 1.5%, transparent) 63%,
      transparent 78%
    );
    opacity: 0;
    pointer-events: none;
    transition: opacity 300ms ease;
  }

  .shell.tinted::before {
    opacity: 1;
  }

  @media (prefers-reduced-motion: reduce) {
    .shell::before {
      transition: none;
    }
  }

  /* Sobre la barra clara el mismo porcentaje de color satura mucho mas que
     sobre la oscura: en claro el degradado va mas suave. */
  :global(:root[data-scheme="light"]) .shell::before {
    background: linear-gradient(
      90deg,
      color-mix(in srgb, var(--identity, transparent) 13%, transparent) 0%,
      color-mix(in srgb, var(--identity, transparent) 11%, transparent) 8%,
      color-mix(in srgb, var(--identity, transparent) 9%, transparent) 17%,
      color-mix(in srgb, var(--identity, transparent) 6.5%, transparent) 27%,
      color-mix(in srgb, var(--identity, transparent) 4%, transparent) 38%,
      color-mix(in srgb, var(--identity, transparent) 2.5%, transparent) 50%,
      color-mix(in srgb, var(--identity, transparent) 1%, transparent) 63%,
      transparent 78%
    );
  }

  :global(:root[data-scheme="light"]) .tinted .topbar .icon-button:hover:not(:disabled) {
    background: color-mix(in srgb, var(--identity) 7%, transparent);
  }

  .topbar > :global(*) {
    position: relative;
  }

  .drag-region {
    align-self: stretch;
    flex: 1;
  }

  .icon-button {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transition:
      color var(--duration-fast),
      background-color var(--duration-fast),
      border-color var(--duration-fast);
  }

  .icon-button:active:not(:disabled) {
    scale: 0.92;
  }

  .icon-button:hover {
    color: var(--text-primary);
    background: var(--surface-hover);
    border-color: var(--border);
  }

  /* Sobre la barra teñida con el color de la conexion, el realce gris se
     lee como un hueco: los botones toman un acento sutil del mismo color,
     igual que el selector de conexion (ConnectionSwitcher). */
  .tinted .topbar .icon-button:hover:not(:disabled) {
    border-color: transparent;
    background: color-mix(in srgb, var(--identity) 10%, transparent);
  }

  .icon-button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .icon-button:disabled {
    color: var(--control-disabled);
    cursor: not-allowed;
  }

  .icon-button:disabled:hover {
    background: transparent;
    border-color: transparent;
  }

  .window-controls {
    display: flex;
    align-self: stretch;
    margin: calc(var(--space-1) * -1) calc(var(--space-3) * -1) calc(var(--space-1) * -1) 0;
  }

  .window-controls button {
    display: inline-flex;
    width: 2.5rem;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .window-controls button:hover {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .window-controls .close-window:hover {
    background: var(--danger-solid);
    color: #fff;
  }

  .window-controls button:focus-visible {
    z-index: 1;
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .sidebar {
    position: relative;
    grid-area: sidebar;
    overflow: hidden;
    min-width: 0;
    min-height: 0;
    transition: width var(--sidebar-duration) cubic-bezier(0.22, 1, 0.36, 1);
    --sidebar-duration: calc(var(--duration-fast) * 1.6);
  }

  .sidebar.resizing {
    transition: none;
  }

  .shell.with-sidebar .sidebar {
    width: var(--sidebar-width);
  }

  .shell.with-sidebar .sidebar.collapsed {
    width: 0;
  }

  .sidebar-content {
    display: flex;
    height: calc(100% - var(--frame-gap));
    margin-left: var(--frame-gap);
    overflow: hidden;
    flex-direction: column;
    --surface-content: var(--surface-side);
    border-radius: var(--card-radius);
  }

  /* La base y los archivos, cada uno en su tarjeta. */
  .schema-pane,
  .files-pane {
    overflow: hidden;
    border-radius: var(--card-radius);
    background: var(--surface-content);
  }

  .schema-pane {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
  }

  /* Misma curva y duracion que el sidebar al ocultarse (.sidebar). */
  .files-pane {
    --files-duration: calc(var(--duration-fast) * 1.6);
    flex-shrink: 0;
    min-height: 0;
    padding-block: var(--space-1);
    box-sizing: border-box;
    transition: height var(--files-duration) cubic-bezier(0.22, 1, 0.36, 1);
  }

  .files-pane.collapsed {
    /* Los margenes + alto de la cabecera de FileTree (.files-header). */
    height: calc(var(--space-2) + 2rem);
  }

  .sidebar-content.resizing-files .files-pane {
    transition: none;
  }

  .files-resize-handle.disabled {
    pointer-events: none;
  }

  /* Divisor entre el arbol de la base y el de archivos: el marco que se ve
     entre las dos tarjetas, como en el resto del area de trabajo. */
  .files-resize-handle {
    position: relative;
    z-index: 2;
    flex-shrink: 0;
    height: var(--frame-gap);
    cursor: row-resize;
    touch-action: none;
  }

  /* Se toma tambien 5 px a cada lado, sobre el borde de las tarjetas. */
  .files-resize-handle::before {
    position: absolute;
    inset: -5px 0;
    content: "";
  }

  .sidebar-content.resizing-files {
    cursor: row-resize;
    user-select: none;
  }

  /* Zona de agarre sobre el borde derecho: mas ancha que la linea visible
     para que sea facil de tomar; la linea de acento solo aparece al pasar
     el mouse o mientras se arrastra. */
  .sidebar-resize-handle {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 6px;
    cursor: col-resize;
    touch-action: none;
  }

  .shell.resizing-sidebar {
    cursor: col-resize;
    user-select: none;
  }

  /* Posicionada: va despues del sidebar en el DOM, asi que se pinta por
     encima de el. Si WebKitGTK recorta el contenido del
     sidebar un cuadro tarde al animar su ancho (el arbol tiene su propia
     capa por el scroll), lo que asoma queda debajo de la consola. */
  .main {
    position: relative;
    grid-area: main;
    overflow: hidden;
    min-width: 0;
    min-height: 0;
  }

  /* Las tarjetas van sobre el marco (y su color): sin fondo. */
  .main {
    padding: 0 var(--frame-gap) var(--frame-gap);
  }

  .route-content {
    height: 100%;
    min-height: 0;
  }

  /* Hay una versión nueva: un punto sobre el engranaje, sin interrumpir. */
  .agent-button.active {
    background: color-mix(in srgb, var(--text-primary) 10%, transparent);
    color: var(--text-primary);
  }

  /* Trabajando (late) o con cambios por revisar, tambien con el panel oculto. */
  .agent-dot {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }

  .agent-dot.working {
    animation: agent-pulse 1.4s ease-in-out infinite;
  }

  @keyframes agent-pulse {
    50% {
      opacity: 0.35;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .agent-dot.working {
      animation: none;
    }
  }

  .update-dot {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 7px;
    height: 7px;
    border: 1.5px solid var(--surface);
    border-radius: 50%;
    background: var(--accent);
  }
</style>
