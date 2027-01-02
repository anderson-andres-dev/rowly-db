<script lang="ts">
  import { Database, Ellipsis, Trash2 } from "@lucide/svelte";
  import { getAllWebviewWindows } from "@tauri-apps/api/webviewWindow";
  import { onMount, untrack } from "svelte";
  import { get } from "svelte/store";
  import { trashAllSaved } from "$lib/report/saved";
  import {
    addConnection,
    completeConnection,
    connect,
    connection,
    connectToProfile,
    deleteConnectionProfile,
    enterSpace,
    pendingEdit,
    reset,
    spaceConnections,
  } from "$lib/stores/connection";
  import { connectionProfiles, type ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { connectionDrivers, type ConnectionDriver } from "$lib/connections";
  import type { ConnectionUrl } from "$lib/connections/connectionUrl";
  import type { ConnectionFailure } from "$lib/types";
  import AllConnections from "$lib/components/AllConnections.svelte";
  import ConnectionFinder from "$lib/components/ConnectionFinder.svelte";
  import ConnectionForm, { type SavedConnection } from "$lib/components/ConnectionForm.svelte";
  import ConnectionLanding from "$lib/components/ConnectionLanding.svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import TrustHostDialog from "$lib/components/TrustHostDialog.svelte";
  import SpaceEditor from "$lib/components/SpaceEditor.svelte";
  import Workspace from "$lib/components/Workspace.svelte";
  import { updatePrompt } from "$lib/stores/updates";
  import { t } from "$lib/i18n";
  import { backendText } from "$lib/backend";
  import { openNewSpaceWindow, focusSpaceWindow } from "$lib/connectionWindow";
  import { consoleInTransaction } from "$lib/queryExecution";
  import { pendingCount } from "$lib/results/resultEditing";
  import { addMenu, finder, isUnnamed, offerSave, savePrompt, switcher, type AddMenu, type Finder } from "$lib/stores/connectionFlow";
  import { notifyError } from "$lib/stores/notifications";
  import { consoleOfKey } from "$lib/stores/pinnedResults";
  import { forgetProfileConsoles, queryConsoles, setSpaceHome, targetOf } from "$lib/stores/queryConsoles";
  import { editStateFor, forgetResultEdits, resultEdits } from "$lib/stores/resultEdits";
  import {
    forgetConnection, homeOf,
    loadSpaces,
    removeSpace,
    requestedSpace,
    saveSpace,
    spaceName,
    spaces,
    spacesWith,
    startItems,
    windowSpace,
    type Space,
    type StartItem,
  } from "$lib/stores/spaces";
  import { closeSqlFolder, setSqlFolder, sqlFolders } from "$lib/stores/sqlFolders";
  import { warmGrid } from "$lib/results/warmGrid";
  import { registerCommand } from "$lib/workspace/commands";
  import { changeTarget } from "$lib/workspace/consoleTarget";

  const reportError = (error: unknown) => notifyError(backendText(error));
  const load = () => loadSpaces({ consoles: get(queryConsoles).consoles, folders: get(sqlFolders).folderByProfile });

  const connected = $derived($connection.connected);
  const items = $derived(startItems($spaces, $connectionProfiles));

  // Mientras contesta el servidor, con la señal de espera ya pintada.
  $effect(() => {
    if (!$connection.connecting) return;
    const timer = setTimeout(warmGrid, 50);
    return () => clearTimeout(timer);
  });

  // En el inicio, los recientes y los que faltan de antes. La primera vez no se
  // pinta hasta tenerlos: cambiarian de orden bajo el foco.
  let loaded = $state(false);
  $effect(() => {
    if (!connected) untrack(() => void load().catch(reportError).finally(() => (loaded = true)));
  });

  // --- El inicio --------------------------------------------------------------
  type View = { name: "home" } | { name: "all" } | { name: "space"; space: Space | null; from: "home" | "all" };
  let view = $state<View>({ name: "home" });
  let spaceEditor = $state<SpaceEditor>();
  let connectingId = $state<string | null>(null);
  let startError = $state<string | null>(null);

  function show(next: View) {
    startError = null;
    view = next;
  }

  const editSpace = (space: Space | null) => show({ name: "space", space, from: view.name === "all" ? "all" : "home" });

  // Lo que otra ventana tiene abierto se ve alli: cambiarlo o abrirlo desde aqui
  // pisaria sus consolas. true si se la enfoco.
  async function openElsewhere(id: string): Promise<boolean> {
    return (await getAllWebviewWindows()).length > 1 && (await focusSpaceWindow(id));
  }

  // --- El formulario ----------------------------------------------------------
  interface FormRequest {
    driver?: ConnectionDriver;
    url?: ConnectionUrl;
    profile?: ConnectionProfile;
    error?: ConnectionFailure | null;
    intent: "connect" | "save" | "switch" | "edit";
    // El selector desde el que se abrio, para volver al cancelar.
    from?: Finder;
    // La consola que pasa a la conexion nueva.
    console?: string;
  }
  let form = $state<FormRequest | null>(null);

  const openProfile = (profile: ConnectionProfile, error: ConnectionFailure | null = null) => (form = { profile, error, intent: "connect" });

  function startConnection(request: Omit<FormRequest, "intent"> = {}) {
    // Desde el inicio, la conexion nueva abre su propio espacio.
    if (!connected) requestedSpace.set(null);
    form = { ...request, intent: !connected && view.name === "space" ? "save" : "connect" };
  }

  function closeForm(saved: SavedConnection | null) {
    const closed = form;
    form = null;
    if (!closed) return;
    if (!saved) {
      if (closed.from) finder.set(closed.from);
    } else if (closed.intent === "save") {
      spaceEditor?.include(saved.profile.id);
    } else if (closed.intent === "switch") {
      void askLeave(() => void openSaved(saved)).catch(reportError);
    } else if (closed.intent === "connect" && connected) {
      if (closed.console) void aim(closed.console, saved.profile.id);
      offerSave();
    }
  }

  // Al quedar conectado, el formulario cumplio: si no, reapareceria con datos
  // viejos al volver al inicio.
  $effect(() => {
    if (!connected) return;
    untrack(() => {
      form = null;
      view = { name: "home" };
      startError = null;
    });
  });

  // La barra y el explorador piden editar una conexion, o arreglar la que fallo.
  $effect(() => {
    const pending = $pendingEdit;
    if (!pending) return;
    form = { profile: pending.profile, error: pending.error, intent: pending.intent ?? "connect" };
    pendingEdit.set(null);
  });

  // --- Abrir ------------------------------------------------------------------
  // Con trabajo dentro se abre sin esperar a nadie, aunque no tenga ninguna
  // conexion; uno de una sola sin estrenar espera a que conecte, y si falla sale
  // el formulario, que es donde se arregla.
  function openSpace(space: Space) {
    const profiles = get(connectionProfiles);
    const members = space.connections.filter((id) => profiles.some((profile) => profile.id === id));
    const { consoles, activeByProfile } = get(queryConsoles);
    const active = consoles.find((item) => item.id === activeByProfile[space.id]);
    const home = homeOf(space, profiles, active && targetOf(active));
    const homeId = home?.id ?? space.id;
    requestedSpace.set(space.id === homeId ? null : space.id);
    // Antes de abrir: la primera consola ya nace con su destino.
    setSpaceHome(space.id, homeId);
    const worked =
      members.length !== 1 ||
      !!get(sqlFolders).folderByProfile[space.id] ||
      consoles.some((item) => item.profileId === space.id && (item.sql.trim() || item.filePath || item.table));
    if (home && !worked) {
      void connectHome(home, space.id);
      return;
    }
    enterSpace(homeId, members);
    if (home) void connectInSpace(home);
  }

  async function connectInSpace(profile: ConnectionProfile) {
    const result = await connectToProfile(profile);
    if (!result.ok && result.reason === "no-password") openProfile(profile);
  }

  function openOwn(profile: ConnectionProfile) {
    requestedSpace.set(null);
    void connectHome(profile);
  }

  async function connectHome(profile: ConnectionProfile, id = profile.id) {
    connectingId = id;
    const result = await connectToProfile(profile);
    connectingId = null;
    if (!result.ok && result.reason !== "cancelled") openProfile(profile, result.reason === "connect-failed" ? result.error : null);
  }

  function openItem(item: StartItem) {
    if (item.space) openSpace(item.space);
    else if (item.profile) openOwn(item.profile);
  }

  async function openFromStart(item: StartItem) {
    startError = null;
    if (!(await openElsewhere(item.id))) openItem(item);
  }

  // Recien comprobada en el formulario: con su contraseña, aunque no se guarde.
  async function openSaved({ profile, config, tunnel }: SavedConnection) {
    requestedSpace.set(null);
    connectingId = profile.id;
    const tables = await connect(profile.driver, config, profile.environment === "production", profile.id, tunnel);
    connectingId = null;
    if (tables === null) openProfile(profile, get(connection).error);
    else completeConnection(tables, profile.id);
  }

  // --- Cambiar y añadir -------------------------------------------------------
  const switchable = $derived(items.filter((item) => item.id !== $windowSpace));
  const addable = $derived(
    $connectionProfiles.map((profile) => profile.id).filter((id) => !$spaceConnections.some((item) => item.profileId === id)),
  );

  async function switchTo(item: StartItem) {
    if (await openElsewhere(item.id)) return;
    await askLeave(() => openItem(item));
  }

  // Añadir supone una conexion nueva; otra que ya existe es la ultima opcion.
  // Con un catalogo largo, los mas usados; el resto, en el formulario.
  const MENU_ENGINES = 8;
  const menuEngines = $derived.by(() => {
    if (connectionDrivers.length <= MENU_ENGINES) return connectionDrivers;
    const uses = (id: ConnectionDriver) => $connectionProfiles.filter((profile) => profile.driver === id).length;
    return [...connectionDrivers].sort((a, b) => uses(b.id) - uses(a.id)).slice(0, MENU_ENGINES);
  });
  const addItems = $derived([
    ...menuEngines.map((driver) => ({
      label: driver.name,
      engine: { driver: driver.id },
      action: () => startConnection({ driver: driver.id, console: adding?.console }),
    })),
    ...(menuEngines.length < connectionDrivers.length
      ? [{ label: `${$t("connections.engine.other")}…`, icon: Ellipsis, action: () => startConnection({ console: adding?.console }) }]
      : []),
    ...(addable.length > 0
      ? [{ label: `${$t("explorer.connection.addExisting")}…`, icon: Database, separatorBefore: true, action: openExisting }]
      : []),
  ]);
  // El menu se cierra antes de que corra lo elegido: aqui queda para quien era.
  let adding: AddMenu | null = null;
  let addOpener: HTMLElement | null = null;
  $effect(() => {
    if (!$addMenu) return;
    adding = $addMenu;
    addOpener = document.activeElement as HTMLElement | null;
  });

  function openExisting() {
    if (adding) finder.set({ mode: "add", place: adding, console: adding.console });
  }

  function closeAdd() {
    addMenu.set(null);
    if (addOpener?.isConnected) addOpener.focus({ preventScroll: true });
  }

  async function aim(consoleId: string, id: string) {
    const blocked = await changeTarget(consoleId, id);
    if (blocked) notifyError($t(`connections.target.${blocked}`));
  }

  function addToSpace(profile: ConnectionProfile, consoleId?: string) {
    addConnection(profile.id);
    if (consoleId) void aim(consoleId, profile.id);
    offerSave();
    void connectInSpace(profile);
  }

  // Cerrar lo abierto suelta sus conexiones: antes avisa de lo que se revierte y
  // de los cambios sin aplicar.
  let leaving = $state<{ name: string; rollback: boolean; pending: string[]; then: () => void } | null>(null);

  async function askLeave(then: () => void) {
    const id = get(windowSpace);
    const consoles = get(queryConsoles).consoles.filter((item) => item.profileId === id);
    const own = new Set(consoles.map((item) => item.id));
    const edits = get(resultEdits);
    const pending = Object.keys(edits).filter((key) => own.has(consoleOfKey(key)) && pendingCount(editStateFor(edits, key).edits) > 0);
    const rollback = (await Promise.all(consoles.map((item) => consoleInTransaction(item.id)))).includes(true);
    if (!rollback && pending.length === 0) return leave(then);
    const space = get(spaces).find((item) => item.id === id);
    const profiles = get(connectionProfiles);
    leaving = { name: space ? spaceName(space, profiles) : (profiles.find((profile) => profile.id === id)?.name ?? ""), rollback, pending, then };
  }

  function leave(then: () => void) {
    savePrompt.set(false);
    finder.set(null);
    requestedSpace.set(null);
    reset();
    then();
  }

  $effect(() => {
    if (!connected) return;
    const stop = [
      registerCommand("close-connection", "global", () => void askLeave(() => {}).catch(reportError)),
      registerCommand("open-recent", "global", () => {
        const box = get(switcher)?.getBoundingClientRect();
        if (!box || get(finder) || document.querySelector("dialog[open]")) return false;
        finder.set({ mode: "switch", place: { x: box.left, y: box.bottom + 4 } });
        // Los que otra ventana haya creado llegan enseguida.
        void load().catch(reportError);
      }),
    ];
    return () => stop.forEach((unregister) => unregister());
  });
  // Con un espacio abierto, el nuevo va en otra ventana.
  $effect(() =>
    registerCommand("new-space", "global", () => {
      if (connected) void openNewSpaceWindow().catch(reportError);
      else editSpace(null);
    }),
  );
  // Con un espacio abierto, la conexion nueva se suma a el.
  $effect(() =>
    registerCommand("new-connection", "global", () => {
      if (!$connection.connecting) startConnection();
    }),
  );

  // Sin conexion no hay consolas: lo nuevo es una conexion.
  $effect(() => {
    if (connected) return;
    return registerCommand("new-query-console", "global", () => {
      if ($connection.connecting) return false;
      startConnection();
    });
  });

  // --- Guardar, editar y borrar -----------------------------------------------
  async function storeSpace(existing: Space | null, data: { name: string; folder: string | null; connections: string[] }) {
    const { folder, ...rest } = data;
    const space: Space = { version: 1, id: existing?.id ?? crypto.randomUUID(), lastOpenedAt: existing?.lastOpenedAt ?? Date.now(), ...rest };
    try {
      await saveSpace(space);
    } catch (error) {
      reportError(error);
      return;
    }
    if (folder) setSqlFolder(space.id, folder);
    else if (existing) closeSqlFolder(space.id);
    if (existing) show({ name: view.name === "space" ? view.from : "home" });
    else openSpace(space);
  }

  async function edit(item: StartItem) {
    if (item.profile) form = { profile: item.profile, intent: "edit" };
    else if (item.space && !(await openElsewhere(item.id))) editSpace(item.space);
  }

  let deleting = $state<StartItem | null>(null);

  async function askDelete(item: StartItem) {
    if (!(await openElsewhere(item.id))) deleting = item;
  }

  async function confirmDelete(item: StartItem) {
    deleting = null;
    startError = null;
    try {
      if (item.profile) {
        await trashAllSaved(item.id);
        await deleteConnectionProfile(item.id);
        await forgetConnection(item.id);
      } else {
        await removeSpace(item.id);
        forgetProfileConsoles(item.id);
        closeSqlFolder(item.id);
      }
    } catch (error) {
      if (item.profile) startError = $t("connections.delete.failed", { error: String(error) });
      else reportError(error);
    }
    if (get(connectionProfiles).length === 0 && get(spaces).length === 0) show({ name: "home" });
  }

  // Una ventana abierta para un espacio llega con ?space=<id>; si es el de
  // una conexion que aun no se guardo, se conecta a ella.
  onMount(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("new")) startConnection();
    if (params.has("new-space")) editSpace(null);
    const spaceId = params.get("space");
    if (spaceId) {
      void load()
        .then(() => {
          const item = get(spaces).find((candidate) => candidate.id === spaceId);
          const own = get(connectionProfiles).find((candidate) => candidate.id === spaceId);
          if (item) openSpace(item);
          else if (own) openOwn(own);
        })
        .catch(reportError);
    }
  });
</script>

<div class="stage">
  {#if connected}
    <Workspace />
  {:else if view.name === "space"}
    {@const { space, from } = view}
    <SpaceEditor
      bind:this={spaceEditor}
      {space}
      folder={space ? ($sqlFolders.folderByProfile[space.id] ?? null) : null}
      profiles={$connectionProfiles}
      onsave={(data) => void storeSpace(space, data)}
      onback={() => show({ name: from })}
      onnewconnection={() => startConnection()}
    />
  {:else if view.name === "all" && items.length > 0}
    <AllConnections
      {items}
      {connectingId}
      error={startError}
      onback={() => show({ name: "home" })}
      onopen={(item) => void openFromStart(item).catch(reportError)}
      onedit={(item) => void edit(item).catch(reportError)}
      ondelete={(item) => void askDelete(item).catch(reportError)}
      onnew={() => startConnection()}
    />
  {:else if loaded}
    <ConnectionLanding
      {items}
      {connectingId}
      error={startError}
      onopen={(item) => void openFromStart(item).catch(reportError)}
      onedit={(item) => void edit(item).catch(reportError)}
      ondelete={(item) => void askDelete(item).catch(reportError)}
      onnew={(driver) => startConnection({ driver })}
      onurl={(url) => startConnection({ url })}
      onall={() => show({ name: "all" })}
      onnewspace={() => editSpace(null)}
    />
  {/if}

  {#if deleting}
    {@const item = deleting}
    <ConfirmDialog
      icon={Trash2}
      title={$t(item.profile ? "connections.delete.title" : "connections.spaces.removeTitle", { name: item.name })}
      message={$t(item.profile ? "connections.delete.message" : "connections.spaces.removeMessage")}
      profile={item.profile}
      place={item.profile ? `${item.profile.host}:${item.profile.port}` : ""}
      confirmLabel={$t("connections.delete.confirm")}
      onconfirm={() => void confirmDelete(item)}
      oncancel={() => (deleting = null)}
    />
  {/if}

  {#if leaving}
    {@const prompt = leaving}
    <ConfirmDialog
      tone={prompt.pending.length > 0 ? "danger" : "warning"}
      title={$t("connections.rollback.title", { title: prompt.name })}
      message={[prompt.rollback && $t("connections.rollback.message"), prompt.pending.length > 0 && $t("connections.remove.pending")].filter(Boolean).join(" ")}
      confirmLabel={$t(prompt.rollback ? "connections.rollback.confirm" : "common.discard")}
      onconfirm={() => {
        // Se lee antes de cerrar: prompt sigue a leaving y quedaria en null.
        const { pending, then } = prompt;
        leaving = null;
        for (const key of pending) forgetResultEdits(key);
        leave(then);
      }}
      oncancel={() => (leaving = null)}
    />
  {/if}

  <!-- Una version nueva al abrir: solo en el inicio, nunca dentro de una
       conexion ni encima de otro modal. -->
  {#if !connected && view.name !== "space" && $updatePrompt && !deleting && !form}
    {#await import("$lib/components/UpdatePrompt.svelte") then { default: UpdatePrompt }}
      <UpdatePrompt release={$updatePrompt} />
    {/await}
  {/if}

  {#if connected && $addMenu}
    <ContextMenu
      x={$addMenu.x}
      y={$addMenu.y}
      above={$addMenu.above}
      align={$addMenu.above ? "end" : "start"}
      head={{ title: $t("connections.newConnection") }}
      label={$t("explorer.connection.add")}
      items={addItems}
      onclose={closeAdd}
    />
  {/if}

  {#if connected && $finder}
    {@const request = $finder}
    <ConnectionFinder
      mode={request.mode}
      place={request.place}
      items={{ switchable: request.mode === "add" ? items : switchable, addable }}
      query={request.query}
      onswitch={(item) => {
        finder.set(null);
        void switchTo(item).catch(reportError);
      }}
      onadd={(item) => {
        // Se lee antes de cerrar: request sigue a $finder y quedaria en null.
        const target = request.console;
        finder.set(null);
        if (item.profile) addToSpace(item.profile, target);
      }}
      onnew={(query) => {
        const from = { ...request, query };
        finder.set(null);
        form = { intent: "switch", from };
      }}
      onsavespace={isUnnamed($windowSpace, $spaceConnections.length)
        ? () => {
            finder.set(null);
            savePrompt.set(true);
          }
        : null}
      onclose={() => finder.set(null)}
    />
  {/if}

  {#if form}
    <ConnectionForm
      driver={form.driver}
      url={form.url}
      profile={form.profile}
      initialError={form.error}
      intent={form.intent}
      onclose={closeForm}
    />
  {/if}
  <TrustHostDialog />
</div>

<style>
  .stage {
    height: 100%;
    min-height: 0;
  }
</style>
