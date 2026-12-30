<script lang="ts">
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import type { Played } from "$lib/data/liveData";
  import type { Transition } from "$lib/data/transition";
  import { fade } from "svelte/transition";
  import Loader from "$lib/components/Loader.svelte";
  import EncodingPicker from "$lib/components/EncodingPicker.svelte";
  import type { TextEncoding } from "$lib/textEncoding";
  import type { SelectionSummary } from "$lib/results/gridSelectionSummary";
  import { tooltip } from "$lib/tooltip";
  import { settleTransitions } from "$lib/settleTransitions";
  import type { ResultTab } from "$lib/workspace/resultTabs";
  import AllTabsButton from "$lib/components/AllTabsButton.svelte";
  import { tabScroll } from "$lib/tabScroll";
  import {
    Copy,
    ArrowUpFromLine,
    Eye,
    Minus,
    Plus,
    RotateCw,
    TableProperties,
    Redo2, Undo2,
    X,
    Check,
    Bot,
    CircleSlash2,
    Funnel,
    Trash2,
    ArrowLeft,
    Download,
    Pin,
    PinOff,
    Search,
    Filter,
  } from "@lucide/svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import WorkIcon from "$lib/components/icons/WorkIcon.svelte";
  import type { ContextMenuHead, ContextMenuItem } from "$lib/contextMenu";
  import { columnIcon } from "$lib/results/columnIcon";
  import { columnKind } from "$lib/results/columnKind";
  import type { GridCell } from "$lib/results/gridNavigation";
  import type { SortDirection } from "$lib/results/gridSort";
  import FindBar from "$lib/components/results/FindBar.svelte";
  import { reorderable } from "$lib/reorder";
  import { findInPage, type FindOptions, type FindResult } from "$lib/results/gridFind";

  import SqlStatements from "./SqlStatements.svelte";
  import { COPY_FORMATS, type CopyFormat, type PasteBlock } from "$lib/results/gridClipboard";
  import { copySettings } from "$lib/stores/copyFormat";
  import type { EditStep } from "$lib/stores/resultEdits";
  import type { LogEntry } from "$lib/stores/executionLog";
  import OutputLog from "$lib/components/results/OutputLog.svelte";
  import type { ColumnCatalogInfo, QueryExecutionResult, ResultPage, SortKey } from "$lib/types";
  import DataGrid from "$lib/components/results/DataGrid.svelte";
  import ResultPager from "$lib/components/results/ResultPager.svelte";
  import ToolbarButton from "$lib/components/results/ToolbarButton.svelte";
  import ResultActions, { type ResultAction } from "$lib/components/results/ResultActions.svelte";
  import {
    EMPTY_EDITS,
    withoutRow,
    addRow,
    deleteRows,
    pasteBlock,
    pendingCount,
    setCellValue,
    fillCells,
    type CellInput,
    type CellValue,
    type PendingEdits,
    type ResultEditInfo,
    type RowRange,
  } from "$lib/results/resultEditing";
  import { shortcuts } from "$lib/stores/shortcuts";
  import { registerCommands } from "$lib/workspace/commands";
  import { registerTabCommands } from "$lib/workspace/tabCommands";
  import { numberFormat, t } from "$lib/i18n";
  import { tick, untrack, type Snippet } from "svelte";
  import { editorPalette } from "$lib/theming/theme";
  import ColumnFilterPopover from "$lib/components/results/ColumnFilterPopover.svelte";
  import {
    columnValueCounts,
    rowsHiddenByFilters,
    NO_FILTER,
    describeFilter,
    onlyThese,
    passes,
    valueKey,
    withColumnFilter,
    type ColumnFilters,
    type ColumnValues,
    type ValueCount,
  } from "$lib/results/columnFilters";
  import { glide, softSwap } from "$lib/motion";

  let {
    isExecuting,
    result,
    resultSql = null,
    resultAt = null,
    sourceLabel = null,
    quoteString,
    from,
    columnCatalogInfo = null,
    page = null,
    totalRows = null,
    counting = false,
    nextPageShortcut = "",
    previousPageShortcut = "",
    onnavigate = () => {},
    sort = [],
    onsort = () => {},
    oncount = async () => null,
    oncancelcount = () => {},
    editInfo = null,
    editBlockedReason = null,
    edits = EMPTY_EDITS,
    onedits = () => {},
    lastEditStep = null,
    canRedo = false,
    onundo = () => {},
    onredo = () => null,
    onrestore,
    onreload = () => {},
    onpreview = () => {},
    onsubmit = () => {},
    onnotice = () => {},
    fileEncoding = null,
    onencodingchange = () => {},
    outputLog = [],
    consoleRunning = false,
    reading = false,
    loading = false,
    onprevious = null,
    oncancelquery,
    cancellingQuery = false,
    tabs = [],
    activeTab = "output",
    onselecttab = () => {},
    onreordertabs = () => {},
    onclosetab = () => {},
    onexport = () => {},
    onpin = () => {},
    onunpin = () => {},
    onrepin = () => {},
    filters,
    trail,
    tableView = false,
    filterCount = 0,
    filterError = false,
    terminal,
    terminalActive = false,
    tiles,
    showOutputTab = true,
    tabCommands = true,
    terminals,
    dimmed = false,
    columnFilters = new Map(),
    onfilterchange = () => {},
    loadColumnValues,
    markedRows = null,
    freshColumns = null,
    compare = false,
    authorOf = () => null,
    review = $bindable(null),
    loadSql,
    ondiscard,
    onask,
    ondetach,
  }: {
    isExecuting: boolean;
    result: QueryExecutionResult | null;
    resultSql?: string | null;
    resultAt?: number | null;
    sourceLabel?: string | null;
    quoteString?: (value: string) => string;
    // La conexion que dio las filas, cuando hay mas de una abierta.
    from?: ConnectionProfile;
    columnCatalogInfo?: Map<string, ColumnCatalogInfo> | null;
    page?: ResultPage | null;
    totalRows?: number | null;
    counting?: boolean;
    nextPageShortcut?: string;
    previousPageShortcut?: string;
    onnavigate?: (offset: number, pageSize: number) => void;
    // Orden de los encabezados de la pestaña y el clic (Shift = agregar).
    sort?: SortKey[];
    onsort?: (column: number, additive: boolean, direction?: SortDirection) => void;
    oncount?: () => Promise<number | null>;
    oncancelcount?: () => void;
    editInfo?: ResultEditInfo | null;
    editBlockedReason?: string | null;
    edits?: PendingEdits;
    onedits?: (edits: PendingEdits, at: RowRange | null) => void;
    // Ultimo paso deshacible (para saber a donde llevar el grid al deshacer).
    lastEditStep?: EditStep | null;
    canRedo?: boolean;
    onundo?: () => void;
    // Rehace lo ultimo deshecho y dice donde; null si no habia.
    onredo?: () => EditStep | null;
    // Con esto, lo ultimo que se guardo se puede devolver.
    onrestore?: () => void;
    // Vuelve a ejecutar la consulta del resultado (misma pagina).
    onreload?: () => void;
    onpreview?: () => void;
    onsubmit?: () => void;
    onnotice?: (message: string) => void;
    // Una pestaña de texto (consola o archivo): su encoding, abajo a la
    // derecha de todo. Una de tabla no lo tiene (null).
    fileEncoding?: TextEncoding | null;
    // null: se muestra sin poder cambiarse (una pestaña de tabla no tiene
    // archivo que guardar).
    onencodingchange?: ((encoding: TextEncoding) => void) | null;
    // Registro de la pestaña Salida.
    outputLog?: LogEntry[];
    // Hay una ejecucion nueva en curso en la consola (indicador de la Salida).
    consoleRunning?: boolean;
    // El agente esta consultando para esta grilla.
    reading?: boolean;
    // El cargador, sin esperar a ver si tarda.
    loading?: boolean;
    // Sin filas: volver al paso anterior.
    onprevious?: { label: string; run: () => void } | null;
    // Interrumpe la ejecucion en curso; el boton sale junto a cada indicador
    // de "ejecutando" (y Esc hace lo mismo, comando cancel-query).
    oncancelquery?: () => void;
    cancellingQuery?: boolean;
    // Pestañas de resultado (fijadas y la normal). Cada una tiene su estado
    // completo en Workspace; este panel muestra la elegida con TODAS sus
    // funciones: fijar es solo para que la proxima ejecucion no la
    // reemplace.
    tabs?: ResultTab[];
    // "output" o la clave de la pestaña de resultado elegida.
    activeTab?: string;
    onselecttab?: (tab: string) => void;
    // Arrastrar una pestaña de resultado (Salida queda fija al principio).
    onreordertabs?: (from: number, to: number) => void;
    onclosetab?: (key: string) => void;
    // Abre "Exportar datos" para la consulta de la pestaña.
    onexport?: () => void;
    onpin?: () => void;
    onunpin?: () => void;
    onrepin?: () => void;
    // Barra extra entre la barra de herramientas y el grid (los filtros
    // de una pestaña de tabla: el constructor visual).
    filters?: Snippet;
    // Los pasos y la propuesta del agente, bajo la fila de pestañas.
    trail?: Snippet;
    // La pestaña elegida es una tabla (abierta desde el explorador) o una de
    // datos: no se fija, los errores del filtro salen junto al filtro y los
    // filtros van en su propia fila bajo la barra de herramientas.
    tableView?: boolean;
    // Vista de tabla: condiciones aplicadas (burbuja del boton de filtro) y
    // si el ultimo filtro fallo (el boton se marca y la barra se abre).
    filterCount?: number;
    filterError?: boolean;
    // La terminal de la ventana (Workspace la carga la primera vez que se
    // abre con Ctrl+T): otro espacio en el mismo lugar que los datos, con su
    // propia fila de sesiones. Abierta, tapa todo el panel (filas incluidas)
    // y los datos quedan montados debajo, tal como estaban.
    terminal?: Snippet;
    terminalActive?: boolean;
    // Grupos de pestañas en mosaico (Workspace.svelte, MosaicArea): el panel
    // de la ventana, sin fila propia, pone los grupos (`tiles`) y la
    // terminal, que no se vuelve a montar. Cada grupo es otro panel con SU
    // fila de carpetas: la Salida solo si es suya (`showOutputTab`) y
    // Ctrl+Tab solo en el enfocado (`tabCommands`). `ondetach`: sacar una
    // pestaña de la fila hacia los grupos (reorder.ts); false si no se puede.
    tiles?: Snippet;
    showOutputTab?: boolean;
    tabCommands?: boolean;
    // Las terminales, detras de los resultados en la misma fila (solo en el
    // grupo de arriba a la derecha): sus pestañas, el + y como elegir una.
    terminals?: { tabs: Snippet; add: Snippet; keys: string[]; select: (key: string) => void };
    // Un grupo sin el foco: su carpeta elegida en gris, no en acento.
    dimmed?: boolean;
    // Los filtros del embudo de las columnas, del estado de la pestaña
    // (stores/queryConsoles: se conservan al ir a otra y volver). Con
    // `page.filtered` ya los aplico la base; si no, se filtra lo cargado.
    columnFilters?: ColumnFilters;
    onfilterchange?: (filters: ColumnFilters) => void;
    // Los valores del embudo en todo el resultado (la base); null: se
    // cuentan los de las filas cargadas.
    loadColumnValues?: (column: number) => Promise<ColumnValues | null>;
    // Filas resaltadas y, con cambios propuestos, lo anterior en cada celda.
    markedRows?: ReadonlySet<number> | null;
    freshColumns?: ReadonlySet<number> | null;
    compare?: boolean;
    // La revision de lo pendiente: la misma cuadricula con las filas que
    // cambian, o su SQL.
    review?: "rows" | "sql" | null;
    loadSql?: () => Promise<string[]>;
    ondiscard?: () => void;
    // Quien hizo el cambio pendiente de una celda, si no fue solo el usuario.
    authorOf?: (row: number, col: number) => string | null;
    // Empieza una pregunta al agente sobre lo elegido.
    onask?: (about: string) => void;
    ondetach?: (key: string, event: PointerEvent, source: HTMLElement, grab: { x: number; y: number }) => boolean;
  } = $props();

  // Al elegir otra pestaña con otro contenido, este entra con un fundido
  // corto. Fijar/desfijar cambia la clave, pero mueve el MISMO resultado:
  // el grid ya esta pintado y no debe parpadear.
  let paneRoot = $state<HTMLElement>();
  let shownTab: string | null = null;
  let shownContent: QueryExecutionResult | null = null;
  $effect(() => {
    const tab = activeTab;
    const content = result?.type === "resultSet" && tabs.some((item) => item.key === tab) ? result : null;
    untrack(() => {
      const changed = shownTab !== null && shownTab !== tab && shownContent !== content;
      shownTab = tab;
      shownContent = content;
      if (changed) void tick().then(() => {
        if (paneRoot && shownTab === tab && shownContent === content) {
          softSwap(paneRoot.querySelectorAll(":scope > .pane-view > :is(.grid-region, .output-region, .centered)"));
        }
      });
    });
  });

  // --- Pestañas ----------------------------------------------------------
  // Que pestaña se ve lo decide Workspace (cada ejecucion elige: con filas,
  // su pestaña; con error o sin filas, la Salida).
  const activeResultTab = $derived(tabs.find((tab) => tab.key === activeTab) ?? null);
  const hasResultTab = $derived(tabs.length > 0);
  const showingResult = $derived(activeResultTab !== null && result?.type === "resultSet");
  // La pestaña marcada: ninguna del resultado con la Terminal activa.
  const showingOutput = $derived(!showingResult && !(tableView && activeResultTab) && !terminalActive);
  const selectedKey = $derived(terminalActive ? null : activeResultTab?.key);
  const hasActivity = $derived(consoleRunning || isExecuting || tabs.length > 0 || outputLog.length > 0);

  // --- Edicion ---------------------------------------------------------
  let grid = $state<ReturnType<typeof DataGrid>>();
  let gridSelection = $state<RowRange | null>(null);
  // La barra solo necesita saber si hay algo elegido.
  const hasSelection = $derived(gridSelection !== null);
  // Filas, celdas y suma de lo seleccionado, a la derecha de la barra.
  let selectionSummary = $state<SelectionSummary | null>(null);

  const rows = $derived(result?.type === "resultSet" ? result.rows : []);
  const pending = $derived(pendingCount(edits));
  const editable = $derived(editInfo !== null && !isExecuting);
  const readOnlyReason = $derived(editInfo === null ? editBlockedReason : null);

  function shortcutKeys(id: string): string {
    return ($shortcuts.find((shortcut) => shortcut.id === id)?.keys ?? "").replace(/\bDelete$/, $t("results.key.delete"));
  }

  const cancelQueryKeys = $derived(shortcutKeys("cancel-query"));

  const lastCol = $derived(Math.max(0, (result?.type === "resultSet" ? result.columns.length : 1) - 1));

  function commitCell(row: number, col: number, value: CellValue) {
    onedits(setCellValue(edits, rows, row, col, value), { minRow: row, maxRow: row, minCol: col, maxCol: col });
  }

  // Lo escrito con varias celdas seleccionadas: en todas, un solo paso de
  // deshacer (que vuelve hasta el rango entero).
  function fillSelectedCells(ranges: RowRange[], value: CellInput, hidden: ReadonlySet<number> | null) {
    if (!editInfo || ranges.length === 0) return;
    const at = {
      minRow: Math.min(...ranges.map((range) => range.minRow)),
      maxRow: Math.max(...ranges.map((range) => range.maxRow)),
      minCol: Math.min(...ranges.map((range) => range.minCol)),
      maxCol: Math.max(...ranges.map((range) => range.maxCol)),
    };
    onedits(fillCells(edits, editInfo, rows, ranges, value, hidden), at);
  }

  function addNewRow() {
    if (!editInfo) {
      onnotice(editBlockedReason ?? $t("results.notEditable"));
      return;
    }
    const next = addRow(edits, editInfo);
    const newRow = rows.length + next.inserted.length - 1;
    onedits(next, { minRow: newRow, maxRow: newRow, minCol: 0, maxCol: lastCol });
    // tick: con un resultado vacio el grid recien se monta con la primera
    // fila nueva.
    const row = rows.length + next.inserted.length - 1;
    void tick().then(() => grid?.focusNewRow(row));
  }

  // Con una celda seleccionada se elimina su fila entera (y con un rango,
  // todas las filas que toca).
  function deleteSelectedRows() {
    if (!editInfo) {
      onnotice(editBlockedReason ?? $t("results.notEditable"));
      return;
    }
    const ranges = grid?.selectedRanges() ?? [];
    if (ranges.length === 0) {
      onnotice($t("results.selectRowsToDelete"));
      return;
    }
    // Todas ya marcadas: se les quita la marca, sin tocar sus otros cambios.
    const chosen = ranges.flatMap(({ minRow, maxRow }) => Array.from({ length: maxRow - minRow + 1 }, (_, index) => minRow + index)).filter((row) => !hiddenRows?.has(row));
    if (chosen.every((row) => edits.deleted.has(row))) {
      const deleted = new Set([...edits.deleted].filter((row) => !chosen.includes(row)));
      onedits({ ...edits, deleted }, { minRow: Math.min(...chosen), maxRow: Math.max(...chosen), minCol: 0, maxCol: lastCol });
      return;
    }
    // Varios rangos (Ctrl+clic en filas salteadas): se marcan todas sus
    // filas en un solo paso de deshacer.
    const fullRanges = ranges.map((range) => ({ ...range, minCol: 0, maxCol: lastCol }));
    const next = deleteRows(edits, rows.length, fullRanges, hiddenRows);
    const at = {
      minRow: Math.min(...fullRanges.map((range) => range.minRow)),
      maxRow: Math.max(...fullRanges.map((range) => range.maxRow)),
      minCol: 0,
      maxCol: lastCol,
    };
    // Las filas nuevas del rango se quitan del todo: salen con la misma
    // animacion que al deshacer (las existentes solo quedan marcadas).
    if (next.inserted.length < edits.inserted.length && grid) {
      const leaving = fullRanges.filter((range) => range.maxRow >= rows.length);
      void Promise.all(leaving.map((range) => grid!.fadeOutInsertedRows(range))).then(() => onedits(next, at));
    } else {
      onedits(next, at);
      void tick().then(() => {
        for (const range of fullRanges) grid?.pulseDeleted(range);
      });
    }
  }

  // ↶ deshace el ULTIMO cambio, paso a paso (6 -> 5 -> 4...), haya o no
  // seleccion: un solo comportamiento, predecible. El grid va hasta el
  // cambio, las filas nuevas que se quitan se desvanecen y lo restaurado
  // destella. (Revertir "lo de la seleccion" mezclado en el mismo boton
  // hacia que el siguiente deshacer deshiciera esa reversion: rebotaba.)
  let undoing = false;

  async function revertChanges() {
    const step = lastEditStep;
    if (undoing || !grid || !step) return;
    undoing = true;
    try {
      if (step.at) await grid.reveal(step.at);
      if (step.at && step.edits.inserted.length < edits.inserted.length) await grid.fadeOutInsertedRows(step.at);
      onundo();
      await tick();
      if (step.at) grid.flash(step.at);
    } finally {
      undoing = false;
    }
  }

  const canRevert = $derived(lastEditStep !== null);

  // Con el borrador vacio, deshacer ofrece devolver lo ultimo guardado.
  function undoOrRestore() {
    if (canRevert) void revertChanges();
    else if (pending === 0) onrestore?.();
  }

  // A la celda que hay que corregir, con el foco en ella.
  export async function goToCell(row: number, col: number) {
    const at = { minRow: row, maxRow: row, minCol: col, maxCol: col };
    // Recien recargado, la grilla tarda unos cuadros en volver a montarse.
    for (let frame = 0; !grid && frame < 30; frame++) await new Promise(requestAnimationFrame);
    await grid?.reveal(at);
    grid?.flash(at);
    grid?.goToCell(row, col);
  }

  async function redoChanges() {
    const step = onredo();
    if (!step?.at) return;
    await tick();
    await grid?.reveal(step.at);
    grid?.flash(step.at);
  }

  // Los botones de la barra devuelven el foco a la grilla: si no, el Ctrl+Z
  // siguiente no llega a ella.
  function fromToolbar(run: () => void) {
    return () => {
      run();
      void tick().then(() => {
        if (document.activeElement?.closest(".result-toolbar") || document.activeElement === document.body) grid?.focusCell();
      });
    };
  }

  // Ctrl+V: el bloque del portapapeles se vuelve cambios pendientes (un solo
  // paso de deshacer). Las filas que falten se crean y aparecen con su
  // animacion; lo pegado queda seleccionado y destella.
  async function pasteFromClipboard(anchorRow: number, anchorCol: number, block: PasteBlock, fill: RowRange) {
    if (!editInfo || isExecuting) {
      onnotice(editBlockedReason ?? $t("results.notEditable"));
      return;
    }
    const result = pasteBlock(edits, editInfo, rows, anchorRow, anchorCol, block.rows, fill, hiddenRows);
    if (!result) return;
    onedits(result.edits, result.range);
    await tick();
    if (!grid) return;
    grid.selectRange(result.range);
    if (result.firstNewRow !== null) {
      const created = { ...result.range, minRow: result.firstNewRow, minCol: 0, maxCol: lastCol };
      grid.highlight(created, "appear");
      await grid.reveal({ ...result.range, minRow: result.range.maxRow });
    }
    grid.highlight(result.range, "commit");
  }

  // --- Buscar en la pagina (Ctrl+F) --------------------------------------
  let findOpen = $state(false);
  let findQuery = $state("");
  let findOptions = $state<FindOptions>({ matchCase: false, regex: false, wholeWord: false });
  let findFilter = $state(false);
  let findCurrent = $state(-1);
  let findResult = $state<FindResult>({ matches: [], error: null, capped: false });

  // Las filas que toca la seleccion, para el agente («estas»).
  export function selectedRows(): number[] {
    const chosen = new Set<number>();
    for (const range of grid?.selectedRanges() ?? []) {
      for (let row = range.minRow; row <= Math.min(range.maxRow, rows.length - 1); row++) if (!hiddenRows?.has(row)) chosen.add(row);
    }
    return [...chosen];
  }

  export async function reveal(range: RowRange) {
    await tick();
    await grid?.reveal(range);
    grid?.flash(range);
  }

  // Los cambios del agente se ven ocurrir (DataGrid.svelte).
  // Desde que empieza a irse lo anterior, el cargador ya no pinta nada.
  let arriving = $state(false);
  $effect(() => {
    result;
    arriving = false;
  });
  export async function leave(change: Transition) {
    if (!grid) return;
    arriving = true;
    await grid.leave(change);
  }
  export const enter = async (change: Transition) => void (await grid?.enter(change));
  export async function play(played: Played) {
    // Sin filas, el grid recien se monta con la primera nueva.
    await tick();
    void grid?.play(played);
  }
  export const undo = () => canRevert && (void revertChanges(), true);
  export const showColumn = (col: number) => void grid?.showColumn(col);

  // Para el comando find con el resultado como zona activa (Workspace).
  export function toggleFind() {
    if (showingResult) openFind();
  }

  // Ctrl+F en el grid es un toggle: abre la barra o, si ya esta, la cierra.
  function openFind() {
    if (findOpen) {
      closeFind();
      return;
    }
    findOpen = true;
  }

  function closeFind() {
    findOpen = false;
    findResult = { matches: [], error: null, capped: false };
    findCurrent = -1;
    void tick().then(() => grid?.focusCell());
  }

  // Recalcula al escribir (con una pausa corta: no en cada tecla) y cuando
  // cambian las filas o los cambios pendientes. La primera coincidencia
  // queda como actual y se trae a la vista.
  let findTimer: ReturnType<typeof setTimeout> | null = null;
  let lastFindQuery = "";
  $effect(() => {
    const query = findQuery;
    const options = findOptions;
    const open = findOpen;
    const filtering = findFilter;
    const currentRows = rows;
    const currentEdits = edits;
    const columnCount = result?.type === "resultSet" ? result.columns.length : 0;
    if (findTimer) clearTimeout(findTimer);
    if (!open) return;
    findTimer = setTimeout(
      () => {
        const next = findInPage(currentRows, columnCount, currentEdits, query, options, filtering);
        const queryChanged = query !== lastFindQuery;
        lastFindQuery = query;
        findResult = next;
        if (next.matches.length === 0) {
          findCurrent = -1;
        } else if (queryChanged || findCurrent < 0 || findCurrent >= next.matches.length) {
          findCurrent = 0;
          grid?.revealMatch(next.matches[0]);
        }
      },
      query === "" || query === untrack(() => lastFindQuery) ? 0 : 120,
    );
    return () => {
      if (findTimer) clearTimeout(findTimer);
    };
  });

  function stepFind(direction: 1 | -1) {
    const total = findResult.matches.length;
    if (total === 0) return;
    findCurrent = (findCurrent + direction + total) % total;
    grid?.revealMatch(findResult.matches[findCurrent]);
  }

  // "Filtrar filas": se ocultan las filas de la pagina sin coincidencias
  // (las nuevas siempre se ven).
  const findHiddenRows = $derived.by(() => {
    if (!findOpen || !findFilter || findQuery === "" || findResult.error) return null;
    // Recien pulsado: hasta tener todas las filas no se oculta ninguna.
    const matched = findResult.rows;
    if (!matched) return null;
    const hidden = new Set<number>();
    for (let row = 0; row < rows.length; row++) if (!matched.has(row)) hidden.add(row);
    return hidden;
  });

  // --- Filtro por columna (results/columnFilters.ts) ----------------------
  // El embudo de cada encabezado. Si la base ya filtro (page.filtered), las
  // filas son las que pasan y sus valores vienen de todo el resultado; si
  // no, se ocultan de las cargadas. Se suma a "Filtrar filas", que es
  // siempre local.
  let filterPopover = $state<{ column: number; position: { left: number; top: number; above: number } } | null>(null);
  const columnSignature = $derived(result?.type === "resultSet" ? result.columns.map((column) => column.name).join("\u0000") : "");
  const filteredOnServer = $derived(page?.filtered === true);

  // Otro resultado (otras columnas): el embudo abierto era de otra columna.
  $effect(() => {
    void columnSignature;
    untrack(() => {
      filterPopover = null;
    });
  });

  // --- Revision -----------------------------------------------------------
  const reviewing = $derived(review !== null && pending > 0 && result?.type === "resultSet");
  let reviewSql = $state.raw<string[] | null>(null);

  // Sin nada pendiente (aplicado, descartado, deshecho) se vuelve a los datos.
  $effect(() => {
    if (pending === 0 && review !== null) review = null;
  });

  $effect(() => {
    void edits;
    if (!reviewing || review !== "sql" || !loadSql) return;
    let stale = false;
    loadSql().then(
      (statements) => !stale && (reviewSql = statements),
      (error) => !stale && onnotice(String(error)),
    );
    return () => {
      stale = true;
    };
  });

  export function openReview(): boolean {
    if (reviewing || pending === 0 || !showingResult) return false;
    if (findOpen) closeFind();
    filterPopover = null;
    review = "rows";
    const first = [...edits.deleted, ...edits.updates.keys()].sort((a, b) => a - b)[0] ?? rows.length;
    void tick().then(() => {
      grid?.goToCell(first, 0);
      requestAnimationFrame(() => grid?.focusCell());
    });
    return true;
  }

  function closeReview() {
    review = null;
    void tick().then(() => grid?.focusCell());
  }

  function revertRow(row: number) {
    onedits(withoutRow(edits, rows.length, row), { minRow: row, maxRow: row, minCol: 0, maxCol: lastCol });
  }

  const changed = (row: number) => row >= rows.length || edits.updates.has(row) || edits.deleted.has(row);

  function setColumnFilters(next: ColumnFilters) {
    onfilterchange(next);
  }

  const filterHiddenRows = $derived(filteredOnServer ? new Set<number>() : rowsHiddenByFilters(rows, columnFilters));
  const filteredColumns = $derived(new Set(columnFilters.keys()));

  const hiddenRows = $derived.by(() => {
    if (reviewing) return new Set(rows.flatMap((_, row) => (changed(row) ? [] : [row])));
    if (filterHiddenRows.size === 0) return findHiddenRows;
    if (!findHiddenRows) return filterHiddenRows;
    return new Set([...findHiddenRows, ...filterHiddenRows]);
  });

  // Los valores de la base para el embudo abierto. Se piden al abrirlo y con
  // cada cambio de filtros; mientras llegan, siguen los anteriores de esa
  // columna (las casillas cambian al instante, los conteos al llegar).
  let serverValues = $state<({ column: number } & ColumnValues) | null>(null);
  // La columna de la que ya respondio la base, aunque no los haya dado.
  let answeredColumn = $state<number | null>(null);
  $effect(() => {
    const column = filterPopover?.column;
    void columnFilters;
    if (column === undefined || !loadColumnValues) {
      serverValues = null;
      answeredColumn = null;
      return;
    }
    let stale = false;
    void loadColumnValues(column).then((values) => {
      if (stale) return;
      serverValues = values ? { column, ...values } : null;
      answeredColumn = column;
    });
    return () => {
      stale = true;
    };
  });

  // Los conteos solo mientras el filtro de una columna esta abierto.
  const filterValues = $derived.by(() => {
    if (!filterPopover) return [];
    if (serverValues?.column === filterPopover.column) return serverValues.values;
    return columnValueCounts(rows, filterPopover.column, filteredOnServer ? new Map() : columnFilters, findHiddenRows);
  });
  // Filas que quedan con todos los filtros: con los valores de la base, la
  // suma de los marcados (cada uno ya cuenta los filtros de las otras).
  const filterMatches = $derived.by(() => {
    if (!filterPopover || serverValues?.column !== filterPopover.column) return rows.length - (hiddenRows?.size ?? 0);
    const filter = columnFilters.get(filterPopover.column) ?? NO_FILTER;
    return serverValues.values.reduce((sum, item) => (passes(filter, item.key) ? sum + item.count : sum), 0);
  });

  function openColumnFilter(column: number, position: { left: number; top: number; above: number }) {
    filterPopover = filterPopover?.column === column ? null : { column, position };
  }

  function sortedBy(column: number): SortDirection | null {
    const key = sort.find((item) => item.column === column);
    return key ? (key.descending ? "descending" : "ascending") : null;
  }

  function closeColumnFilter() {
    filterPopover = null;
    void tick().then(() => gridScroll?.querySelector<HTMLElement>('[role="grid"]')?.focus({ preventScroll: true }));
  }

  // --- Menus --------------------------------------------------------------
  // El de «Copiar como» y el de una celda: uno a la vez, con el menu de la app.
  let menu = $state.raw<{ x: number; y: number; align: "start" | "end"; head: ContextMenuHead; items: ContextMenuItem[]; from: HTMLElement | null } | null>(null);
  const resultColumns = $derived(result?.type === "resultSet" ? result.columns : []);
  const catalogOf = (name: string) => columnCatalogInfo?.get(name.toLowerCase());
  const iconOf = (column: number) => {
    const { name, type } = resultColumns[column];
    const info = catalogOf(name);
    return columnIcon(columnKind(type), !!info?.isPrimaryKey || !!info?.isForeignKey);
  };
  const typeOf = (column: number) => {
    const { name, type } = resultColumns[column];
    return catalogOf(name)?.isPrimaryKey ? `${type}, ${$t("grid.column.primaryKey")}` : type;
  };
  const countRows = (count: number) => $t(count === 1 ? "results.stats.rowsOne" : "results.stats.rowsOther", { count: $numberFormat.format(count) });

  function closeMenu() {
    const from = menu?.from;
    menu = null;
    if (from?.isConnected) from.focus();
    else grid?.focusCell();
  }

  // Elegir un formato copia y queda para Ctrl+C.
  let copied = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  function copyAs(format: CopyFormat) {
    copySettings.update((current) => ({ ...current, format }));
    void tick().then(() => grid?.copyAs(format));
    copied = true;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => (copied = false), 1100);
  }

  async function openCopyMenu(button: HTMLElement) {
    const box = button.getBoundingClientRect();
    // El pointerdown de un menu abierto ya lo cerro.
    await tick();
    const several = selectionSummary && selectionSummary.cells > 1;
    menu = {
      x: box.right,
      y: box.bottom + 4,
      align: "end",
      from: button,
      head: {
        title: $t("results.copyFormat.heading"),
        detail: several ? $t("results.selection.cells", { count: $numberFormat.format(selectionSummary!.cells) }) : countRows(rows.length - (hiddenRows?.size ?? 0) + edits.inserted.length),
      },
      items: [
        ...COPY_FORMATS.map((item) => ({ label: item.label, checked: $copySettings.format === item.id, action: () => copyAs(item.id) })),
        {
          label: $t("results.includeHeaders"),
          separatorBefore: true,
          checked: $copySettings.headers,
          action: () => copySettings.update((current) => ({ ...current, headers: !current.headers })),
        },
      ],
    };
  }

  async function openCellMenu(cell: GridCell, at: { x: number; y: number }) {
    await tick();
    if (!grid || !resultColumns[cell.col]) return;
    const value = grid.currentValue(cell);
    const text = value.kind === "text" ? value.value : value.kind === "null" ? "NULL" : $t("grid.value.default");
    const { name } = resultColumns[cell.col];
    const stored = cell.row < rows.length;
    const blocked = grid.blockedAt(cell);
    const several = grid.selectedRanges().some((range) => range.maxRow > range.minRow);
    const nullable = editInfo?.columns[cell.col]?.nullable !== false;
    menu = {
      ...at,
      align: "start",
      from: null,
      head: { icon: iconOf(cell.col), title: name, code: true, detail: text === "" ? $t("grid.filter.empty") : text.slice(0, 80) },
      items: [
        { icon: Copy, label: $t("grid.cell.copy"), shortcut: "Ctrl+C", action: () => grid?.copy() },
        ...(stored
          ? [{ icon: Funnel, label: $t("grid.cell.filter"), disabled: isExecuting, action: () => setColumnFilters(withColumnFilter(columnFilters, cell.col, onlyThese([valueKey(rows[cell.row][cell.col] ?? null)]))) }]
          : []),
        ...(editable
          ? [
              { icon: CircleSlash2, label: $t("grid.edit.setNull"), shortcut: $t("results.key.delete"), separatorBefore: true, disabled: blocked !== null || !nullable, action: () => grid?.clear(cell) },
              { icon: Trash2, label: $t(several ? "grid.cell.deleteRows" : "grid.cell.deleteRow"), shortcut: shortcutKeys("delete-result-rows"), action: deleteSelectedRows },
            ]
          : []),
        ...(editable && changed(cell.row)
          ? [{ icon: Undo2, label: $t("grid.cell.revert"), action: () => revertRow(cell.row) }]
          : []),
        ...(onask && stored
          ? [{ icon: Bot, label: $t("grid.cell.ask"), separatorBefore: true, action: () => onask(askAbout(cell)) }]
          : []),
      ],
    };
  }

  // Nombra lo elegido sin copiar su contenido: verlo depende del permiso.
  function askAbout(cell: GridCell): string {
    const chosen = selectedRows();
    return chosen.length > 1
      ? $t("grid.cell.askRows", { count: $numberFormat.format(chosen.length) })
      : $t("grid.cell.askCell", { column: resultColumns[cell.col].name, row: $numberFormat.format((page?.offset ?? 0) + cell.row + 1) });
  }

  // --- Barra de filtros (vista de tabla) --------------------------------
  // Como la barra de buscar: el boton la abre y la cierra, Esc la cierra y
  // devuelve el foco al grid. Si un filtro falla, se abre para mostrarlo.
  let filtersOpen = $state(false);

  function toggleFilters() {
    filtersOpen = !filtersOpen;
  }

  export function closeFilters() {
    filtersOpen = false;
    grid?.focusCell();
  }

  $effect(() => {
    if (filterError && tableView) filtersOpen = true;
  });

  // Las acciones de la barra, en su orden. Una pestaña fijada es de solo
  // lectura: lo que edita queda deshabilitado.
  const actions = $derived.by((): ResultAction[] => {
    const list: ResultAction[] = [
      { id: "reload", icon: RotateCw, label: $t("results.rerun"), text: $t("results.rerun"), disabled: isExecuting, run: onreload },
      { id: "add", icon: Plus, label: $t("results.addRow"), text: $t("results.short.add"), shortcut: shortcutKeys("add-result-row"), disabled: !editable, disabledReason: readOnlyReason, run: addNewRow },
      {
        id: "delete", icon: Minus, label: $t("results.deleteRows"), text: $t("results.short.delete"), shortcut: shortcutKeys("delete-result-rows"),
        disabled: !editable || !hasSelection,
        disabledReason: readOnlyReason ?? (hasSelection ? null : $t("results.actions.noRow")),
        run: fromToolbar(deleteSelectedRows),
      },
      {
        id: "undo", icon: Undo2, label: $t(canRevert || !onrestore ? "results.undo" : "results.undoSaved"), text: $t("results.short.undo"), shortcut: shortcutKeys("revert-result-changes"),
        disabled: (!canRevert && !(onrestore && pending === 0)) || isExecuting,
        // Lo ya guardado solo se deshace desde aca: siempre a la vista.
        forced: !canRevert && pending === 0 && onrestore !== undefined,
        run: fromToolbar(undoOrRestore),
      },
      { id: "redo", icon: Redo2, label: $t("shortcuts.redo-result-changes.label"), text: $t("results.short.redo"), shortcut: shortcutKeys("redo-result-changes"), disabled: !canRedo || isExecuting, run: fromToolbar(() => void redoChanges()) },
      { id: "preview", icon: Eye, label: pending === 0 ? $t("results.actions.review") : pending === 1 ? $t("results.pending.one") : $t("results.pending.other", { count: pending }), text: $t("results.actions.review"), badge: pending, disabled: pending === 0 || isExecuting, run: () => void openReview() },
      { id: "apply", icon: ArrowUpFromLine, label: $t("results.applyUnreviewed"), text: $t("results.short.apply"), shortcut: shortcutKeys("submit-result-changes"), tone: "submit", disabled: pending === 0 || isExecuting, run: () => onsubmit?.() },
    ];
    // Una tabla no se fija: se vuelve a abrir desde el explorador.
    if (!tableView) {
      if (activeResultTab?.pinned) list.push({ id: "pin", icon: PinOff, label: $t("results.unpin"), text: $t("results.short.unpin"), run: () => onunpin?.() });
      else if (activeResultTab && activeResultTab.key.includes("#pin")) list.push({ id: "pin", icon: Pin, label: $t("results.pin"), text: $t("results.short.pin"), run: () => onrepin?.() });
      else list.push({ id: "pin", icon: Pin, label: $t("results.pin"), text: $t("results.short.pin"), disabled: isExecuting, run: () => onpin?.() });
    }
    if (tableView && filters) {
      list.push({
        id: "filter", icon: Filter, label: $t("results.filters.toggle"), text: $t("results.filters.toggle"), badge: filterCount,
        tone: filterError ? "danger" : filterCount > 0 || filtersOpen ? "active" : "default",
        forced: !!filterError || filterCount > 0 || filtersOpen,
        run: toggleFilters,
      });
    }
    list.push(
      { id: "search", icon: Search, label: $t("results.find.label"), text: $t("results.short.search"), shortcut: "Ctrl+F", run: openFind, forced: findOpen, field: findOpen ? findField : undefined },
      { id: "copy", icon: copied ? Check : Copy, label: $t("results.actions.copyAs"), text: COPY_FORMATS.find((item) => item.id === $copySettings.format)?.label ?? "", popup: true, run: (button) => void openCopyMenu(button) },
      { id: "export", icon: Download, label: $t("results.export.title"), text: $t("results.short.export"), disabled: isExecuting, run: () => onexport?.() },
    );
    return list;
  });

  function leaveReview(event: KeyboardEvent) {
    if (!reviewing || event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    closeReview();
  }

  // Comandos del grid (lib/workspace/commands.ts): solo con el foco en el grid y no
  // mientras se edita una celda (su input tiene sus propias teclas), asi un
  // atajo no actua sobre las filas desde la barra de filtros o de busqueda.
  let gridScroll = $state<HTMLElement>();

  function inGrid(run: () => void) {
    return () => {
      const active = document.activeElement;
      if (!gridScroll || !active || active.closest("input, textarea")) return false;
      const toolbar = active.closest<HTMLElement>(".result-toolbar");
      if (!gridScroll.contains(active) && !(toolbar && paneRoot?.contains(toolbar))) return false;
      run();
    };
  }

  $effect(() =>
    registerCommands("results", {
      "add-result-row": inGrid(addNewRow),
      "delete-result-rows": inGrid(deleteSelectedRows),
      "revert-result-changes": inGrid(undoOrRestore),
      "redo-result-changes": inGrid(() => void redoChanges()),
      "submit-result-changes": inGrid(() => {
        if (pending > 0) (reviewing ? onpreview : onsubmit)();
      }),
      // Ctrl+S en el grid con cambios pendientes: aplicarlos. Sin cambios,
      // sigue el guardar de siempre.
      "save-query-console": () => pending > 0 && inGrid(reviewing ? onpreview : onsubmit)() !== false,
    }),
  );

  // Ctrl+Tab y Ctrl+1..9 en el panel: Salida y los resultados, en el orden
  // de la fila, y detras las terminales.
  let tabStrip = $state<HTMLElement>();
  const stripKeys = $derived(hasActivity ? [...(showOutputTab ? ["output"] : []), ...tabs.map((tab) => tab.key)] : []);
  const rowKeys = $derived([...stripKeys, ...(terminals?.keys ?? [])]);

  $effect(() => {
    // Con grupos, cada uno recorre la suya y solo el enfocado responde.
    if (tiles) return;
    return registerTabCommands("results", {
      applies: () => tabCommands,
      keys: () => rowKeys,
      current: () => (terminalActive ? null : showingOutput ? "output" : (selectedKey ?? null)),
      select: (key) => {
        if (terminals?.keys.includes(key)) return terminals.select(key);
        onselecttab(key);
        // El foco va a la pestaña elegida, como al hacer clic.
        void tick().then(() => tabStrip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus());
      },
    });
  });

</script>

{#snippet cancelButton()}
  {#if oncancelquery}
    <button
      type="button"
      class="action-button secondary small"
      disabled={cancellingQuery}
      use:tooltip={$t("results.cancelQueryTitle", { keys: cancelQueryKeys })}
      onclick={() => oncancelquery?.()}
    >
      {cancellingQuery ? $t("results.cancellingQuery") : $t("results.cancelQuery")}
    </button>
  {/if}
{/snippet}

<!-- Las herramientas del resultado; al revisar cambios, volver y como verlos.
     Una pestaña fijada es de solo lectura: lo que edita queda deshabilitado. -->
{#snippet toolbar()}
  <div class="result-toolbar" role="toolbar" tabindex="-1" aria-label={$t("results.toolbar")} use:settleTransitions onkeydown={leaveReview}>
    {#if reviewing}
      <ToolbarButton icon={ArrowLeft} label={$t("results.review.back")} shortcut="Esc" onclick={closeReview} />
      <div class="ui-segmented review-views" use:glide={'[aria-checked="true"]'} role="radiogroup" aria-label={$t("results.actions.review")}>
        {#each [["rows", $t("results.review.rows")], ["sql", "SQL"]] as const as [id, label] (id)}
          <button type="button" role="radio" aria-checked={review === id} onclick={() => (review = id)}>{label}</button>
        {/each}
      </div>
    {:else}
      <ResultActions {actions} />
    {/if}
  </div>
{/snippet}

<!-- Buscar se abre en la propia barra: los datos no se mueven. -->
{#snippet findField()}
  <FindBar
    bind:query={findQuery}
    bind:options={findOptions}
    bind:filterRows={findFilter}
    count={findResult.matches.length}
    current={findCurrent}
    capped={findResult.capped}
    error={findResult.error}
    partial={result?.type === "resultSet" && result.truncated ? result.rows.length : null}
    onnext={() => stepFind(1)}
    onprevious={() => stepFind(-1)}
    onclose={closeFind}
  />
{/snippet}

<div class="result-pane" bind:this={paneRoot}>
  <!-- Dos filas: que se mira (pestañas) y que se hace con ello. -->
  {#if !tiles}
    <div
      class="result-tabs tab-strip"
      class:dimmed
      bind:this={tabStrip}
      use:settleTransitions
    >
      {#if hasActivity || terminals}
      <div class="strip-tabs" use:glide={".result-tab.active"} role="tablist" aria-label={$t("results.tabs")}>
      {#if hasActivity && showOutputTab}
      <button
        type="button"
        role="tab"
        class="result-tab"
        class:active={showingOutput}
        aria-selected={showingOutput}
        onclick={() => onselecttab("output")}
      >
        <WorkIcon kind="output" />
        <span>{$t("results.tab.output")}</span>
      </button>
      {/if}
      <!-- La Salida queda fija; lo demas se desplaza a su lado, como las pestañas de las consolas. -->
      <div
        class="result-tabs-scroll"
        use:tabScroll={`${selectedKey}|${tabs.length}`}
        use:reorderable={{
          items: ".result-tab[data-result-key]",
          onmove: (from, to) => onreordertabs(from, to),
          detach: ondetach ? (item, event, grab) => !!item.dataset.resultKey && ondetach(item.dataset.resultKey, event, item, grab) : undefined,
        }}
      >
      {#if hasActivity}{#each tabs as tab (tab.key)}
        <div
          class="result-tab closable"
          class:active={selectedKey === tab.key}
          class:dirty={tab.dirty}
          data-result-key={tab.key}
        >
          <button
            type="button"
            role="tab"
            class="tab-select"
            aria-selected={selectedKey === tab.key}
            onclick={() => onselecttab(tab.key)}
          >
            {#if tab.busy && selectedKey !== tab.key}
              <Loader size={12} label={$t("report.querying")} />
            {:else if tab.pinned && selectedKey !== tab.key}
              <Pin size={12} aria-hidden="true" />
            {:else}
              <WorkIcon kind="table" />
            {/if}
            <!-- En una fila angosta el nombre se corta: entero al pasar. -->
            <span use:tooltip={tab.hint ?? tab.label}>{tab.label}</span>
            {#if tab.dirty}<span class="unapplied" role="img" aria-label={$t("results.tab.unapplied")}></span>{/if}
          </button>
          {#if selectedKey === tab.key && !tableView && !isExecuting}
            <button
              type="button"
              class="tab-close tab-pin"
              aria-pressed={tab.pinned}
              aria-label={$t(tab.pinned ? "results.unpin" : "results.pin")}
              use:tooltip={{ label: $t(tab.pinned ? "results.unpin" : "results.pin"), note: tab.pinned ? "" : $t("results.pinNote") }}
              onclick={() => (tab.pinned ? onunpin() : tab.key.includes("#pin") ? onrepin() : onpin())}
            >
              <Pin size={11} aria-hidden="true" />
            </button>
          {/if}
          <button type="button" class="tab-close" aria-label={$t("results.tab.close", { name: tab.label })} onclick={() => onclosetab(tab.key)}>
            <X size={11} aria-hidden="true" />
          </button>
        </div>
      {/each}{/if}
      {@render terminals?.tabs()}
      </div>
      <AllTabsButton />
      </div>
      {/if}
      {@render terminals?.add()}
    </div>
  {/if}
  <!-- Los datos siguen montados debajo de la terminal (grids, scroll,
       grupos): al volver estan tal como se dejaron. -->
  <div class="pane-view" class:covered={terminalActive}>
  {#if tiles}
    {@render tiles()}
  {:else}
  {#if hasActivity}
    {#if showingResult}
      {@render toolbar()}
      {#if filters && !reviewing && (!tableView || filtersOpen)}{@render filters()}{/if}
      {@render trail?.()}
      {#if filterPopover && result?.type === "resultSet"}
        {@const column = filterPopover.column}
        <ColumnFilterPopover
          column={result.columns[column]?.name ?? ""}
          values={filterValues}
          loading={loadColumnValues !== undefined && answeredColumn !== column}
          complete={serverValues?.column === column ? serverValues.complete : !loadColumnValues && !result.truncated}
          type={typeOf(column)}
          icon={iconOf(column)}
          kind={columnKind(result.columns[column]?.type ?? "")}
          sorted={sortedBy(column)}
          onsort={page?.sortable && !isExecuting ? (direction) => onsort(column, false, direction) : undefined}
          filter={columnFilters.get(column) ?? NO_FILTER}
          matches={filterMatches}
          position={filterPopover.position}
          onchange={(filter) => setColumnFilters(withColumnFilter(columnFilters, column, filter))}
          onclose={closeColumnFilter}
        />
      {/if}
    {/if}
  {/if}
  {#if (isExecuting || consoleRunning) && !hasResultTab && outputLog.length === 0}
    <div class="centered running-state">
      <div class="spinner" role="status" aria-label={$t("results.executingQuery")}></div>
      {@render cancelButton()}
    </div>
  {:else if result === null && outputLog.length === 0}
    <div class="centered empty-state">
      <TableProperties size={28} strokeWidth={1.25} aria-hidden="true" />
      <span>{$t("results.noResults")}</span>
    </div>
  {:else if !showingResult || result?.type !== "resultSet"}
    {#if filters}{@render filters()}{/if}
    {#if tableView}
      <!-- Tabla cargando o con un filtro invalido (el error sale junto al
           filtro): sin registro de Salida. -->
      <div class="centered running-state">
        {#if isExecuting || consoleRunning}
          <div class="spinner" role="status" aria-label={$t("results.executingQuery")}></div>
          {@render cancelButton()}
        {/if}
      </div>
    {:else}
      <div class="output-region">
        <OutputLog entries={outputLog} running={consoleRunning} runningAction={cancelButton} />
      </div>
    {/if}
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="grid-region"
      onkeydown={leaveReview}
    >
      <div class="grid-scroll" bind:this={gridScroll}>

        <!-- Siempre montado (aunque no haya filas): asi un filtro sin
             resultados no desarma el grid y el siguiente no vuelve a medir
             ni a mover las columnas. -->
        {#if result.rows.length === 0 && edits.inserted.length === 0}
          <div class="empty-rows">
            <p>{$t("results.noRows")}</p>
            {#if onprevious && !isExecuting}
              <button type="button" class="action-button secondary small" onclick={onprevious.run}>{$t("results.backTo", { step: onprevious.label })}</button>
            {/if}
          </div>
        {/if}
        {#if result}
          <DataGrid
            {quoteString}
            bind:this={grid}
            columns={result.columns}
            rows={result.rows}
            rowOffset={page?.offset ?? 0}
            {columnCatalogInfo}
            editInfo={isExecuting ? null : editInfo}
            {editBlockedReason}
            {edits}
            oncommitcell={commitCell}
            onfillcells={fillSelectedCells}
            oneditblocked={onnotice}
            ondeleterows={deleteSelectedRows}
            onselectionchange={(range) => (gridSelection = range)}
            onselectionsummary={(summary) => (selectionSummary = summary)}
            copyFormat={$copySettings.format}
            copyHeaders={$copySettings.headers}
            copyTableName={editInfo ? `${editInfo.target.schema}.${editInfo.target.table}` : (sourceLabel ?? "")}
            onpasteblock={(row, col, block, fill) => void pasteFromClipboard(row, col, block, fill)}
            findMatches={findOpen ? findResult.matches : []}
            findCurrent={findOpen ? findCurrent : -1}
            {hiddenRows}
            {markedRows}
            {freshColumns}
            compare={compare || reviewing}
            onrevertrow={reviewing ? revertRow : undefined}
            plainHeader={reviewing}
            {filteredColumns}
            onfilter={openColumnFilter}
            filterText={(column) => {
              const filter = columnFilters.get(column);
              return filter ? describeFilter(result.columns[column].name, filter) : null;
            }}
            {authorOf}
            oncellmenu={(cell, at) => void openCellMenu(cell, at)}
            {sort}
            sortable={page?.sortable === true && !isExecuting && !reviewing}
            {onsort}
          />
        {/if}
        {#if reviewing && review === "sql" && reviewSql}
          <div class="review-sql-view"><SqlStatements statements={reviewSql} /></div>
        {/if}
        {#if (isExecuting || reading) && !arriving}
          <div class="busy-overlay running-state" class:now={loading} out:fade={{ duration: 120 }}>
            <Loader size={56} label={$t("results.loadingPage")} />
            {#if isExecuting}{@render cancelButton()}{/if}
          </div>
        {/if}
      </div>
      <!-- El pie: cuantas filas a la izquierda, las paginas al centro (grid de
           tres columnas: no se corren con el texto de los costados) y a la
           derecha lo seleccionado y los cambios. -->
      <div class="status-bar" class:pending={pending > 0} class:reviewing>
        <!-- Segun el ancho de la barra (@container, abajo): las columnas y el
             tiempo se van cayendo; las filas quedan siempre. -->
        {#if !reviewing}
        <span class="stats">
          <!-- Con un filtro (por columna o "Filtrar filas"), cuantas se ven de
               las de esta pagina. Filtradas en la base, en acento: el total y
               las paginas ya son las de los filtros. -->
          {#if hiddenRows && hiddenRows.size > 0}
            <span class="filtered">{$t("results.stats.rowsFiltered", {
              visible: $numberFormat.format(result.rows.length - hiddenRows.size),
              count: $numberFormat.format(result.rows.length),
            })}</span>
          {:else if filteredOnServer && columnFilters.size > 0}
            <span class="filtered" title={$t("results.stats.filteredOnServer")}
              >{$t(result.rows.length === 1 ? "results.stats.rowsOne" : "results.stats.rowsOther", {
                count: $numberFormat.format(result.rows.length),
              })}</span
            >
          {:else}
            {$t(result.rows.length === 1 ? "results.stats.rowsOne" : "results.stats.rowsOther", {
              count: $numberFormat.format(result.rows.length),
            })}
          {/if}<span class="wide-only"
            >{", "}{$t(result.columns.length === 1 ? "results.stats.columnsOne" : "results.stats.columnsOther", {
              count: result.columns.length,
            })}</span
          ><span class="not-narrow">{", "}{result.executionTimeMs} ms</span>
          {#if result.truncated && !page?.pageable}
            <span class="truncated" use:tooltip={$t("results.stats.truncatedTitle")}
              >{", "}{$t("results.stats.truncated")}</span
            >
          {/if}
        </span>
        {/if}
        {#if page && !reviewing}
          <ResultPager
            {page}
            rowCount={result.rows.length}
            hasMore={result.truncated}
            {totalRows}
            {counting}
            busy={isExecuting}
            nextShortcut={nextPageShortcut}
            previousShortcut={previousPageShortcut}
            {onnavigate}
            {oncount}
            {oncancelcount}
            cancelShortcut={cancelQueryKeys}
          />
        {/if}
        <!-- A la derecha: con mas de una celda, cuantas filas y celdas y, si
             hay numeros en columnas numericas, su suma exacta y su promedio,
             escritos como en las celdas; y el encoding de la pestaña al
             final. -->
        <div class="status-right">
          {#if !reviewing && selectionSummary && selectionSummary.cells > 1}
            {@const cells = $t("results.selection.cells", { count: $numberFormat.format(selectionSummary.cells) })}
            {@const { sum, average } = selectionSummary}
            <!-- Tres versiones, de la completa a la minima: se ve la que cabe
                 (@container, abajo). La suma es lo ultimo que se va. -->
            <span class="selection-summary wide-only">
              {$t(selectionSummary.rows === 1 ? "results.stats.rowsOne" : "results.stats.rowsOther", {
                count: $numberFormat.format(selectionSummary.rows),
              })}, {cells}{#if sum !== null}{", "}{$t("results.selection.sum", { value: sum })}{/if}{#if average !== null}{", "}{$t(
                  "results.selection.average",
                  { value: average },
                )}{/if}
            </span>
            <span class="selection-summary medium-only">{cells}{#if sum !== null}{", Σ "}{sum}{/if}</span>
            <span class="selection-summary narrow-only">{sum !== null ? `Σ ${sum}` : cells}</span>
          {/if}
          {#if pending > 0 || canRevert || canRedo}
            <div class="changes">
              {#if pending > 0}
                <span class="count">{$t(pending === 1 ? "results.changes.one" : "results.changes.other", { count: pending })}</span>
              {/if}
              <ToolbarButton
                icon={Undo2}
                label={$t("results.undo")}
                shortcut={shortcutKeys("revert-result-changes")}
                disabled={!canRevert || isExecuting}
                onclick={fromToolbar(undoOrRestore)}
              />
              <ToolbarButton
                icon={Redo2}
                label={$t("shortcuts.redo-result-changes.label")}
                shortcut={shortcutKeys("redo-result-changes")}
                disabled={!canRedo || isExecuting}
                onclick={fromToolbar(() => void redoChanges())}
              />
              {#if reviewing}
                <button type="button" class="review discard" disabled={isExecuting} onclick={ondiscard}>{$t("data.discard")}</button>
                <button type="button" class="review" disabled={isExecuting} use:tooltip={{ label: $t("results.applyChanges"), shortcut: shortcutKeys("submit-result-changes") }} onclick={onpreview}>{$t("results.applyChanges")}</button>
              {:else if pending > 0}
                <button type="button" class="review" disabled={isExecuting} use:tooltip={{ label: $t("results.actions.review"), shortcut: shortcutKeys("submit-result-changes") }} onclick={() => void openReview()}>
                  {$t("results.actions.review")}
                </button>
              {/if}
            </div>
          {/if}
          {#if from}
            <span class="from" use:tooltip={$t("connections.target.result", { name: from.name })}>
              <DriverLogo driver={from.driver} color={from.color} size={13} tile />
              <span class="from-name">{from.name}</span>
              {#if from.environment}<EnvironmentBadge environment={from.environment} />{/if}
            </span>
          {/if}
          {#if fileEncoding && !reviewing}
            <EncodingPicker value={fileEncoding} onchange={onencodingchange} />
          {/if}
        </div>
      </div>
    </div>
  {/if}
  <!-- Sin un resultado con su barra, el encoding igual queda en la misma
       esquina. -->
  {#if fileEncoding && !(showingResult && result?.type === "resultSet")}
    <div class="status-bar minimal">
      <div class="status-right">
        <EncodingPicker value={fileEncoding} onchange={onencodingchange} />
      </div>
    </div>
  {/if}
  {/if}
  </div>
  {#if menu}
    <ContextMenu x={menu.x} y={menu.y} align={menu.align} head={menu.head} items={menu.items} onclose={closeMenu} />
  {/if}
  {#if terminal}
    <div class="terminal-view" class:hidden={!terminalActive}>
      {@render terminal()}
    </div>
  {/if}
</div>

<style>
  .unapplied {
    flex-shrink: 0;
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: 50%;
    background: var(--accent);
  }

  /* Contenedor de sus barras: en un grupo angosto se compactan
     (@container, abajo). */
  .result-pane {
    position: relative;
    container-type: inline-size;
    display: flex;
    min-height: 0;
    height: 100%;
    flex-direction: column;
  }

  /* "Sin filas": sobre el grid vacio (que conserva su encabezado). */
  .empty-rows {
    position: absolute;
    top: 3.5rem;
    left: 0;
    right: 0;
    z-index: 4;
    margin: 0;
    color: color-mix(in srgb, var(--text-secondary) 80%, transparent);
    font-size: 0.8125rem;
    text-align: center;
    pointer-events: none;
    user-select: none;
  }

  .empty-rows p {
    margin: 0 0 var(--space-3);
  }

  .empty-rows button {
    pointer-events: auto;
  }

  .centered {
    display: flex;
    min-height: 0;
    flex: 1;
    align-items: center;
    justify-content: center;
  }

  .empty-state {
    flex-direction: column;
    gap: var(--space-2);
    color: color-mix(in srgb, var(--text-secondary) 70%, transparent);
    font-size: 0.8125rem;
    user-select: none;
  }

  .empty-state :global(svg) {
    opacity: 0.6;
  }

  .spinner {
    width: 1.5rem;
    height: 1.5rem;
    box-sizing: border-box;
    border: 2px solid color-mix(in srgb, var(--text-secondary) 25%, transparent);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation-duration: 2s;
    }
  }

  .strip-tabs {
    display: flex;
    min-width: 0;
    flex: 0 1 auto;
    align-self: stretch;
    align-items: center;
    gap: 2px;
  }

  /* Mas baja que las pestañas y con sus botones alineados a ellas. */
  .result-toolbar {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    height: 2rem;
    padding: 0 var(--space-2) var(--space-1);
    box-sizing: border-box;
    background: var(--surface-content);
    color: var(--text-secondary);
  }

  .result-toolbar .ui-segmented {
    margin-right: auto;
  }

  .result-toolbar .ui-segmented button {
    height: 1.375rem;
    font-size: 0.75rem;
  }

  /* Sin transicion hasta el primer pintado (lib/settleTransitions.ts). */
  .result-tabs:not([data-settled]) .result-tab {
    transition: none;
  }

  /* Lo del resultado sin caja propia. */
  .pane-view {
    display: contents;
  }

  /* La terminal dividida deja ver el marco entre sus tarjetas, no los datos
     que siguen montados debajo. */
  .pane-view.covered {
    visibility: hidden;
  }

  /* El espacio de la terminal: encima de todo el panel, con su propia fila. */
  .terminal-view {
    position: absolute;
    inset: 0;
    z-index: 6;
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
  }

  .terminal-view.hidden {
    display: none;
  }

  .output-region {
    min-height: 0;
    flex: 1;
  }

  .grid-region {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
  }

  /* El cuerpo del resultado va sobre --surface-content: en los temas
     claros es blanco como el editor (en los oscuros, igual que surface). */
  .grid-region {
    background: var(--surface-content);
  }

  .grid-scroll {
    position: relative;
    min-height: 0;
    flex: 1;
    overflow: hidden;
  }

  .running-state {
    flex-direction: column;
    gap: var(--space-3);
  }

  .busy-overlay {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: flex;
    align-items: center;
    justify-content: center;
    background: color-mix(in srgb, var(--surface-content) 72%, transparent);
    /* Una consulta rapida termina antes de que se vea: sin parpadeo. */
    animation: overlay-in 120ms ease 150ms both;
  }

  /* La pidio el agente: el usuario no hizo clic y tiene que ver que empezo. */
  .busy-overlay.now {
    animation-delay: 0ms;
  }


  @keyframes overlay-in {
    from {
      opacity: 0;
    }
  }

  .status-bar {
    display: grid;
    flex-shrink: 0;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: var(--space-3);
    min-height: 2.25rem;
    padding: 0 var(--space-3);
    box-sizing: border-box;
    background: var(--surface-content);
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  /* Siempre en la tercera columna, aunque no haya paginas en el centro. Lo que
     no cabe se recorta. */
  .status-right {
    display: flex;
    grid-column: 3;
    /* Lugar para el anillo de foco, que el recorte cortaria. */
    margin: -4px;
    padding: 4px;
    justify-content: flex-end;
    align-items: center;
    gap: var(--space-3);
    min-width: 0;
    overflow: hidden;
  }

  .changes {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 2px;
  }

  .changes .count {
    margin-right: var(--space-2);
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }

  .review {
    height: 1.5rem;
    margin-left: var(--space-2);
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--accent-solid);
    color: var(--text-on-accent);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }

  .review.discard {
    background: transparent;
    color: var(--text-secondary);
    font-weight: 400;
  }

  .review.discard:hover:not(:disabled) {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .review-sql-view {
    position: absolute;
    z-index: 5;
    inset: 0;
    display: grid;
    background: var(--surface-content);
  }

  .review:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .from {
    display: inline-flex;
    min-width: 0;
    align-items: center;
    gap: var(--space-1);
  }

  .from-name {
    overflow: hidden;
    max-width: 9rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .status-right :global(.encoding) {
    flex-shrink: 0;
    /* Su texto, no su caja, llega al margen de la barra. */
    margin-right: calc(-1 * var(--space-1));
  }

  /* Prioridades por el ancho de la barra: amplio, todo; medio, lo esencial;
     angosto, lo minimo. El encoding se ve siempre. */
  .status-bar {
    container-type: inline-size;
  }

  .medium-only,
  .narrow-only {
    display: none;
  }

  @container (max-width: 52rem) {
    .wide-only {
      display: none;
    }

    .medium-only {
      display: inline;
    }
  }

  @container (max-width: 38rem) {
    .medium-only,
    .not-narrow {
      display: none;
    }

    .narrow-only {
      display: inline;
    }
  }

  /* Con cambios por revisar, angosto: el conteo cede su lugar y despues
     deshacer y rehacer, que siguen en "···" y en el teclado. */
  @container (max-width: 38rem) {
    .status-bar.pending {
      grid-template-columns: 0 auto minmax(0, 1fr);
      column-gap: 0;
    }

    .pending .stats,
    .pending .count {
      display: none;
    }

    .status-bar.pending :global(.pager) {
      grid-column: 2;
    }
  }

  /* Sin paginas que centrar, todo el ancho es de los cambios. */
  .status-bar.reviewing {
    grid-template-columns: 0 0 minmax(0, 1fr);
    column-gap: 0;
  }

  @container (max-width: 27rem) {
    .pending .changes :global(.toolbar-button) {
      display: none;
    }
  }

  .stats .filtered {
    color: var(--accent);
  }

  .selection-summary {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .stats {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .truncated {
    color: var(--danger);
  }
</style>
