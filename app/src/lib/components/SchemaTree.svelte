<script lang="ts">
  import { summarizeError } from "$lib/connections/connectionTest";
  import type { ConnectionFailure } from "$lib/types";
  import { ICON_STROKE_STRONG } from "$lib/iconStroke";
  import { scrollFade } from "$lib/scrollFade";
  import { scheduleTooltipFor, tooltip, type TooltipParams } from "$lib/tooltip";
  import { focusZone } from "$lib/focusZones";
  import { registerCommand } from "$lib/workspace/commands";
  import { focusRow, treeKeys } from "$lib/treeKeys";
  import {
    Bot,
    CopyPlus,
    Eraser,
    Check,
    ChevronDown,
    ChevronRight,
    ChevronsDownUp,
    ChevronsUpDown,
    Copy,
    FileCode,
    FolderOpen,
    LoaderCircle,
    Pin,
    Plus,
    PlugZap,
    Unplug,
    Pencil,
    PencilRuler,
    SquareArrowOutUpRight,
    Trash2,
    PinOff,
    LockOpen,
    PanelLeftClose,
    RefreshCw,
    Search,
    Grid2x2Plus,
    TriangleAlert,
    RotateCw,
    X,
    Ellipsis,
  } from "@lucide/svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import ObjectIcon from "$lib/components/icons/ObjectIcon.svelte";
  import TableIcon from "$lib/components/icons/TableIcon.svelte";
  import type { ObjectKind } from "$lib/components/icons/objectShapes";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import { buildExplorerTree, codeOf, expandableKeys, type ExplorerIcon, type ExplorerNode } from "$lib/connections/explorerTree";
  import { t, type MessageKey } from "$lib/i18n";
  import { menuKeys } from "$lib/menuKeys";
  import type { DatabaseExplorer, ObjectRef } from "$lib/types";
  import { writeClipboard } from "$lib/clipboard";
  import { engineOf } from "$lib/stores/connection";
  import { actionsFor, sameTarget, takenNames, targetOfNode, type ActionKind, type ObjectTarget } from "$lib/objectActions/objectActions";
  import { prefersReducedMotion, unfold } from "$lib/motion";
  import { tick } from "svelte";
  import { tableReferences } from "$lib/connections/tableReferences";
  import TableCard from "$lib/components/TableCard.svelte";
  import RoutineCard from "$lib/components/RoutineCard.svelte";
  import ConnectionCard from "$lib/components/ConnectionCard.svelte";
  import { onPointerAway } from "$lib/pointerAway";
  import TreeChunks from "$lib/components/TreeChunks.svelte";
  import { LONG_LIST } from "$lib/treeWindow";
  import { pinnedTables, tableInSight, togglePinnedTable } from "$lib/stores/pinnedTables";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { getDriver } from "$lib/connections";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { formatShortcutEvent, shortcuts, shortcutUses } from "$lib/stores/shortcuts";

  // Una conexion del espacio.
  interface Root {
    profile: ConnectionProfile;
    explorer: DatabaseExplorer | null;
    connecting: boolean;
    error: ConnectionFailure | "no-password" | null;
    loading: boolean;
  }

  let {
    roots,
    home,
    fixed,
    target,
    refreshing = false,
    hideShortcut = "",
    onrefresh,
    onhide,
    onopenfile,
    onopenfolder,
    onopentable = () => {},
    onedittable = () => {},
    onviewsource = () => {},
    onnewtable = () => {},
    onaction = async () => {},
    onask,
    onschemaschange,
    ondatabasechange,
    onconnect,
    ondisconnect,
    onremove,
    onedit,
    onopenwindow,
    onadd,
    onsearch,
    adding,
  }: {
    roots: Root[];
    // La conexion con la que se abrio la ventana: no se quita, y es la unica
    // que ve el agente.
    home: string;
    // La del espacio propio no se quita de el.
    fixed: string;
    // La de la consola a la vista: "Actualizar" y la marca de tabla a la vista.
    target: string;
    refreshing?: boolean;
    hideShortcut?: string;
    onrefresh: () => void;
    onhide: () => void;
    // Abre un .sql del disco en una pestaña.
    onopenfile: () => void;
    // Abre una carpeta de scripts en el panel de archivos.
    onopenfolder: () => void;
    // Doble clic en una tabla o vista: abrir sus datos en una pestaña.
    onopentable?: (profileId: string, schema: string, name: string) => void;
    // Modificar su definicion.
    onedittable?: (profileId: string, schema: string, name: string) => void;
    // El codigo de una rutina o un trigger, en una pestaña.
    onviewsource?: (profileId: string, object: ObjectRef) => void;
    // Buscar en toda la conexion lo que el filtro no encontro.
    onsearch: (text: string) => void;
    // Diseñar una tabla nueva en un schema.
    onnewtable?: (profileId: string, schema: string) => void;
    // Renombrar (`to`), duplicar, vaciar o eliminar un objeto. Termina cuando
    // se hizo o hay algo que confirmar.
    onaction?: (profileId: string, object: ObjectTarget, kind: ActionKind, to?: string) => Promise<void>;
    // Deja escrito al agente de que tabla se habla.
    onask?: (about: string) => void;
    // Schemas extra a mostrar (el por defecto se incluye siempre).
    onschemaschange: (profileId: string, schemas: string[]) => void;
    // Pasar a otra base (#105): solo en un perfil sin base fija, en un motor
    // donde cada base es otra conexion.
    ondatabasechange: (profileId: string, database: string) => void;
    onconnect: (profileId: string) => void;
    ondisconnect: (profileId: string) => void;
    onremove: (profileId: string) => void;
    onedit: (profileId: string) => void;
    onopenwindow: (profileId: string) => void;
    // Elegir otra conexion para el espacio.
    // Donde abrir el menu de añadir, y si esta abierto.
    onadd: (place: { x: number; y: number }) => void;
    adding: boolean;
  } = $props();

  const rootOf = (profileId: string) => roots.find((root) => root.profile.id === profileId);
  const canSwitchDatabase = (root: Root) =>
    !root.profile.database.trim() && !!root.explorer?.database && root.explorer.availableDatabases.length > 1;


  // Menu del boton de carpeta, anclado debajo del boton.
  let openMenuAt = $state<{ x: number; y: number } | null>(null);
  let moreButton = $state<HTMLButtonElement>();

  function closeMoreMenu() {
    openMenuAt = null;
    moreButton?.focus({ preventScroll: true });
  }

  // Bajo su boton.
  function placeUnder(event: MouseEvent) {
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: rect.left, y: rect.bottom + 4 };
  }

  // Las claves comparten dibujo: el color dice cual es la primaria.
  const objectKind = (icon: Exclude<ExplorerIcon, "pinned">): ObjectKind =>
    icon === "columnPrimaryKey" || icon === "primaryKey" ? "key" : icon;

  const rootKey = (profileId: string) => `${profileId}/connection`;
  const nodeKey = (profileId: string, node: ExplorerNode) => `${profileId}/${node.key}`;

  let filter = $state("");
  // Estado explicito de cada nodo que el usuario abrio o cerro; lo que no
  // esta aca usa el default del nodo (defaultOpen, u openOnFilter con un
  // filtro activo). Sobrevive a recargas del arbol porque las claves son
  // estables (ver ExplorerNode.key).
  let expanded = $state(new Map<string, boolean>());
  // Los selectores de la fila de una conexion: la base (#105, solo en un
  // perfil sin base fija) y los schemas visibles.
  let openPicker = $state<{ profileId: string; kind: "databases" | "schemas" } | null>(null);
  let pickerButton = $state<HTMLElement | null>(null);
  let pickerMenu = $state<HTMLElement>();
  // El menu se dibuja fuera de .tree-scroll: dentro, el scroll y la mascara
  // del desvanecido lo recortaban a una o dos filas (#106). Su posicion sale
  // de la fila de la conexion; abre hacia arriba si abajo no cabe.
  let pickerMenuPlace = $state({ left: 0, right: 0, top: 0, bottom: 0, up: false, maxHeight: 288 });
  const pickerRoot = $derived(openPicker ? rootOf(openPicker.profileId) : undefined);
  const pickerExplorer = $derived(pickerRoot?.explorer ?? null);
  const pickerSchemas = $derived(new Set(pickerExplorer?.schemas.map((objects) => objects.schema) ?? []));

  function placePickerMenu(button: HTMLElement) {
    const row = button.closest(".connection-row");
    if (!row) return;
    // A lo ancho, el de su fila; a lo alto, junto a su boton.
    const rect = row.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    const gap = 4;
    const margin = 8;
    const below = window.innerHeight - box.bottom - gap - margin;
    const above = box.top - gap - margin;
    const up = below < 160 && above > below;
    pickerMenuPlace = {
      left: rect.left + 8,
      right: window.innerWidth - rect.right + 4,
      top: box.bottom + gap,
      bottom: window.innerHeight - box.top + gap,
      up,
      maxHeight: Math.min(288, up ? above : below),
    };
  }

  function togglePicker(event: MouseEvent, profileId: string, kind: "databases" | "schemas") {
    const same = openPicker?.profileId === profileId && openPicker.kind === kind;
    pickerButton = event.currentTarget as HTMLElement;
    if (!same) placePickerMenu(pickerButton);
    openPicker = same ? null : { profileId, kind };
  }

  function chooseDatabase(database: string) {
    const picked = openPicker;
    pickerButton?.focus({ preventScroll: true });
    openPicker = null;
    if (picked && database !== pickerExplorer?.database) ondatabasechange(picked.profileId, database);
  }

  const filtering = $derived(filter.trim() !== "");

  // Por que no abrio, para el globo de «Reintentar».
  function failureTitle({ profile, error }: Root): TooltipParams {
    if (error === "no-password" || !error) return $t("connections.target.noPassword", { name: profile.name });
    const summary = summarizeError(error, profile, $t);
    return { label: summary.title, note: summary.lines.map((line) => line.value).join("\n"), heading: true };
  }

  // Filtrar tambien encuentra conexiones: la que se llama asi se ve con todo lo
  // suyo; de las demas, las que tienen algo que coincide.
  const namedLikeFilter = (profile: ConnectionProfile) =>
    filtering && roots.length > 1 && profile.name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase());

  const trees = $derived(
    new Map(
      roots.map(({ profile, explorer }) => [
        profile.id,
        explorer ? buildExplorerTree(explorer, namedLikeFilter(profile) ? "" : filter, $pinnedTables[profile.id] ?? [], $t("explorer.pinned")) : [],
      ]),
    ),
  );

  const shownRoots = $derived(
    filtering && roots.length > 1
      ? roots.filter(({ profile }) => namedLikeFilter(profile) || (trees.get(profile.id)?.length ?? 0) > 0)
      : roots,
  );

  const nothingFound = $derived(filtering && roots.some(({ explorer }) => explorer) && [...trees.values()].every((nodes) => nodes.length === 0));

  // Fijar / desfijar una tabla: el alfiler de la fila o Alt+P con la
  // fila enfocada.
  const PIN_KEYS = "Alt+P";

  function togglePin(profileId: string, node: ExplorerNode) {
    if (node.relation) togglePinnedTable(profileId, node.relation.schema, node.relation.name);
  }

  // Con la fila de una tabla o vista enfocada: Alt+P la fija y Ctrl+Enter abre
  // sus datos (el SELECT, como el doble clic). Enter es el de la fila: abre
  // o cierra su estructura en el arbol. En una rutina o un trigger, abre su
  // codigo; el de una vista, con el atajo de ver una definicion.
  const codeShortcut = $derived($shortcuts.find((shortcut) => shortcut.id === "open-table-definition"));
  const codeKeys = $derived(codeShortcut?.keys ?? "");

  function onRowKeydown(event: KeyboardEvent, profileId: string, node: ExplorerNode) {
    if ((event.key === "F2" || event.key === "Delete") && !(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)) {
      const kind = event.key === "F2" ? "rename" : "drop";
      const object = targetOfNode(node);
      if (!object || event.repeat || !actionsOf(profileId, object).includes(kind)) return;
      event.preventDefault();
      event.stopPropagation();
      start(profileId, node, object, kind);
      return;
    }
    if (node.source && event.key === "Enter" && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      onviewsource(profileId, node.source);
      return;
    }
    if (!node.relation) return;
    if (node.icon === "table" && formatShortcutEvent(event) === "Ctrl+F6") {
      event.preventDefault();
      onedittable(profileId, node.relation.schema, node.relation.name);
      return;
    }
    const code = codeOf(node);
    if (code && codeShortcut && shortcutUses(codeShortcut, formatShortcutEvent(event) ?? "")) {
      event.preventDefault();
      event.stopPropagation();
      onviewsource(profileId, code);
      return;
    }
    if (formatShortcutEvent(event) === PIN_KEYS) {
      event.preventDefault();
      togglePin(profileId, node);
      return;
    }
    if (event.altKey || event.shiftKey) return;
    const mod = event.ctrlKey || event.metaKey;
    if ((mod && event.key === "Enter") || (!mod && event.key === "F4")) {
      event.preventDefault();
      onopentable(profileId, node.relation.schema, node.relation.name);
    }
  }

  // --- Renombrar, duplicar, vaciar y eliminar --------------------------------
  const actionsOf = (profileId: string, object: ObjectTarget) => actionsFor(object.kind, engineOf(rootOf(profileId)?.explorer ?? null));

  function start(profileId: string, node: ExplorerNode, object: ObjectTarget, kind: ActionKind) {
    hideCard();
    if (kind === "rename") void startRename(profileId, node, object);
    else void onaction(profileId, object, kind);
  }

  // El nombre se escribe en su fila. Mientras el servidor contesta, `sent`.
  let renaming = $state<{ key: string; profileId: string; object: ObjectTarget; value: string; taken: boolean; sent: boolean } | null>(null);
  let renameInput = $state<HTMLInputElement>();

  async function startRename(profileId: string, node: ExplorerNode, object: ObjectTarget) {
    if (renaming?.sent) return;
    renaming = { key: nodeKey(profileId, node), profileId, object, value: object.name, taken: false, sent: false };
    await tick();
    renameInput?.focus();
    renameInput?.select();
  }

  // Del filtro a lo encontrado, y Esc lo limpia.
  function onFilterKeydown(event: KeyboardEvent) {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowDown" || event.key === "Enter") {
      event.preventDefault();
      const row = (filter && treeList?.querySelector<HTMLElement>(".row-wrap.relation > .row")) || treeList?.querySelector<HTMLElement>(".row");
      focusRow(row || undefined);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (filter) filter = "";
      else void focusZone("editor");
    }
  }

  function rowOfKey(key: string): HTMLElement | undefined {
    return [...(treeList?.querySelectorAll<HTMLElement>("[data-node]") ?? [])].find((row) => row.dataset.node === key);
  }

  async function finishRename(save: boolean, refocus = true) {
    const current = renaming;
    if (!current || current.sent) return;
    const to = current.value.trim();
    if (!save || !to || to === current.object.name) {
      renaming = null;
      await tick();
      if (refocus) focusRow(rowOfKey(current.key));
      return;
    }
    const objects = rootOf(current.profileId)?.explorer?.schemas.find(({ schema }) => schema === current.object.schema);
    if (takenNames(objects, current.object.kind).has(to)) {
      renaming = { ...current, taken: true };
      return;
    }
    renaming = { ...current, value: to, sent: true };
    await tick();
    focusRow(rowOfKey(current.key));
    try {
      await onaction(current.profileId, current.object, "rename", to);
    } finally {
      renaming = null;
    }
  }

  // Lo que acaba de pasar con una fila: se cierra al eliminar y destella al
  // cambiar.
  let treeList = $state<HTMLElement>();
  let mark = $state<{ profileId: string; object: ObjectTarget; effect: "gone" | "changed" } | null>(null);
  const markOf = (profileId: string, node: ExplorerNode) => {
    if (mark?.profileId !== profileId) return null;
    const object = targetOfNode(node);
    return object && sameTarget(object, mark.object) ? mark.effect : null;
  };
  const treeRows = () => [...(treeList?.querySelectorAll<HTMLElement>(".row") ?? [])];

  // Cierra la fila y, cuando el catalogo ya no la tiene, el foco pasa a la que
  // ocupa su lugar.
  export async function leave(profileId: string, object: ObjectTarget, refresh: () => Promise<void>) {
    mark = { profileId, object, effect: "gone" };
    await tick();
    const at = treeRows().findIndex((row) => row.closest("[data-mark]"));
    try {
      await Promise.all([refresh(), new Promise((done) => setTimeout(done, prefersReducedMotion() ? 0 : 200))]);
    } finally {
      mark = null;
    }
    await tick();
    const rows = treeRows();
    if (at >= 0 && freeFocus()) focusRow(rows[Math.min(at, rows.length - 1)]);
  }

  // El objeto cambio o es nuevo: se señala y recibe el foco.
  export async function reveal(profileId: string, object: ObjectTarget, refresh: () => Promise<void>) {
    await refresh();
    const mine = (mark = { profileId, object, effect: "changed" as const });
    await tick();
    const row = treeList?.querySelector<HTMLElement>('[data-mark="changed"]:not([data-pinned]) > .row');
    if (row && freeFocus()) focusRow(row);
    setTimeout(() => {
      if (mark?.object === mine.object) mark = null;
    }, 1200);
  }

  // Despliega hasta el objeto, lo señala y le da el foco.
  export async function show(profileId: string, object: ObjectTarget) {
    filter = "";
    await tick();
    const same = (node: ExplorerNode) => {
      const other = targetOfNode(node);
      return !!other && sameTarget(other, object);
    };
    const schema = trees.get(profileId)?.find((node) => node.key === `schema:${object.schema}`);
    const folder = schema?.children?.find((node) => node.children?.some(same));
    const node = folder?.children?.find(same);
    if (!schema || !folder || !node) return;
    const next = new Map(expanded);
    for (const key of [rootKey(profileId), nodeKey(profileId, schema), nodeKey(profileId, folder)]) next.set(key, true);
    expanded = next;
    await tick();
    // En una lista larga su fila se pinta al llegar a ella, y mientras la
    // carpeta se despliega todavia no se puede llegar.
    const key = nodeKey(profileId, node);
    const items = folder.children!;
    const above = items.length > LONG_LIST ? items.slice(0, items.indexOf(node)).reduce((sum, item) => sum + rowsOf(profileId, item), 0) : 0;
    const rowHeight = 1.5 * parseFloat(getComputedStyle(document.documentElement).fontSize);
    for (let frame = 0; frame < 60; frame++) {
      const row = rowOfKey(key);
      const scroller = treeList?.closest(".tree-scroll");
      const list = rowOfKey(nodeKey(profileId, folder))?.closest("li")?.querySelector("ul");
      if (!scroller || !list) return;
      const view = scroller.getBoundingClientRect();
      const top = row?.getBoundingClientRect().top ?? list.getBoundingClientRect().top + above * rowHeight;
      if (row && top >= view.top && top + rowHeight <= view.bottom) {
        focusRow(row);
        break;
      }
      scroller.scrollTop += top - view.top - view.height / 2;
      await new Promise(requestAnimationFrame);
    }
    const mine = (mark = { profileId, object, effect: "changed" as const });
    setTimeout(() => {
      if (mark?.object === mine.object) mark = null;
    }, 1200);
  }

  // Si mientras tanto se fue a escribir a otra parte, el foco es de alla.
  const freeFocus = () => document.activeElement === document.body || !!treeList?.contains(document.activeElement);

  const ACTION_ICONS = { rename: Pencil, duplicate: CopyPlus, truncate: Eraser, drop: Trash2 };
  const actionItems = (profileId: string, node: ExplorerNode): ContextMenuItem[] => {
    const object = targetOfNode(node);
    if (!object) return [];
    return actionsOf(profileId, object).map((kind, index) => ({
      label: $t(`actions.${kind}`),
      icon: ACTION_ICONS[kind],
      shortcut: kind === "rename" ? "F2" : kind === "drop" ? $t("actions.deleteKey") : undefined,
      separatorBefore: index === 0,
      danger: kind === "drop",
      action: () => start(profileId, node, object, kind),
    }));
  };

  // --- Menu y ficha de una tabla --------------------------------------------
  let tableMenu = $state<{ x: number; y: number; profileId: string; node: ExplorerNode; row: HTMLElement } | null>(null);
  const tableItems = $derived.by((): ContextMenuItem[] => {
    if (!tableMenu) return [];
    const { node, profileId } = tableMenu;
    const { source } = node;
    if (source)
      return [
        { label: $t("source.view"), icon: FileCode, shortcut: "Enter", action: () => onviewsource(profileId, source) },
        { label: $t("explorer.menu.copyName"), icon: Copy, action: () => void writeClipboard(source.name) },
        ...actionItems(profileId, node),
      ];
    if (!node.relation) return [];
    const { schema, name } = node.relation!;
    const code = codeOf(node);
    return [
      { label: $t("explorer.menu.open"), icon: TableIcon, shortcut: "Ctrl+Enter", action: () => onopentable(profileId, schema, name) },
      ...(code ? [{ label: $t("source.view"), icon: FileCode, shortcut: codeKeys, action: () => onviewsource(profileId, code) }] : []),
      ...(node.icon === "table" ? [{ label: $t("tableDesign.editTitle"), icon: PencilRuler, shortcut: "Ctrl+F6", action: () => onedittable(profileId, schema, name) }] : []),
      { label: $t("explorer.menu.copyName"), icon: Copy, action: () => void writeClipboard(name) },
      { label: $t(node.pinned ? "explorer.menu.unpin" : "explorer.menu.pin"), icon: node.pinned ? PinOff : Pin, shortcut: PIN_KEYS, action: () => togglePin(profileId, node) },
      ...(onask && profileId === home ? [{ label: $t("grid.cell.ask"), icon: Bot, separatorBefore: true, action: () => onask($t("explorer.menu.about", { table: `${schema}.${name}` })) }] : []),
      ...actionItems(profileId, node),
    ];
  });

  function openTableMenu(event: MouseEvent, profileId: string, node: ExplorerNode) {
    if (!node.relation && !node.source) return;
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    hideCard();
    const row = event.currentTarget as HTMLElement;
    row.focus({ preventScroll: true });
    const box = row.getBoundingClientRect();
    // Con la tecla de menu no hay puntero: sale bajo la fila.
    const pointed = event.clientX > 0 && event.clientY >= box.top && event.clientY <= box.bottom;
    tableMenu = { x: pointed ? event.clientX : box.left + 24, y: pointed ? event.clientY : box.bottom, profileId, node, row };
  }

  function closeTableMenu() {
    const row = tableMenu?.row;
    tableMenu = null;
    if (row?.isConnected) row.focus({ preventScroll: true });
  }

  // Con la fila desplegada ya se ven sus columnas.
  const CARD_DELAY_MS = 600;
  // Sin nodo, la ficha es de la conexion.
  let card = $state<{ profileId: string; node: ExplorerNode | null; row: HTMLElement } | null>(null);
  let cardTimer: ReturnType<typeof setTimeout> | undefined;
  const cardRoot = $derived(card && !card.node ? rootOf(card.profileId) : null);
  const cardExplorer = $derived(card ? (rootOf(card.profileId)?.explorer ?? null) : null);
  const cardTable = $derived.by(() => {
    const relation = card?.node?.relation;
    return relation ? cardExplorer?.schemas.find(({ schema }) => schema === relation.schema)?.tables.find(({ name }) => name === relation.name) : undefined;
  });

  const hasCard = (node: ExplorerNode) => !!node.relation || !!node.routine?.parameters?.length || !!node.routine?.returnType;

  // Lo que no tiene ficha: el nombre y, debajo, su comentario o lo que la fila corta.
  const hintOf = (node: ExplorerNode) =>
    hasCard(node) ? null : { label: labelOf(node), note: node.title ?? node.detail, heading: true, focus: false, whenCut: !node.title };

  function hideCard() {
    clearTimeout(cardTimer);
    card = null;
  }

  function cardFor(event: PointerEvent, profileId: string, node: ExplorerNode | null) {
    if (tableMenu || (node && (!hasCard(node) || isOpen(profileId, node)))) return;
    const row = event.currentTarget as HTMLElement;
    clearTimeout(cardTimer);
    // Con una a la vista, la siguiente no espera.
    cardTimer = setTimeout(() => (card = { profileId, node, row }), card ? 120 : CARD_DELAY_MS);
  }

  // Sin puntero, la ficha de la fila con el foco se pide con su atajo.
  function toggleCard(): boolean {
    const row = document.activeElement as HTMLElement | null;
    if (!row || !treeList?.contains(row)) return false;
    const profileId = row.closest<HTMLElement>("[data-profile]")?.dataset.profile;
    if (card) hideCard();
    else if (profileId) card = { profileId, node: null, row };
    else {
      for (const root of shownRoots) {
        const node = findNode(trees.get(root.profile.id) ?? [], (candidate) => nodeKey(root.profile.id, candidate) === row.dataset.node);
        if (!node) continue;
        if (hasCard(node)) card = { profileId: root.profile.id, node, row };
        else {
          const hint = hintOf(node);
          if (hint) scheduleTooltipFor(row, { ...hint, whenCut: false });
        }
        break;
      }
    }
    return true;
  }

  function findNode(nodes: ExplorerNode[], matches: (node: ExplorerNode) => boolean): ExplorerNode | null {
    for (const node of nodes) {
      const found = matches(node) ? node : findNode(node.children ?? [], matches);
      if (found) return found;
    }
    return null;
  }

  $effect(() => registerCommand("diagnostic-details", "explorer", toggleCard));

  function leaveCard() {
    clearTimeout(cardTimer);
    if (card) cardTimer = setTimeout(hideCard, 100);
  }
  $effect(() => () => clearTimeout(cardTimer));
  $effect(() => onPointerAway(hideCard));

  const inSight = (profileId: string, node: ExplorerNode) =>
    profileId === target && !!node.relation && $tableInSight?.schema === node.relation.schema && $tableInSight.name === node.relation.name;

  function isOpen(profileId: string, node: ExplorerNode): boolean {
    const explicit = expanded.get(nodeKey(profileId, node));
    if (explicit !== undefined) return explicit;
    return filtering ? !!node.openOnFilter : !!node.defaultOpen;
  }

  // Filas que ocupa un nodo con lo que tenga desplegado.
  function rowsOf(profileId: string, node: ExplorerNode): number {
    if (!node.children?.length || !isOpen(profileId, node)) return 1;
    return node.children.reduce((sum, child) => sum + rowsOf(profileId, child), 1);
  }

  // Con muchas conexiones, solo la de la consola a la vista nace desplegada.
  const MANY_ROOTS = 8;

  // Sin conectar, la raiz no tiene nada que mostrar.
  function isRootOpen(root: Root): boolean {
    const id = root.profile.id;
    return !!root.explorer && (expanded.get(rootKey(id)) ?? (roots.length <= MANY_ROOTS || id === target || (filtering && !namedLikeFilter(root.profile))));
  }

  function toggle(key: string, open: boolean) {
    const next = new Map(expanded);
    next.set(key, !open);
    expanded = next;
  }

  // Desplegar una sin conectar la conecta.
  function toggleRoot(root: Root) {
    if (root.explorer) return toggle(rootKey(root.profile.id), isRootOpen(root));
    const next = new Map(expanded);
    next.delete(rootKey(root.profile.id));
    expanded = next;
    if (!root.connecting) onconnect(root.profile.id);
  }

  // Un solo boton alterna entre colapsar y expandir. "Expandir" llega hasta
  // las carpetas por tipo (tables, views...) sin abrir el interior de cada
  // tabla, que con cientos de tablas seria ilegible.
  const anyOpen = $derived(
    roots.some((root) =>
      isRootOpen(root) &&
      (trees.get(root.profile.id) ?? []).some(
        (node) => isOpen(root.profile.id, node) && node.children?.some((child) => isOpen(root.profile.id, child)),
      ),
    ),
  );

  const panelItems = $derived([
    { label: anyOpen ? $t("explorer.collapseAll") : $t("explorer.expandAll"), icon: anyOpen ? ChevronsDownUp : ChevronsUpDown, action: () => setAll(!anyOpen) },
    { label: $t("explorer.open.file"), icon: FileCode, separatorBefore: true, action: onopenfile },
    { label: $t("explorer.open.folder"), icon: FolderOpen, action: onopenfolder },
    { label: $t("explorer.hide.label"), icon: PanelLeftClose, separatorBefore: true, shortcut: hideShortcut || undefined, action: onhide },
  ]);

  function setAll(open: boolean) {
    if (!open) filter = "";
    const next = new Map<string, boolean>();
    for (const { profile } of roots) {
      next.set(rootKey(profile.id), open);
      for (const key of expandableKeys(trees.get(profile.id) ?? [], open ? 1 : undefined)) next.set(`${profile.id}/${key}`, open);
    }
    expanded = next;
  }

  function toggleSchema(schema: string) {
    if (!openPicker || !pickerExplorer || schema === pickerExplorer.defaultSchema) return;
    const extra = pickerExplorer.schemas
      .map((objects) => objects.schema)
      .filter((name) => name !== pickerExplorer.defaultSchema && name !== schema);
    if (!pickerSchemas.has(schema)) extra.push(schema);
    onschemaschange(openPicker.profileId, extra);
  }

  // --- Menu de un schema ----------------------------------------------------
  let schemaMenu = $state<{ x: number; y: number; profileId: string; schema: string; row: HTMLElement } | null>(null);
  const newTable = (profileId: string, schema: string): ContextMenuItem => ({ label: $t("tableDesign.title"), icon: Grid2x2Plus, action: () => onnewtable(profileId, schema) });

  function openNodeMenu(event: MouseEvent, profileId: string, node: ExplorerNode) {
    if (node.icon !== "schema") return openTableMenu(event, profileId, node);
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    hideCard();
    const row = event.currentTarget as HTMLElement;
    row.focus({ preventScroll: true });
    const box = row.getBoundingClientRect();
    const pointed = event.clientX > 0 && event.clientY >= box.top && event.clientY <= box.bottom;
    schemaMenu = { x: pointed ? event.clientX : box.left + 24, y: pointed ? event.clientY : box.bottom, profileId, schema: node.label, row };
  }

  function closeSchemaMenu() {
    const row = schemaMenu?.row;
    schemaMenu = null;
    if (row?.isConnected) row.focus({ preventScroll: true });
  }

  // --- Menu de una conexion -------------------------------------------------
  let rootMenu = $state<{ x: number; y: number; profileId: string; row: HTMLElement | null } | null>(null);
  const rootItems = $derived.by((): ContextMenuItem[] => {
    const root = rootMenu ? rootOf(rootMenu.profileId) : undefined;
    if (!root) return [];
    const id = root.profile.id;
    return [
      root.explorer
        ? { label: $t("explorer.connection.disconnect"), icon: Unplug, action: () => ondisconnect(id) }
        : { label: $t("explorer.connection.connect"), icon: PlugZap, disabled: root.connecting, action: () => onconnect(id) },
      ...(root.explorer?.defaultSchema ? [newTable(id, root.explorer.defaultSchema)] : []),
      { label: $t("explorer.connection.edit"), icon: Pencil, action: () => onedit(id) },
      { label: $t("explorer.connection.window"), icon: SquareArrowOutUpRight, action: () => onopenwindow(id) },
      ...(id === fixed ? [] : [{ label: $t("explorer.connection.remove"), icon: Trash2, separatorBefore: true, action: () => onremove(id) }]),
    ];
  });

  function openRootMenu(event: MouseEvent, profileId: string) {
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    const row = event.currentTarget as HTMLElement;
    const box = row.getBoundingClientRect();
    const pointed = event.clientX > 0 && event.clientY >= box.top && event.clientY <= box.bottom;
    rootMenu = { x: pointed ? event.clientX : box.left + 24, y: pointed ? event.clientY : box.bottom, profileId, row };
  }

  function closeRootMenu() {
    const row = rootMenu?.row;
    rootMenu = null;
    if (row?.isConnected) row.focus({ preventScroll: true });
  }

  function closePickerOnOutsideClick(event: PointerEvent) {
    const clicked = event.target as Element;
    if (openPicker && !clicked.closest?.(".schema-picker") && !pickerMenu?.contains(clicked)) openPicker = null;
  }

  // Fijo en la ventana: si el arbol se desplaza o la ventana cambia, el menu
  // se cerraria lejos de su fila, asi que se cierra.
  function closePicker() {
    openPicker = null;
  }

  function closePickerOnEscape(event: KeyboardEvent) {
    if (!openPicker || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    pickerButton?.focus();
    openPicker = null;
  }

  // Las carpetas de categoria llevan un nombre interno en ingles: se traduce al pintar.
  const FOLDER_KEYS: Record<string, MessageKey> = {
    tables: "explorer.folder.tables",
    views: "explorer.folder.views",
    "materialized views": "explorer.folder.materializedViews",
    routines: "explorer.folder.routines",
    columns: "explorer.folder.columns",
    keys: "explorer.folder.keys",
    "foreign keys": "explorer.folder.foreignKeys",
    indexes: "explorer.folder.indexes",
  };
  const labelOf = $derived((node: ExplorerNode) => {
    const key = node.icon === "folder" ? FOLDER_KEYS[node.label] : undefined;
    return key ? $t(key) : node.label;
  });
</script>

<svelte:window onpointerdown={closePickerOnOutsideClick} onresize={closePicker} onkeydown={closePickerOnEscape} />

{#if openMenuAt}
  <ContextMenu
    x={openMenuAt.x}
    y={openMenuAt.y}
    label={$t("explorer.more")}
    items={panelItems}
    onclose={closeMoreMenu}
  />
{/if}

{#if rootMenu}
  <ContextMenu x={rootMenu.x} y={rootMenu.y} head={{ title: rootOf(rootMenu.profileId)?.profile.name ?? "" }} items={rootItems} onclose={closeRootMenu} />
{/if}


{#if schemaMenu}
  {@const { x, y, profileId, schema } = schemaMenu}
  <ContextMenu {x} {y} head={{ title: schema }} items={[newTable(profileId, schema)]} onclose={closeSchemaMenu} />
{/if}

{#if tableMenu}
  {@const { x, y, node } = tableMenu}
  <ContextMenu
    {x}
    {y}
    head={{ title: node.label, detail: node.relation?.schema ?? node.source?.schema }}
    items={tableItems}
    onclose={closeTableMenu}
  />
{/if}

{#if card && cardRoot}
  <ConnectionCard
    profile={cardRoot.profile}
    database={cardRoot.explorer?.database || cardRoot.profile.database || null}
    server={cardRoot.explorer?.context.server.label ?? null}
    tls={cardRoot.explorer?.tls ?? null}
    anchor={card.row}
  />
{:else if card && cardTable && cardExplorer}
  <TableCard table={cardTable} references={tableReferences(cardTable, cardExplorer.schemas)} anchor={card.row} />
{:else if card?.node?.routine}
  <RoutineCard routine={card.node.routine} anchor={card.row} />
{/if}

{#snippet chevron(open: boolean)}
  <ChevronRight size={14} class={open ? "chevron open" : "chevron"} aria-hidden="true" />
{/snippet}

<!-- place: su lugar en una lista larga, que no esta entera en el DOM. -->
{#snippet treeNode(profileId: string, node: ExplorerNode, depth: number, place?: { index: number; size: number })}
  {@const hasChildren = !!node.children && node.children.length > 0}
  {@const open = hasChildren && isOpen(profileId, node)}
  {@const edit = renaming?.key === nodeKey(profileId, node) ? renaming : null}
  <li role="treeitem" aria-expanded={hasChildren ? open : undefined} aria-selected="false" aria-posinset={place && place.index + 1} aria-setsize={place?.size}>
    <div
      class="row-wrap"
      class:relation={!!node.relation}
      class:in-sight={inSight(profileId, node)}
      data-mark={markOf(profileId, node)}
      data-pinned={node.key.startsWith("pinned/") ? "" : undefined}
    >
    {#if edit && !edit.sent}
      <div class="row editing" class:leaf={!hasChildren} style:--depth={depth}>
        {#if hasChildren}{@render chevron(open)}{/if}
        <ObjectIcon kind={objectKind(node.icon as Exclude<ExplorerIcon, "pinned">)} class={`node-icon icon-${node.icon}`} />
        <input
          class="rename"
          type="text"
          aria-label={$t("actions.newName")}
          aria-invalid={edit.taken}
          aria-describedby={edit.taken ? "rename-taken" : undefined}
          autocomplete="off"
          spellcheck="false"
          bind:this={renameInput}
          value={edit.value}
          oninput={(event) => (renaming = { ...edit, value: event.currentTarget.value, taken: false })}
          onkeydown={(event) => {
            event.stopPropagation();
            if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
            event.preventDefault();
            void finishRename(event.key === "Enter");
          }}
          onblur={() => void finishRename(false, false)}
        />
      </div>
      {#if edit.taken}<p class="taken" id="rename-taken" role="alert" style:--depth={depth}>{$t("actions.taken")}</p>{/if}
    {:else if hasChildren}
      <button
        type="button"
        class="row"
        data-node={nodeKey(profileId, node)}
        style:--depth={depth}
        use:tooltip={hintOf(node)}
        aria-current={inSight(profileId, node) ? "true" : undefined}
        onclick={() => {
          hideCard();
          toggle(nodeKey(profileId, node), open);
        }}
        onpointerenter={(event) => cardFor(event, profileId, node)}
        onpointerleave={leaveCard}
        oncontextmenu={(event) => openNodeMenu(event, profileId, node)}
        onkeydown={(event) => {
          hideCard();
          onRowKeydown(event, profileId, node);
        }}
        ondblclick={() => {
          if (!node.relation) return;
          // El doble clic ya alterno dos veces (abrio y cerro): se deja como
          // estaba y se abre la tabla.
          onopentable(profileId, node.relation.schema, node.relation.name);
        }}
      >
        {@render chevron(open)}
        {@render nodeContent(node, edit?.value)}
      </button>
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="row leaf"
        data-node={nodeKey(profileId, node)}
        style:--depth={depth}
        use:tooltip={hintOf(node)}
        onpointerenter={(event) => cardFor(event, profileId, node)}
        onpointerleave={leaveCard}
        oncontextmenu={(event) => openNodeMenu(event, profileId, node)}
        onkeydown={(event) => {
          hideCard();
          onRowKeydown(event, profileId, node);
        }}
        ondblclick={() => {
          hideCard();
          if (node.source) onviewsource(profileId, node.source);
          else if (node.relation) onopentable(profileId, node.relation.schema, node.relation.name);
        }}
      >
        {@render nodeContent(node, edit?.value)}
      </div>
    {/if}
    {#if node.relation && (!edit || edit.sent)}
      <button
        type="button"
        class="pin-toggle"
        class:on={node.pinned}
        tabindex="-1"
        use:tooltip={node.pinned ? $t("explorer.unpin") : $t("explorer.pin")}
        onclick={() => togglePin(profileId, node)}
      >
        {#if node.key.startsWith("pinned/")}
          <PinOff size={12} aria-hidden="true" />
        {:else}
          <Pin size={12} aria-hidden="true" />
        {/if}
      </button>
    {/if}
    </div>

    {#if open}
      {@const children = node.children ?? []}
      <ul role="group" transition:unfold>
        {#if children.length > LONG_LIST}
          <TreeChunks items={children} rowsOf={(child) => rowsOf(profileId, child)}>
            {#snippet row(child, index)}
              {@render treeNode(profileId, child, depth + 1, { index, size: children.length })}
            {/snippet}
          </TreeChunks>
        {:else}
          {#each children as child (child.key)}
            {@render treeNode(profileId, child, depth + 1)}
          {/each}
        {/if}
      </ul>
    {/if}
  </li>
{/snippet}

{#snippet nodeContent(node: ExplorerNode, sent?: string)}
  {#if node.icon === "pinned"}
    <Pin size={13} class="node-icon icon-pinned" aria-hidden="true" />
  {:else}
    <ObjectIcon kind={objectKind(node.icon)} class={`node-icon icon-${node.icon}`} />
  {/if}
  <span class="label" class:sent={sent !== undefined}>{sent ?? labelOf(node)}</span>
  {#if node.count !== undefined}
    <span class="count">{node.count}</span>
  {/if}
  {#if node.detail}
    <span class="detail">{node.detail}</span>
  {/if}
  {#if node.warnings}
    <span class="warning" use:tooltip={node.warnings.join("\n")}>
      <TriangleAlert size={12} aria-label={$t("explorer.schema.warnings")} />
    </span>
  {/if}
{/snippet}

<div class="schema-tree">
  <header class="explorer-header">
    <span class="explorer-title">{$t("explorer.title")}</span>
    <div class="explorer-actions">
      <button
        type="button"
        class="action"
        use:tooltip={$t("explorer.connection.add")}
        aria-label={$t("explorer.connection.add")}
        aria-haspopup="menu"
        aria-expanded={adding}
        onclick={(event) => onadd(placeUnder(event))}
      >
        <Plus size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        class="action"
        class:spinning={refreshing}
        use:tooltip={$t("explorer.refresh")}
        aria-label={$t("explorer.refresh.label")}
        disabled={refreshing || !rootOf(target)?.explorer}
        onclick={onrefresh}
      >
        <RefreshCw size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        class="action"
        use:tooltip={$t("explorer.more")}
        aria-label={$t("explorer.more")}
        aria-haspopup="menu"
        aria-expanded={openMenuAt !== null}
        bind:this={moreButton}
        onclick={(event) => (openMenuAt = placeUnder(event))}
      >
        <Ellipsis size={15} aria-hidden="true" />
      </button>
    </div>
  </header>

  <div class="filter">
    <Search size={14} class="filter-icon" aria-hidden="true" />
    <input
      type="text"
      placeholder={$t("explorer.filter.placeholder")}
      aria-label={$t("explorer.filter.label")}
      bind:value={filter}
      onkeydown={onFilterKeydown}
    />
    {#if filter}
      <button type="button" class="clear-filter" aria-label={$t("explorer.filter.clear")} onclick={() => (filter = "")}>
        <X size={12} aria-hidden="true" />
      </button>
    {/if}
  </div>

  <nav class="tree-scroll" aria-label={$t("explorer.tree.label")} use:scrollFade onscroll={() => {
    closePicker();
    hideCard();
  }}>
    {#if roots.length === 0}
      <button type="button" class="add-first" onclick={(event) => onadd(placeUnder(event))}>{$t("explorer.connection.add")}</button>
    {/if}
    {#if roots.length > 0 && shownRoots.length === 0}<p class="empty">{$t("explorer.tree.noMatches")}</p>{/if}
    <ul class="tree" role="tree" use:treeKeys bind:this={treeList}>
      {#each shownRoots as root (root.profile.id)}
        {@const id = root.profile.id}
        {@const explorer = root.explorer}
        {@const rootOpen = isRootOpen(root)}
        {@const nodes = trees.get(id) ?? []}
        <li role="treeitem" aria-expanded={rootOpen} aria-selected="false">
          <div class="connection-row" class:many={roots.length > 1} class:production={root.profile.environment === "production"} class:offline={!explorer} data-profile={id}>
            <button
              type="button"
              class="row"
              style:--depth={0}
              onpointerenter={(event) => cardFor(event, id, null)}
              onpointerleave={leaveCard}
              onclick={() => {
                hideCard();
                toggleRoot(root);
              }}
              oncontextmenu={(event) => {
                hideCard();
                openRootMenu(event, id);
              }}
            >
              {@render chevron(rootOpen)}
              <span class="engine">
                <DriverLogo driver={root.profile.driver} color={root.profile.color} size={15} tile />
                <span class="sr-only">{getDriver(root.profile.driver).name}</span>
                {#if explorer}<span class="connected" role="img" aria-label={$t("explorer.connected")}></span>{/if}
              </span>
              <span class="label strong">{root.profile.name}</span>
              {#if root.profile.environment}
                <EnvironmentBadge environment={root.profile.environment} />
              {/if}
              {#if explorer?.tls.encrypted === false}
                <span class="warning">
                  <LockOpen size={12} aria-label={$t("explorer.unencrypted.label")} />
                </span>
              {/if}
              {#if root.connecting}
                <LoaderCircle size={12} class="spin" aria-label={$t("connections.connecting")} />
              {:else if !explorer && !root.error}
                <span class="detail connect-hint">{$t("explorer.connection.connect")}</span>
              {/if}
            </button>

            {#if !explorer && root.error && !root.connecting}
              <button type="button" class="retry" use:tooltip={failureTitle(root)} onclick={() => onconnect(id)}>
                <RotateCw size={12} aria-label={$t("explorer.connection.retry")} />
              </button>
            {/if}
            {#if explorer && (canSwitchDatabase(root) || explorer.availableSchemas.length > 1)}
              <div class="schema-picker">
                {#if canSwitchDatabase(root)}
                  <button
                    type="button"
                    class="schema-count"
                    data-picker="databases"
                    aria-haspopup="menu"
                    aria-expanded={openPicker?.profileId === id && openPicker.kind === "databases"}
                    use:tooltip={$t("explorer.databases.pick")}
                    onclick={(event) => togglePicker(event, id, "databases")}
                  >
                    <span class="picker-value">{explorer.database}</span>
                    <ChevronDown size={11} aria-hidden="true" />
                  </button>
                {/if}
                {#if explorer.availableSchemas.length > 1}
                  <button
                    type="button"
                    class="schema-count"
                    data-picker="schemas"
                    aria-haspopup="menu"
                    aria-expanded={openPicker?.profileId === id && openPicker.kind === "schemas"}
                    use:tooltip={$t("explorer.schemas.pick")}
                    onclick={(event) => togglePicker(event, id, "schemas")}
                  >
                    {#if root.loading}
                      <LoaderCircle size={11} class="spin" aria-label={$t("explorer.schemas.loading")} />
                    {/if}
                    {$t("explorer.schemas.count", { visible: explorer.schemas.length, total: explorer.availableSchemas.length })}
                    <ChevronDown size={11} aria-hidden="true" />
                  </button>
                {/if}
              </div>
            {/if}
          </div>

          {#if rootOpen}
            <ul role="group" transition:unfold>
              {#each nodes as node (node.key)}
                {@render treeNode(id, node, 1)}
              {:else}
                <li class="empty">{filtering ? $t("explorer.tree.noMatches") : $t("explorer.tree.empty")}</li>
              {/each}
            </ul>
          {/if}
        </li>
      {/each}
    </ul>
    {#if nothingFound}
      <button type="button" class="everywhere" onclick={() => onsearch(filter.trim())}>{$t("explorer.find.everywhere")}</button>
    {/if}
  </nav>

{#if openPicker && pickerExplorer}
  <div
    class="ui-menu schema-menu"
    role="menu"
    aria-label={$t(openPicker.kind === "databases" ? "explorer.databases.menu" : "explorer.schemas.menu")}
    bind:this={pickerMenu}
    use:menuKeys={{ opener: pickerButton, onclose: closePicker }}
    style:left={`${pickerMenuPlace.left}px`}
    style:right={`${pickerMenuPlace.right}px`}
    style:top={pickerMenuPlace.up ? null : `${pickerMenuPlace.top}px`}
    style:bottom={pickerMenuPlace.up ? `${pickerMenuPlace.bottom}px` : null}
    style:max-height={`${pickerMenuPlace.maxHeight}px`}
  >
    {#if openPicker.kind === "databases"}
      {#each pickerExplorer.availableDatabases as database (database)}
        <button
          type="button"
          role="menuitemradio"
          aria-checked={database === pickerExplorer.database}
          class="ui-menu-item schema-option"
          disabled={refreshing}
          onclick={() => chooseDatabase(database)}
        >
          <span class="ui-menu-label">{database}</span>
          <span class="ui-menu-check">
            {#if database === pickerExplorer.database}<Check size={14} aria-hidden="true" />{/if}
          </span>
        </button>
      {/each}
    {:else}
      {#each pickerExplorer.availableSchemas as schema (schema)}
        {@const isDefault = schema === pickerExplorer.defaultSchema}
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={pickerSchemas.has(schema)}
          class="ui-menu-item schema-option"
          disabled={isDefault || pickerRoot?.loading}
          use:tooltip={isDefault ? $t("explorer.schemas.defaultTitle") : undefined}
          onclick={() => toggleSchema(schema)}
        >
          <span class="ui-checkbox-box">
            {#if pickerSchemas.has(schema)}
              <Check size={10} strokeWidth={ICON_STROKE_STRONG} aria-hidden="true" />
            {/if}
          </span>
          <span class="ui-menu-label">{schema}</span>
          {#if isDefault}
            <span class="ui-menu-hint">{$t("explorer.schemas.default")}</span>
          {/if}
        </button>
      {/each}
    {/if}
  </div>
{/if}
</div>

<style>
  .schema-tree {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    font-size: 0.8125rem;
  }

  /* Titulo y acciones, a la misma altura que las pestañas de la tarjeta de
     al lado. */
  .explorer-header {
    position: relative;
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: var(--card-header);
    padding: 0 var(--space-2) 0 var(--space-3);
  }

  .explorer-title {
    overflow: hidden;
    color: var(--text-primary);
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Flotan sobre el final del titulo: sin verse no le quitan ancho. */
  .explorer-actions {
    position: absolute;
    right: var(--space-2);
    background: var(--surface-content);
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-1);
    opacity: 0;
    transition: opacity var(--duration-fast) ease;
  }

  /* Como en archivos y reportes (side-tree.css): solo con el puntero sobre el
     panel, con foco dentro o mientras algo de ahi esta en curso. */
  .schema-tree:hover .explorer-actions,
  .explorer-actions:focus-within,
  .explorer-actions:has([aria-expanded="true"], .spinning) {
    opacity: 1;
  }

  .action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.5rem;
    height: 1.5rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transition:
      color var(--duration-fast),
      background-color var(--duration-fast);
  }

  .action:hover:not(:disabled) {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .action:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .action:disabled {
    cursor: not-allowed;
  }

  /* .spin (el icono que gira) es global, en styles/controls.css. */
  .action.spinning :global(svg) {
    animation: ui-spin 0.7s linear infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .action.spinning :global(svg) {
      animation: none;
    }
  }

  .filter {
    position: relative;
    flex-shrink: 0;
    padding: 0 var(--space-2) var(--space-2);
  }

  .filter :global(.filter-icon) {
    position: absolute;
    top: calc(50% - var(--space-2) / 2);
    left: calc(var(--space-2) * 2);
    color: var(--text-secondary);
    transform: translateY(-50%);
  }

  .filter input {
    box-sizing: border-box;
    width: 100%;
    height: 1.75rem;
    padding: 0 var(--space-5) 0 1.75rem;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--text-primary) 5%, transparent);
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
  }

  .filter input:focus-visible {
    border-color: var(--focus-ring);
    outline: none;
  }

  .clear-filter {
    position: absolute;
    top: calc(50% - var(--space-2) / 2);
    right: calc(var(--space-2) * 2 + 2px);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 2px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transform: translateY(-50%);
  }

  .clear-filter:hover {
    color: var(--text-primary);
  }

  .tree-scroll {
    overflow-y: auto;
    min-height: 0;
    /* Los margenes del filtro: el fondo de una fila mide lo mismo que el. */
    padding: 0 var(--space-2) var(--space-2);
    box-sizing: border-box;
  }

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  /* Cada nivel indenta 16px; las hojas no tienen chevron, asi que suman su
     ancho para quedar alineadas con el texto de sus hermanas con hijos. */
  .row {
    --indent: 16px;
    display: flex;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    align-items: center;
    gap: 5px;
    min-height: 1.5rem;
    padding: 0 var(--space-2) 0 calc(var(--space-1) + var(--depth) * var(--indent));
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    text-align: left;
    white-space: nowrap;
    cursor: default;
  }

  button.row {
    cursor: pointer;
  }

  /* El nombre se escribe donde estaba. */
  .row.editing,
  .row.editing:hover {
    background: transparent;
  }

  .rename {
    min-width: 0;
    flex: 1;
    height: 1.25rem;
    margin-left: -3px;
    padding: 0 3px;
    box-sizing: border-box;
    border: 1px solid var(--focus-ring);
    border-radius: 4px;
    outline: none;
    background: var(--control-track);
    color: var(--text-primary);
    font: inherit;
  }

  .rename[aria-invalid="true"] {
    border-color: var(--danger);
  }

  .taken {
    margin: 0;
    padding: 2px var(--space-2) var(--space-1) calc(var(--space-1) + var(--depth) * 16px + 2.375rem);
    color: var(--danger);
    font-size: 0.75rem;
  }

  .label.sent {
    color: var(--text-secondary);
  }

  [data-mark="changed"] > .row {
    animation: row-changed 1100ms var(--ease-out);
  }

  @keyframes row-changed {
    0%,
    35% {
      background: color-mix(in srgb, var(--accent) 24%, transparent);
    }
  }

  [data-mark="gone"] {
    overflow: hidden;
    animation: row-gone var(--duration-move) var(--ease-out) forwards;
  }

  @keyframes row-gone {
    from {
      height: 1.5rem;
    }
    to {
      height: 0;
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    [data-mark="changed"] > .row {
      animation: none;
      background: color-mix(in srgb, var(--accent) 24%, transparent);
    }

    [data-mark="gone"] {
      display: none;
      animation: none;
    }
  }

  /* El alfiler de una tabla o vista: aparece al pasar el mouse; en las
     fijadas queda siempre, tenue. La fila le deja lugar a la derecha. */
  .row-wrap {
    position: relative;
  }

  .row-wrap.relation > .row {
    overflow: hidden;
    padding-right: 1.75rem;
  }

  /* Un nombre largo termina en "…" antes del alfiler, no pasa por debajo. */
  .row-wrap.relation > .row .label {
    min-width: 0;
    flex-shrink: 1;
  }

  .pin-toggle {
    position: absolute;
    top: 50%;
    right: var(--space-1);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    opacity: 0;
    transform: translateY(-50%);
    transition:
      opacity var(--duration-fast),
      background-color var(--duration-fast),
      color var(--duration-fast);
  }

  .pin-toggle.on {
    opacity: 0.55;
  }

  .row-wrap:hover .pin-toggle {
    opacity: 1;
  }

  .pin-toggle:hover {
    background: color-mix(in srgb, var(--text-primary) 10%, transparent);
    color: var(--text-primary);
  }

  .row:hover {
    background: var(--surface-hover);
  }

  /* La tabla cuyas filas estan a la vista. */
  .in-sight > .row {
    background: color-mix(in srgb, var(--text-primary) 9%, transparent);
  }

  .in-sight > .row :global(.icon-table),
  .in-sight > .row :global(.icon-view),
  .in-sight > .row :global(.icon-materializedView) {
    color: var(--accent);
  }

  /* El logo del motor sobre el color de su conexion. */
  .engine {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
  }

  .sr-only {
    position: absolute;
    overflow: hidden;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* Sin conectar, el nombre apagado; "Conectar" aparece al llegar a la fila. */
  .connection-row.offline .label {
    color: var(--text-secondary);
  }

  .retry {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-1);
    margin-right: var(--space-1);
    padding: 1px 6px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--warning);
    font: inherit;
    font-size: 0.6875rem;
    white-space: nowrap;
    cursor: pointer;
  }

  .retry:hover {
    background: color-mix(in srgb, var(--warning) 14%, transparent);
  }

  .retry:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -1px;
  }

  .add-first {
    display: block;
    margin: var(--space-2);
    padding: var(--space-1) var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }

  .add-first:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .connect-hint {
    display: none;
    flex-shrink: 0;
    margin-left: auto;
  }

  .row:hover .connect-hint,
  .row:focus .connect-hint {
    display: inline;
  }

  /* Con varias, el nombre manda: la base y los schemas salen al llegar. */
  .connection-row:is(.many, .production):not(:hover, :focus-within, :has([aria-expanded="true"])) > .schema-picker {
    display: none;
  }

  /* Abierta, cuelgan sobre la fila de su primer schema, que va casi vacia:
     asi el nombre y la marca de produccion no se recortan al llegar. */
  li[aria-expanded="true"] > .connection-row:is(.many, .production) > .schema-picker {
    position: absolute;
    z-index: 2;
    top: 100%;
    right: 0;
    padding: 2px 0;
  }

  /* El fondo, para tapar la fila de debajo, va en el propio boton: en el
     contenedor salia como una segunda pildora descentrada. */
  li[aria-expanded="true"] > .connection-row:is(.many, .production) > .schema-picker .schema-count {
    background: var(--surface-side);
  }

  /* Plegada no hay schemas que elegir: la fila es entera del nombre. */
  li:not([aria-expanded="true"]) > .connection-row:is(.many, .production) > .schema-picker {
    display: none;
  }

  li + li > .connection-row {
    margin-top: var(--space-1);
  }

  .connected {
    position: absolute;
    right: -2px;
    bottom: -2px;
    width: 6px;
    height: 6px;
    border: 1.5px solid var(--surface-content);
    border-radius: 50%;
    background: var(--success);
  }

  /* Seleccion de arbol clasico (treeKeys.ts): la fila con el foco lleva la
     barra de acento, por encima del gris del mouse; fuera del arbol, la
     ultima queda en tono suave. */
  .row:global([data-selected]) {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }

  .row:focus {
    outline: none;
    background: color-mix(in srgb, var(--accent) 24%, transparent);
  }

  .row.leaf {
    padding-left: calc(var(--space-1) + var(--depth) * var(--indent) + 19px);
  }

  .row :global(.chevron) {
    flex-shrink: 0;
    color: var(--text-secondary);
    transition: transform var(--duration-fast) ease;
  }

  .row :global(.chevron.open) {
    transform: rotate(90deg);
  }

  .row :global(.node-icon) {
    flex-shrink: 0;
    color: var(--text-secondary);
  }

  .row :global(.icon-folder),
  .row :global(.icon-foreignKey) {
    color: var(--accent);
  }

  /* Mismo token (--key-primary) que la PK en el header del grid de
     resultados (DataGrid.svelte) y en el autocompletado (sqlEditorIcons.css). */
  .row :global(.icon-primaryKey),
  .row :global(.icon-columnPrimaryKey) {
    color: var(--key-primary);
  }

  .label {
    flex-shrink: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .label:has(+ .count) {
    min-width: 0;
    flex-shrink: 1;
  }

  .label.strong {
    font-weight: 500;
  }

  .count,
  .detail {
    color: var(--text-secondary);
    font-size: 0.6875rem;
  }

  .count {
    flex-shrink: 0;
  }

  .detail {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .warning {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--warning);
  }

  .connection-row {
    position: relative;
    display: flex;
    min-height: 1.75rem;
    flex-wrap: wrap;
    align-items: center;
    border-radius: var(--radius-sm);
  }

  /* El fondo es de la fila entera, con sus selectores de base y schemas. */
  .connection-row > .row,
  .connection-row > .row:is(:hover, :focus, :global([data-selected])) {
    background: transparent;
  }

  .connection-row:hover {
    background: var(--surface-hover);
  }

  .connection-row:has(> .row:global([data-selected])) {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }

  .connection-row:has(> .row:focus) {
    background: color-mix(in srgb, var(--accent) 24%, transparent);
  }

  /* El nombre conserva este ancho: si los selectores no caben al lado, bajan a
     otra linea en vez de taparlo junto con sus marcas. */
  .connection-row > .row {
    flex: 1 1 7rem;
    width: auto;
    min-width: 0;
    min-height: 1.75rem;
  }

  /* El nombre de la conexión cede espacio (con elipsis) al contador de
     schemas; si no, con un host largo se monta encima de él. */
  .connection-row .label {
    flex-shrink: 1;
    min-width: 0;
    white-space: nowrap;
  }

  .schema-picker {
    display: flex;
    max-width: 100%;
    margin-left: auto;
    gap: 2px;
  }

  /* El nombre de la base cede espacio con elipsis, como el de la conexion. */
  .schema-count:has(.picker-value) {
    min-width: 0;
  }

  .picker-value {
    min-width: 0;
    max-width: 9rem;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .schema-count {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    margin-right: var(--space-1);
    padding: 1px 5px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.6875rem;
    white-space: nowrap;
    cursor: pointer;
    transition:
      color var(--duration-fast),
      border-color var(--duration-fast);
  }

  .schema-count:hover {
    border-color: var(--control-border);
    color: var(--text-primary);
  }

  .schema-count:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .schema-menu {
    position: fixed;
    z-index: 60;
    overflow-y: auto;
  }



  /* El predeterminado siempre esta a la vista: es un dato, no una accion apagada. */
  .schema-option:disabled {
    color: var(--text-secondary);
  }

  .schema-option:disabled .ui-checkbox-box {
    opacity: 0.6;
  }

  .everywhere {
    width: 100%;
    min-height: 1.75rem;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .everywhere:hover {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .everywhere:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .empty {
    padding: var(--space-2) var(--space-2) var(--space-2) calc(var(--space-1) + 2 * 16px);
    color: var(--text-secondary);
  }
</style>
