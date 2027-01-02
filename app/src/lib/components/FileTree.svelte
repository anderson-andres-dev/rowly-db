<script lang="ts">
  import { focusZone } from "$lib/focusZones";
  import { scrollFade } from "$lib/scrollFade";
  import { tooltip } from "$lib/tooltip";
  import { unfold } from "$lib/motion";
  import { focusRow, treeKeys } from "$lib/treeKeys";
  import { tick, untrack } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import { ChevronRight, FileCode, FilePlus, Folder, FolderOpen, Pencil, RefreshCw, Trash2, TriangleAlert, X } from "@lucide/svelte";
  import WorkIcon from "$lib/components/icons/WorkIcon.svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import type { ContextMenuItem } from "$lib/contextMenu";
  import { t } from "$lib/i18n";
  import {
    createSqlFile,
    listSqlDir,
    createdFiles, openSqlFileAtPath,
    renameSqlFile,
    trashSqlFile,
    type SqlDirEntry,
  } from "$lib/sqlFiles";
  import { notifyError, notifySuccess } from "$lib/stores/notifications";
  import { fileNameFromPath, isQueryConsoleDirty, queryConsoles } from "$lib/stores/queryConsoles";
  import { closeSqlFolder, setFilePanelCollapsed, setSqlFolderExpanded, sqlFolders } from "$lib/stores/sqlFolders";
  import { registerCommands } from "$lib/workspace/commands";

  let { profileId, folder }: { profileId: string; folder: string } = $props();

  // Contenido de cada carpeta ya leida, por ruta. Las subcarpetas se leen
  // recien al expandirlas (el backend no recorre en profundidad).
  type DirListing = { status: "loading" } | { status: "ready"; entries: SqlDirEntry[] } | { status: "error"; message: string };
  const listings = new SvelteMap<string, DirListing>();

  const collapsed = $derived($sqlFolders.collapsed);
  const expanded = $derived(new Set($sqlFolders.expandedByProfile[profileId] ?? []));
  const folderName = $derived(fileNameFromPath(folder));

  // Pestañas de esta conexion que son archivos: para resaltar el activo y
  // marcar con la bolita los que tienen cambios sin guardar.
  const activeConsoleId = $derived($queryConsoles.activeByProfile[profileId]);
  const activeFilePath = $derived(
    $queryConsoles.consoles.find((item) => item.id === activeConsoleId)?.filePath ?? null,
  );
  const dirtyPaths = $derived(
    new Set(
      $queryConsoles.consoles
        .filter((item) => item.profileId === profileId && item.filePath && isQueryConsoleDirty(item))
        .map((item) => item.filePath as string),
    ),
  );

  async function loadDir(path: string) {
    if (!listings.has(path)) listings.set(path, { status: "loading" });
    try {
      listings.set(path, { status: "ready", entries: await listSqlDir(path) });
    } catch (error) {
      listings.set(path, { status: "error", message: error instanceof Error ? error.message : String(error) });
    }
  }

  // Vuelve a leer la raiz y todas las carpetas abiertas: se usa tras crear,
  // renombrar o borrar, y con el boton de actualizar.
  function refreshAll() {
    void loadDir(folder);
    for (const path of expanded) void loadDir(path);
  }

  // Carpeta nueva (otra conexion u otra carpeta elegida): se descarta todo
  // lo leido y se arranca de cero con las expandidas que se recuerden.
  $effect(() => {
    folder;
    profileId;
    untrack(() => {
      listings.clear();
      refreshAll();
    });
  });

  $effect(() => {
    $createdFiles;
    untrack(refreshAll);
  });

  function toggleDir(path: string) {
    const open = !expanded.has(path);
    setSqlFolderExpanded(profileId, path, open);
    if (open && listings.get(path)?.status !== "ready") void loadDir(path);
  }

  // Con Enter, el cursor pasa al archivo abierto.
  function openFile(path: string, follow = false) {
    void openSqlFileAtPath(profileId, path)
      .then(async () => {
        if (!follow) return;
        await tick();
        await focusZone("editor");
      })
      .catch(notifyError);
  }

  function parentOf(path: string): string {
    const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    return index > 0 ? path.slice(0, index) : folder;
  }

  // --- Edicion en linea: crear y renombrar -------------------------------
  // Un solo input a la vez. Para crear, aparece como una fila nueva al
  // principio de la carpeta destino; para renombrar, reemplaza el nombre.
  let editing = $state<{ kind: "create"; dir: string } | { kind: "rename"; path: string } | null>(null);
  let editValue = $state("");
  let editInput = $state<HTMLInputElement>();
  let tree = $state<HTMLElement>();
  let folderHeader = $state<HTMLButtonElement>();

  async function focusEntry(...paths: string[]) {
    await tick();
    const focused = document.activeElement;
    if (focused !== document.body && focused !== editInput && !tree?.contains(focused)) return;
    const rows = [...(tree?.querySelectorAll<HTMLButtonElement>("[data-entry-path]") ?? [])];
    const row = paths.map((path) => rows.find((item) => item.dataset.entryPath === path)).find(Boolean);
    focusRow(row ?? folderHeader);
  }

  async function startCreate(dir: string) {
    menu = null;
    if (collapsed) setFilePanelCollapsed(false);
    if (dir !== folder && !expanded.has(dir)) toggleDir(dir);
    editing = { kind: "create", dir };
    editValue = "";
    await tick();
    editInput?.focus();
  }

  // Ctrl+N y Ctrl+Shift+R con el foco en el arbol (zona "files"): crear un
  // archivo junto al elemento enfocado y renombrar el archivo enfocado. Sin
  // un elemento enfocado, la tecla sigue con las consolas.
  function focusedEntry(): { path: string; isDir: boolean } | null {
    const row = document.activeElement?.closest<HTMLElement>("[data-entry-path]");
    return row ? { path: row.dataset.entryPath as string, isDir: row.dataset.entryDir === "true" } : null;
  }

  $effect(() =>
    registerCommands("files", {
      "new-query-console": () => {
        const entry = focusedEntry();
        if (!entry) return false;
        void startCreate(entry.isDir ? entry.path : parentOf(entry.path));
      },
      "rename-query-console": () => {
        const entry = focusedEntry();
        if (!entry || entry.isDir) return false;
        void startRename(entry.path);
      },
    }),
  );

  async function startRename(path: string) {
    menu = null;
    editing = { kind: "rename", path };
    editValue = fileNameFromPath(path);
    await tick();
    editInput?.focus();
    // Selecciona el nombre sin la extension, como los exploradores de archivos.
    const dot = editValue.toLowerCase().endsWith(".sql") ? editValue.length - 4 : editValue.length;
    editInput?.setSelectionRange(0, dot);
  }

  async function finishEdit(save: boolean) {
    const current = editing;
    const value = editValue.trim();
    editing = null;
    if (!current) return;
    const dir = current.kind === "create" ? current.dir : parentOf(current.path);
    let path = current.kind === "rename" ? current.path : dir;
    if (!save || !value) {
      if (document.activeElement === editInput || document.activeElement === document.body) await focusEntry(path, dir);
      return;
    }
    try {
      if (current.kind === "create") {
        path = await createSqlFile(current.dir, value);
        await loadDir(current.dir);
        // Se creo para escribir en el.
        openFile(path, true);
        return;
      } else if (value !== fileNameFromPath(current.path)) {
        path = await renameSqlFile(current.path, value);
        await loadDir(dir);
      }
    } catch (error) {
      notifyError(error);
    }
    await focusEntry(path, dir);
  }

  function onEditKeydown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
    event.preventDefault();
    if (event.key === "Enter") void finishEdit(true);
    if (event.key === "Escape") void finishEdit(false);
  }

  // --- Mover a la papelera ------------------------------------------------
  // Sin preguntar: de la papelera se recupera.
  async function trash(path: string) {
    menu = null;
    const dir = parentOf(path);
    const listing = listings.get(dir);
    const entries = listing?.status === "ready" ? listing.entries : [];
    const at = entries.findIndex((entry) => entry.path === path);
    const neighbours = [entries[at + 1]?.path, entries[at - 1]?.path].filter((entry): entry is string => !!entry);
    try {
      await trashSqlFile(path);
      notifySuccess($t("workspace.files.trashed", { name: fileNameFromPath(path) }));
      await loadDir(dir);
    } catch (error) {
      notifyError(error);
    }
    await focusEntry(path, ...neighbours, dir);
  }

  // --- Menu contextual ----------------------------------------------------
  let menu = $state<{ x: number; y: number; from: HTMLElement | null; items: ContextMenuItem[] } | null>(null);

  function openMenu(event: MouseEvent, items: ContextMenuItem[]) {
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    const target = event.target;
    const from = target instanceof Element ? target.closest<HTMLElement>(".row, .files-title") : null;
    menu = { x: event.clientX, y: event.clientY, from, items };
  }

  function folderMenuItems(dir: string): ContextMenuItem[] {
    const items: ContextMenuItem[] = [
      { label: $t("workspace.files.newFile"), icon: FilePlus, action: () => void startCreate(dir) },
      { label: $t("workspace.files.refresh"), icon: RefreshCw, action: refreshAll },
    ];
    if (dir === folder) {
      items.push({ label: $t("workspace.files.closeFolder"), icon: X, separatorBefore: true, action: () => closeSqlFolder(profileId) });
    }
    return items;
  }

  function fileMenuItems(path: string): ContextMenuItem[] {
    return [
      { label: $t("workspace.files.open"), icon: FileCode, action: () => openFile(path) },
      { label: $t("workspace.rename"), icon: Pencil, action: () => void startRename(path) },
      { label: $t("workspace.files.trash"), icon: Trash2, separatorBefore: true, action: () => void trash(path) },
    ];
  }
</script>

{#snippet editRow(depth: number)}
  <li class="row editing" style:--depth={depth}>
    <WorkIcon kind="file" size={14} class="node-icon icon-file" />
    <input
      class="edit-input"
      aria-label={editing?.kind === "create" ? $t("workspace.files.newFileName") : $t("workspace.files.newName")}
      placeholder={$t("workspace.files.namePlaceholder")}
      bind:this={editInput}
      bind:value={editValue}
      onkeydown={onEditKeydown}
      onblur={() => void finishEdit(true)}
    />
  </li>
{/snippet}

{#snippet dirContents(dir: string, depth: number)}
  {@const listing = listings.get(dir)}
  {#if editing?.kind === "create" && editing.dir === dir}
    {@render editRow(depth)}
  {/if}
  {#if listing?.status === "ready"}
    {#each listing.entries as entry (entry.path)}
      {#if entry.isDir}
        {@const open = expanded.has(entry.path)}
        <li role="treeitem" aria-expanded={open} aria-selected="false">
          <button
            type="button"
            class="row"
            style:--depth={depth}
            data-entry-path={entry.path}
            data-entry-dir="true"
            use:tooltip={{ label: entry.path, focus: false }}
            onclick={() => toggleDir(entry.path)}
            oncontextmenu={(event) => openMenu(event, folderMenuItems(entry.path))}
          >
            <ChevronRight size={14} class={open ? "chevron open" : "chevron"} aria-hidden="true" />
            {#if open}
              <FolderOpen size={14} class="node-icon icon-folder" aria-hidden="true" />
            {:else}
              <Folder size={14} class="node-icon icon-folder" aria-hidden="true" />
            {/if}
            <span class="label">{entry.name}</span>
          </button>
          {#if open}
            <ul role="group" transition:unfold>
              {@render dirContents(entry.path, depth + 1)}
            </ul>
          {/if}
        </li>
      {:else if editing?.kind === "rename" && editing.path === entry.path}
        {@render editRow(depth)}
      {:else}
        <li role="treeitem" aria-selected={entry.path === activeFilePath}>
          <button
            type="button"
            class="row leaf"
            class:active={entry.path === activeFilePath}
            style:--depth={depth}
            data-entry-path={entry.path}
            use:tooltip={{ label: entry.path, focus: false }}
            onclick={(event) => openFile(entry.path, event.detail === 0)}
            oncontextmenu={(event) => openMenu(event, fileMenuItems(entry.path))}
            onkeydown={(event) => {
              if (event.key === "F2") {
                event.preventDefault();
                void startRename(entry.path);
              } else if (event.key === "Delete") {
                event.preventDefault();
                void trash(entry.path);
              }
            }}
          >
            <WorkIcon kind="file" size={14} class="node-icon icon-file" />
            <span class="label">{entry.name}</span>
            {#if dirtyPaths.has(entry.path)}
              <span class="dirty-dot" use:tooltip={$t("workspace.files.unsaved")}></span>
            {/if}
          </button>
        </li>
      {/if}
    {/each}
    {#if listing.entries.length === 0 && dir === folder && editing?.kind !== "create"}
      <li class="empty">{$t("workspace.files.empty")}</li>
    {/if}
  {:else if listing?.status === "error"}
    <li class="row message error" style:--depth={depth} use:tooltip={listing.message}>
      <TriangleAlert size={14} aria-hidden="true" />
      <span class="label">{$t("workspace.files.readError")}</span>
    </li>
  {/if}
{/snippet}

<section bind:this={tree} class="file-tree" aria-label={$t("workspace.files.aria")}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <header class="files-header" oncontextmenu={(event) => openMenu(event, folderMenuItems(folder))}>
    <button
      type="button"
      class="files-title"
      bind:this={folderHeader}
      use:tooltip={folder}
      aria-expanded={!collapsed}
      onclick={() => setFilePanelCollapsed(!collapsed)}
    >
      <ChevronRight size={14} class={collapsed ? "chevron" : "chevron open"} aria-hidden="true" />
      <span class="label">{folderName}</span>
    </button>
    <div class="files-actions">
      <button
        type="button"
        class="action"
        use:tooltip={$t("workspace.files.newFile")}
        aria-label={$t("workspace.files.newFile")}
        onclick={() => void startCreate(folder)}
      >
        <FilePlus size={14} aria-hidden="true" />
      </button>
      <button type="button" class="action" use:tooltip={$t("workspace.files.refresh")} aria-label={$t("workspace.files.refreshAria")} onclick={refreshAll}>
        <RefreshCw size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        class="action"
        use:tooltip={$t("workspace.files.closeFolder")}
        aria-label={$t("workspace.files.closeFolder")}
        onclick={() => closeSqlFolder(profileId)}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  </header>

  <!-- Siempre montado: al plegar, el contenedor (en +layout.svelte) anima
       su alto y esto queda recortado, como el sidebar al ocultarse. inert
       lo saca del foco y de los lectores mientras esta plegado. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <nav
    class="files-scroll"
    use:scrollFade
    aria-label={$t("workspace.files.folderAria")}
    inert={collapsed}
    oncontextmenu={(event) => openMenu(event, folderMenuItems(folder))}
  >
    <ul class="tree" role="tree" use:treeKeys>
      {@render dirContents(folder, 0)}
    </ul>
  </nav>
</section>

{#if menu}
  <ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => {
    if (menu?.from?.isConnected) focusRow(menu.from, false);
    menu = null;
  }} />
{/if}
