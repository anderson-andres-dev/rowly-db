<script lang="ts">
  import { tooltip } from "$lib/tooltip";
  import { treeKeys } from "$lib/treeKeys";
  import {
    Bot,
    CalendarClock,
    Check,
    ChevronDown,
    ChevronRight,
    ChevronsDownUp,
    ChevronsUpDown,
    CircleCheck,
    Columns2,
    Copy,
    Database,
    Eye,
    Folder,
    FolderOpen,
    Grid2x2,
    Key,
    Layers,
    ListOrdered,
    ListTree,
    LoaderCircle,
    Pin,
    PinOff,
    LockOpen,
    Minus,
    RefreshCw,
    Search,
    SquareCode,
    SquareFunction,
    Table,
    TriangleAlert,
    X,
    Zap,
  } from "@lucide/svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import ConsoleIcon from "$lib/components/icons/ConsoleIcon.svelte";
  import { buildExplorerTree, expandableKeys, type ExplorerIcon, type ExplorerNode } from "$lib/connections/explorerTree";
  import { t, type MessageKey } from "$lib/i18n";
  import type { DatabaseExplorer } from "$lib/types";
  import { writeClipboard } from "$lib/clipboard";
  import { tableReferences } from "$lib/connections/tableReferences";
  import TableCard from "$lib/components/TableCard.svelte";
  import { pinnedTables, tableInSight, togglePinnedTable } from "$lib/stores/pinnedTables";

  let {
    explorer,
    connectionLabel,
    profileId,
    refreshing = false,
    loadingSchemas = false,
    hideShortcut = "",
    onrefresh,
    onhide,
    onopenfile,
    onopenfolder,
    onopentable = () => {},
    onquerytable = () => {},
    onask,
    onschemaschange,
    ondatabasechange,
  }: {
    explorer: DatabaseExplorer | null;
    // "schema@host", la misma etiqueta de origen que usa Workspace.svelte.
    connectionLabel: string;
    // Conexion activa: las tablas fijadas se guardan por conexion.
    profileId: string;
    refreshing?: boolean;
    loadingSchemas?: boolean;
    hideShortcut?: string;
    onrefresh: () => void;
    onhide: () => void;
    // Abre un .sql del disco en una pestaña.
    onopenfile: () => void;
    // Abre una carpeta de scripts en el panel de archivos.
    onopenfolder: () => void;
    // Doble clic en una tabla o vista: abrir sus datos en una pestaña.
    onopentable?: (schema: string, name: string) => void;
    // Una consola nueva con su SELECT escrito.
    onquerytable?: (schema: string, name: string) => void;
    // Deja escrito al agente de que tabla se habla.
    onask?: (about: string) => void;
    // Schemas extra a mostrar (el por defecto se incluye siempre).
    onschemaschange: (schemas: string[]) => void;
    // Pasar a otra base (#105): solo en un perfil sin base fija, en un motor
    // donde cada base es otra conexion. Sin esto no hay selector de base.
    ondatabasechange?: (database: string) => void;
  } = $props();

  const canSwitchDatabase = $derived(!!ondatabasechange && !!explorer?.database && explorer.availableDatabases.length > 1);


  type IconComponent = typeof Table;

  // Menu del boton de carpeta, anclado debajo del boton.
  let openMenuAt = $state<{ x: number; y: number } | null>(null);

  function openMenu(event: MouseEvent) {
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    openMenuAt = { x: rect.left, y: rect.bottom + 4 };
  }

  const ICONS: Record<ExplorerIcon, IconComponent> = {
    pinned: Pin,
    schema: Grid2x2,
    folder: Folder,
    table: Table,
    view: Eye,
    materializedView: Layers,
    column: Columns2,
    // Misma forma (Key) para PK, unique y FK, como en el header del grid de
    // resultados: la diferencia es el color (ver estilos .icon-*).
    columnPrimaryKey: Key,
    key: Key,
    primaryKey: Key,
    foreignKey: Key,
    index: ListTree,
    trigger: Zap,
    check: CircleCheck,
    procedure: SquareCode,
    function: SquareFunction,
    sequence: ListOrdered,
    event: CalendarClock,
  };

  const CONNECTION_KEY = "connection";

  // Bordes que se desvanecen al hacer scroll (como las pestañas de consola):
  // arriba solo si hay contenido oculto arriba, abajo si queda mas por ver.
  function scrollFade(node: HTMLElement) {
    const update = () => {
      node.classList.toggle("fade-top", node.scrollTop > 1);
      node.classList.toggle("fade-bottom", node.scrollTop + node.clientHeight < node.scrollHeight - 1);
    };
    // El contenido cambia de alto al abrir o cerrar ramas del arbol.
    const observer = new ResizeObserver(update);
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    node.addEventListener("scroll", update, { passive: true });
    update();
    return {
      destroy() {
        observer.disconnect();
        node.removeEventListener("scroll", update);
      },
    };
  }

  let filter = $state("");
  // Estado explicito de cada nodo que el usuario abrio o cerro; lo que no
  // esta aca usa el default del nodo (defaultOpen, u openOnFilter con un
  // filtro activo). Sobrevive a recargas del arbol porque las claves son
  // estables (ver ExplorerNode.key).
  let expanded = $state(new Map<string, boolean>());
  // Los selectores de la fila de la conexion: la base (#105, solo en un
  // perfil sin base fija) y los schemas visibles.
  let openPicker = $state<"databases" | "schemas" | null>(null);
  let pickers = $state<HTMLElement>();
  let pickerMenu = $state<HTMLElement>();
  // El menu se dibuja fuera de .tree-scroll: dentro, el scroll y la mascara
  // del desvanecido lo recortaban a una o dos filas (#106). Su posicion sale
  // de la fila de la conexion; abre hacia arriba si abajo no cabe.
  let pickerMenuPlace = $state({ left: 0, right: 0, top: 0, bottom: 0, up: false, maxHeight: 288 });

  function placePickerMenu() {
    const row = pickers?.closest(".connection-row");
    if (!row) return;
    const rect = row.getBoundingClientRect();
    const gap = 2;
    const margin = 8;
    const below = window.innerHeight - rect.bottom - gap - margin;
    const above = rect.top - gap - margin;
    const up = below < 160 && above > below;
    pickerMenuPlace = {
      left: rect.left + 8,
      right: window.innerWidth - rect.right + 4,
      top: rect.bottom + gap,
      bottom: window.innerHeight - rect.top + gap,
      up,
      maxHeight: Math.min(288, up ? above : below),
    };
  }

  function togglePicker(kind: "databases" | "schemas") {
    if (openPicker !== kind) placePickerMenu();
    openPicker = openPicker === kind ? null : kind;
  }

  function chooseDatabase(database: string) {
    openPicker = null;
    if (database !== explorer?.database) ondatabasechange?.(database);
  }

  const filtering = $derived(filter.trim() !== "");
  // Solo se avisa cuando se sabe que NO esta cifrada: el caso cifrado no
  // agrega ruido al arbol (el detalle va en el tooltip de la conexion), y
  // "desconocido" no es motivo de alarma.
  const unencrypted = $derived(explorer?.tls.encrypted === false);
  const connectionTitle = $derived.by(() => {
    if (!explorer) return connectionLabel;
    const tls =
      explorer.tls.encrypted === true
        ? $t("explorer.tls.encrypted", { detail: explorer.tls.detail ?? $t("explorer.tls.encryptedDefault") })
        : explorer.tls.encrypted === false
          ? $t("explorer.tls.unencrypted")
          : $t("explorer.tls.unknown");
    return `${connectionLabel}\n${explorer.context.server.label}, ${tls}`;
  });
  const nodes = $derived(
    explorer ? buildExplorerTree(explorer, filter, $pinnedTables[profileId] ?? [], $t("explorer.pinned")) : [],
  );

  // Fijar / desfijar una tabla: el alfiler de la fila o la tecla P con la
  // fila enfocada.
  function togglePin(node: ExplorerNode) {
    if (node.relation) togglePinnedTable(profileId, node.relation.schema, node.relation.name);
  }

  // Con la fila de una tabla o vista enfocada: P la fija y Ctrl+Enter abre
  // sus datos (el SELECT, como el doble clic). Enter es el de la fila: abre
  // o cierra su estructura en el arbol.
  function onRowKeydown(event: KeyboardEvent, node: ExplorerNode) {
    if (!node.relation || event.altKey || event.shiftKey) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key === "Enter") {
      event.preventDefault();
      onopentable(node.relation.schema, node.relation.name);
    } else if (!mod && event.key.toLowerCase() === "p") {
      event.preventDefault();
      togglePin(node);
    }
  }

  // --- Menu y ficha de una tabla --------------------------------------------
  let tableMenu = $state<{ x: number; y: number; node: ExplorerNode; row: HTMLElement } | null>(null);
  const tableItems = $derived.by((): ContextMenuItem[] => {
    if (!tableMenu?.node.relation) return [];
    const { node } = tableMenu;
    const { schema, name } = node.relation!;
    return [
      { label: $t("explorer.menu.open"), icon: Table, shortcut: "Ctrl+Enter", action: () => onopentable(schema, name) },
      { label: $t("explorer.menu.console"), icon: ConsoleIcon, action: () => onquerytable(schema, name) },
      { label: $t("explorer.menu.copyName"), icon: Copy, action: () => void writeClipboard(name) },
      { label: $t(node.pinned ? "explorer.menu.unpin" : "explorer.menu.pin"), icon: node.pinned ? PinOff : Pin, shortcut: "P", action: () => togglePin(node) },
      ...(onask ? [{ label: $t("grid.cell.ask"), icon: Bot, separatorBefore: true, action: () => onask($t("explorer.menu.about", { table: `${schema}.${name}` })) }] : []),
    ];
  });

  function openTableMenu(event: MouseEvent, node: ExplorerNode) {
    if (!node.relation) return;
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    hideCard();
    const row = event.currentTarget as HTMLElement;
    row.focus({ preventScroll: true });
    const box = row.getBoundingClientRect();
    // Con la tecla de menu no hay puntero: sale bajo la fila.
    const pointed = event.clientX > 0 && event.clientY >= box.top && event.clientY <= box.bottom;
    tableMenu = { x: pointed ? event.clientX : box.left + 24, y: pointed ? event.clientY : box.bottom, node, row };
  }

  function closeTableMenu() {
    const row = tableMenu?.row;
    tableMenu = null;
    if (row?.isConnected) row.focus({ preventScroll: true });
  }

  // Con la fila desplegada ya se ven sus columnas.
  const CARD_DELAY_MS = 600;
  let card = $state<{ node: ExplorerNode; row: HTMLElement } | null>(null);
  let cardTimer: ReturnType<typeof setTimeout> | undefined;
  const cardTable = $derived.by(() => {
    const relation = card?.node.relation;
    return relation ? explorer?.schemas.find(({ schema }) => schema === relation.schema)?.tables.find(({ name }) => name === relation.name) : undefined;
  });

  function hideCard() {
    clearTimeout(cardTimer);
    card = null;
  }

  function cardFor(event: PointerEvent, node: ExplorerNode) {
    if (!node.relation || isOpen(node) || tableMenu) return;
    const row = event.currentTarget as HTMLElement;
    clearTimeout(cardTimer);
    // Con una a la vista, la siguiente no espera.
    cardTimer = setTimeout(() => (card = { node, row }), card ? 120 : CARD_DELAY_MS);
  }

  function leaveCard() {
    clearTimeout(cardTimer);
    if (card) cardTimer = setTimeout(hideCard, 100);
  }
  $effect(() => () => clearTimeout(cardTimer));

  const inSight = (node: ExplorerNode) => !!node.relation && $tableInSight?.schema === node.relation.schema && $tableInSight.name === node.relation.name;
  const visibleSchemas = $derived(new Set(explorer?.schemas.map((objects) => objects.schema) ?? []));

  function isOpen(node: ExplorerNode): boolean {
    const explicit = expanded.get(node.key);
    if (explicit !== undefined) return explicit;
    return filtering ? !!node.openOnFilter : !!node.defaultOpen;
  }

  function isConnectionOpen(): boolean {
    return expanded.get(CONNECTION_KEY) ?? true;
  }

  function toggle(key: string, open: boolean) {
    const next = new Map(expanded);
    next.set(key, !open);
    expanded = next;
  }

  // Un solo boton alterna entre colapsar y expandir. "Expandir" llega hasta
  // las carpetas por tipo (tables, views...) sin abrir el interior de cada
  // tabla, que con cientos de tablas seria ilegible.
  const anyOpen = $derived(
    isConnectionOpen() && nodes.some((node) => isOpen(node) && node.children?.some((child) => isOpen(child))),
  );

  function collapseAll() {
    filter = "";
    const next = new Map<string, boolean>([[CONNECTION_KEY, false]]);
    for (const key of expandableKeys(nodes)) next.set(key, false);
    expanded = next;
  }

  function expandAll() {
    const next = new Map<string, boolean>([[CONNECTION_KEY, true]]);
    for (const key of expandableKeys(nodes, 1)) next.set(key, true);
    expanded = next;
  }

  function toggleSchema(schema: string) {
    if (!explorer || schema === explorer.defaultSchema) return;
    const extra = explorer.schemas
      .map((objects) => objects.schema)
      .filter((name) => name !== explorer.defaultSchema && name !== schema);
    if (!visibleSchemas.has(schema)) extra.push(schema);
    onschemaschange(extra);
  }

  function closePickerOnOutsideClick(event: PointerEvent) {
    const target = event.target as Node;
    if (openPicker && !pickers?.contains(target) && !pickerMenu?.contains(target)) {
      openPicker = null;
    }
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
    pickers?.querySelector<HTMLButtonElement>(`[data-picker="${openPicker}"]`)?.focus();
    openPicker = null;
  }

  // Las carpetas de categoria llevan un nombre interno en ingles: se traduce al pintar.
  const FOLDER_KEYS: Record<string, MessageKey> = {
    tables: "explorer.folder.tables",
    views: "explorer.folder.views",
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
    items={[
      { label: $t("explorer.open.file"), action: onopenfile },
      { label: $t("explorer.open.folder"), action: onopenfolder },
    ]}
    onclose={() => (openMenuAt = null)}
  />
{/if}

{#if tableMenu?.node.relation}
  {@const { x, y, node } = tableMenu}
  <ContextMenu
    {x}
    {y}
    head={{ title: node.label, detail: node.relation?.schema }}
    items={tableItems}
    onclose={closeTableMenu}
  />
{/if}

{#if card && cardTable && explorer}
  <TableCard table={cardTable} references={tableReferences(cardTable, explorer.schemas)} anchor={card.row} />
{/if}

{#snippet chevron(open: boolean)}
  <ChevronRight size={14} class={open ? "chevron open" : "chevron"} aria-hidden="true" />
{/snippet}

{#snippet treeNode(node: ExplorerNode, depth: number)}
  {@const Icon = ICONS[node.icon]}
  {@const hasChildren = !!node.children && node.children.length > 0}
  {@const open = hasChildren && isOpen(node)}
  <li role="treeitem" aria-expanded={hasChildren ? open : undefined} aria-selected="false">
    <div class="row-wrap" class:relation={!!node.relation} class:in-sight={inSight(node)}>
    {#if hasChildren}
      <button
        type="button"
        class="row"
        style:--depth={depth}
        use:tooltip={{ label: node.relation ? null : node.title ?? (node.detail ? `${labelOf(node)} ${node.detail}` : labelOf(node)), focus: false, whenCut: !node.title }}
        aria-current={inSight(node) ? "true" : undefined}
        onclick={() => {
          hideCard();
          toggle(node.key, open);
        }}
        onpointerenter={(event) => cardFor(event, node)}
        onpointerleave={leaveCard}
        oncontextmenu={(event) => openTableMenu(event, node)}
        onkeydown={(event) => {
          hideCard();
          onRowKeydown(event, node);
        }}
        ondblclick={() => {
          if (!node.relation) return;
          // El doble clic ya alterno dos veces (abrio y cerro): se deja como
          // estaba y se abre la tabla.
          onopentable(node.relation.schema, node.relation.name);
        }}
      >
        {@render chevron(open)}
        {@render nodeContent(node, Icon)}
      </button>
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="row leaf"
        style:--depth={depth}
        use:tooltip={{ label: node.relation ? null : node.title ?? (node.detail ? `${labelOf(node)} ${node.detail}` : labelOf(node)), focus: false, whenCut: !node.title }}
        ondblclick={() => node.relation && onopentable(node.relation.schema, node.relation.name)}
      >
        {@render nodeContent(node, Icon)}
      </div>
    {/if}
    {#if node.relation}
      <button
        type="button"
        class="pin-toggle"
        class:on={node.pinned}
        tabindex="-1"
        use:tooltip={node.pinned ? $t("explorer.unpin") : $t("explorer.pin")}
        onclick={() => togglePin(node)}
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
      <ul role="group">
        {#each node.children ?? [] as child (child.key)}
          {@render treeNode(child, depth + 1)}
        {/each}
      </ul>
    {/if}
  </li>
{/snippet}

{#snippet nodeContent(node: ExplorerNode, Icon: IconComponent)}
  <Icon size={node.icon === "folder" ? 14 : 13} class={`node-icon icon-${node.icon}`} aria-hidden="true" />
  <span class="label">{labelOf(node)}</span>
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
        use:tooltip={$t("explorer.open.label")}
        aria-label={$t("explorer.open.label")}
        aria-haspopup="menu"
        onclick={openMenu}
      >
        <FolderOpen size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        class="action"
        use:tooltip={anyOpen ? $t("explorer.collapseAll") : $t("explorer.expandAll")}
        aria-label={anyOpen ? $t("explorer.collapseAll") : $t("explorer.expandAll")}
        onclick={() => (anyOpen ? collapseAll() : expandAll())}
      >
        {#if anyOpen}
          <ChevronsDownUp size={14} aria-hidden="true" />
        {:else}
          <ChevronsUpDown size={14} aria-hidden="true" />
        {/if}
      </button>
      <button
        type="button"
        class="action"
        class:spinning={refreshing}
        use:tooltip={$t("explorer.refresh")}
        aria-label={$t("explorer.refresh.label")}
        disabled={refreshing}
        onclick={onrefresh}
      >
        <RefreshCw size={13} aria-hidden="true" />
      </button>
      <button
        type="button"
        class="action"
        use:tooltip={hideShortcut ? $t("explorer.hide.withShortcut", { shortcut: hideShortcut }) : $t("explorer.hide")}
        aria-label={$t("explorer.hide.label")}
        onclick={onhide}
      >
        <Minus size={14} aria-hidden="true" />
      </button>
    </div>
  </header>

  <div class="filter">
    <Search size={13} class="filter-icon" aria-hidden="true" />
    <input
      type="text"
      placeholder={$t("explorer.filter.placeholder")}
      aria-label={$t("explorer.filter.label")}
      bind:value={filter}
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
    <ul class="tree" role="tree" use:treeKeys>
      <li role="treeitem" aria-expanded={isConnectionOpen()} aria-selected="false">
        <div class="connection-row">
          <button
            type="button"
            class="row"
            style:--depth={0}
            use:tooltip={{ label: connectionTitle, focus: false }}
            onclick={() => toggle(CONNECTION_KEY, isConnectionOpen())}
          >
            {@render chevron(isConnectionOpen())}
            <span class="engine">
              <Database size={14} class="node-icon icon-connection" aria-hidden="true" />
              {#if explorer}<span class="connected" role="img" aria-label={$t("explorer.connected")}></span>{/if}
            </span>
            <!-- Con el selector de base, la pildora ya nombra la base y el host queda
                 en el tooltip de la fila: el panel angosto no alcanza para los tres. -->
            {#if !canSwitchDatabase}
              <span class="label strong">{connectionLabel}</span>
            {/if}
            {#if unencrypted}
              <span
                class="warning"
                use:tooltip={explorer?.tls.fellBack
                  ? $t("explorer.unencrypted.fellBack")
                  : $t("explorer.unencrypted.noTls")}
              >
                <LockOpen size={12} aria-label={$t("explorer.unencrypted.label")} />
              </span>
            {/if}
          </button>

          {#if explorer && (canSwitchDatabase || explorer.availableSchemas.length > 1)}
            <div class="schema-picker" bind:this={pickers}>
              {#if canSwitchDatabase}
                <button
                  type="button"
                  class="schema-count"
                  data-picker="databases"
                  aria-haspopup="true"
                  aria-expanded={openPicker === "databases"}
                  use:tooltip={$t("explorer.databases.pick")}
                  onclick={() => togglePicker("databases")}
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
                  aria-haspopup="true"
                  aria-expanded={openPicker === "schemas"}
                  use:tooltip={$t("explorer.schemas.pick")}
                  onclick={() => togglePicker("schemas")}
                >
                  {#if loadingSchemas}
                    <LoaderCircle size={11} class="spin" aria-label={$t("explorer.schemas.loading")} />
                  {/if}
                  {$t("explorer.schemas.count", { visible: visibleSchemas.size, total: explorer.availableSchemas.length })}
                  <ChevronDown size={11} aria-hidden="true" />
                </button>
              {/if}
            </div>
          {/if}
        </div>

        {#if isConnectionOpen()}
          <ul role="group">
            {#each nodes as node (node.key)}
              {@render treeNode(node, 1)}
            {:else}
              <li class="empty">{filtering ? $t("explorer.tree.noMatches") : $t("explorer.tree.empty")}</li>
            {/each}
          </ul>
        {/if}
      </li>
    </ul>
  </nav>

{#if openPicker && explorer}
  <div
    class="ui-menu schema-menu"
    role="menu"
    aria-label={$t(openPicker === "databases" ? "explorer.databases.menu" : "explorer.schemas.menu")}
    bind:this={pickerMenu}
    style:left={`${pickerMenuPlace.left}px`}
    style:right={`${pickerMenuPlace.right}px`}
    style:top={pickerMenuPlace.up ? null : `${pickerMenuPlace.top}px`}
    style:bottom={pickerMenuPlace.up ? `${pickerMenuPlace.bottom}px` : null}
    style:max-height={`${pickerMenuPlace.maxHeight}px`}
  >
    {#if openPicker === "databases"}
      {#each explorer.availableDatabases as database (database)}
        <button
          type="button"
          role="menuitemradio"
          aria-checked={database === explorer.database}
          class="ui-menu-item schema-option"
          disabled={refreshing}
          onclick={() => chooseDatabase(database)}
        >
          <span class="ui-menu-check">
            {#if database === explorer.database}<Check size={13} aria-hidden="true" />{/if}
          </span>
          <span class="label">{database}</span>
        </button>
      {/each}
    {:else}
      {#each explorer.availableSchemas as schema (schema)}
        {@const isDefault = schema === explorer.defaultSchema}
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={visibleSchemas.has(schema)}
          class="ui-menu-item schema-option"
          disabled={isDefault || loadingSchemas}
          use:tooltip={isDefault ? $t("explorer.schemas.defaultTitle") : undefined}
          onclick={() => toggleSchema(schema)}
        >
          <span class="ui-checkbox-box">
            {#if visibleSchemas.has(schema)}
              <Check size={10} strokeWidth={3} aria-hidden="true" />
            {/if}
          </span>
          <span class="label">{schema}</span>
          {#if isDefault}
            <span class="detail">{$t("explorer.schemas.default")}</span>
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
    font-size: 0.8rem;
  }

  /* Titulo y acciones, a la misma altura que las pestañas de la tarjeta de
     al lado. */
  .explorer-header {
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

  .explorer-actions {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 2px;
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
    --fade-top: 0px;
    --fade-bottom: 0px;
    overflow-y: auto;
    min-height: 0;
    padding: 0 var(--space-1) var(--space-2);
    box-sizing: border-box;
    mask-image: linear-gradient(
      to bottom,
      transparent,
      #000 var(--fade-top),
      #000 calc(100% - var(--fade-bottom)),
      transparent
    );
    transition:
      --fade-top 180ms ease,
      --fade-bottom 180ms ease;
  }

  .tree-scroll:global(.fade-top) {
    --fade-top: 1.5rem;
  }

  .tree-scroll:global(.fade-bottom) {
    --fade-bottom: 1.5rem;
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

  /* El alfiler de una tabla o vista: aparece al pasar el mouse; en las
     fijadas queda siempre, tenue. La fila le deja lugar a la derecha. */
  .row-wrap {
    position: relative;
  }

  .row-wrap.relation > .row {
    overflow: hidden;
    padding-right: 2.25rem;
  }

  /* Un nombre largo termina en "…" antes del alfiler, no pasa por debajo. */
  .row-wrap.relation > .row .label {
    min-width: 0;
    flex-shrink: 1;
  }

  /* Aire a la derecha: pegado al borde, el clic caia en la barra de scroll. */
  .pin-toggle {
    position: absolute;
    top: 50%;
    right: var(--space-3);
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

  .engine {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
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
     ultima queda en tono suave. Moviendose entre zonas (Ctrl+Shift), nada. */
  .row:global([data-selected]) {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }

  .row:focus {
    outline: none;
    background: color-mix(in srgb, var(--accent) 24%, transparent);
  }

  :global(:root.zone-moving) .row:focus {
    background: transparent;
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

  .row :global(.icon-connection),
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
    font-weight: 600;
  }

  .count,
  .detail {
    color: var(--text-secondary);
    font-size: 0.7rem;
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
    align-items: center;
  }

  .connection-row > .row {
    flex: 1;
    min-width: 0;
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
    flex-shrink: 0;
    gap: 2px;
  }

  /* El nombre de la base cede espacio con elipsis, como el de la conexion. */
  .picker-value {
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
    font-size: 0.68rem;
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



  .schema-option:disabled {
    cursor: default;
  }

  .schema-option:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }



  .schema-option:disabled .ui-checkbox-box {
    opacity: 0.6;
  }

  .empty {
    padding: var(--space-2) var(--space-2) var(--space-2) calc(var(--space-1) + 2 * 16px);
    color: var(--text-secondary);
  }
</style>
