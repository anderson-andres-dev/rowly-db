<script lang="ts">
  import { getAllWebviewWindows } from "@tauri-apps/api/webviewWindow";
  import { onMount, untrack } from "svelte";
  import { get } from "svelte/store";
  import { trashAllSaved } from "$lib/report/saved";
  import { connection, connectToProfile, enterSpace, deleteConnectionProfile, pendingEdit } from "$lib/stores/connection";
  import {
    connectionProfiles,
    type ConnectionProfile,
  } from "$lib/stores/connectionProfiles";
  import type { ConnectionDriver } from "$lib/connections";
  import type { ConnectionFailure } from "$lib/types";
  import ConnectionLanding from "$lib/components/ConnectionLanding.svelte";
  import { updatePrompt } from "$lib/stores/updates";
  import DriverPicker from "$lib/components/DriverPicker.svelte";
  import ConnectionForm from "$lib/components/ConnectionForm.svelte";
  import Workspace from "$lib/components/Workspace.svelte";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import { t } from "$lib/i18n";
  import { open as pickPath } from "@tauri-apps/plugin-dialog";
  import NewSpaceDialog from "$lib/components/NewSpaceDialog.svelte";
  import { backendText } from "$lib/backend";
  import { openNewSpaceWindow, focusSpaceWindow } from "$lib/connectionWindow";
  import { notifyError } from "$lib/stores/notifications";
  import { forgetProfileConsoles, queryConsoles, setSpaceHome, targetOf } from "$lib/stores/queryConsoles";
  import { loadSpaces, recentSpaces, removeSpace, requestedSpace, saveSpace, spaces, type Space } from "$lib/stores/spaces";
  import { closeSqlFolder, setSqlFolder, sqlFolders } from "$lib/stores/sqlFolders";
  import { warmGrid } from "$lib/results/warmGrid";
  import { registerCommand } from "$lib/workspace/commands";

  // "Nueva conexion" abre primero el modal de motores (DriverPicker) y al
  // elegir uno, el formulario; la pantalla de conexiones queda detras.
  let choosingDriver = $state(false);
  let selectedDriver = $state<ConnectionDriver | null>(null);
  let activeProfile = $state<ConnectionProfile | null>(null);
  let fallbackError = $state<ConnectionFailure | null>(null);
  let formIntent = $state<"connect" | "edit">("connect");
  let connectingId = $state<string | null>(null);
  let deletingProfile = $state<ConnectionProfile | null>(null);
  let deleteError = $state<string | null>(null);

  // Mientras contesta el servidor, con la señal de espera ya pintada.
  $effect(() => {
    if (!$connection.connecting) return;
    const timer = setTimeout(warmGrid, 50);
    return () => clearTimeout(timer);
  });

  function startConnection() {
    // Desde el inicio, la conexion nueva abre su propio espacio.
    if (!$connection.connected) requestedSpace.set(null);
    selectedDriver = null;
    activeProfile = null;
    choosingDriver = true;
  }

  // --- Espacios -------------------------------------------------------------
  let newSpace = $state<{ folder: null } | null>(null);
  let removingSpace = $state<Space | null>(null);
  const reportError = (error: unknown) => notifyError(backendText(error));
  const load = () => loadSpaces({ consoles: get(queryConsoles).consoles, folders: get(sqlFolders).folderByProfile });

  // La conexion principal es la del propio perfil; en un espacio creado, la de
  // su consola activa y, sin ella, la primera que exista. El de una carpeta
  // puede no tener ninguna. Con trabajo dentro se abre sin esperar a nadie; uno
  // de una sola conexion sin estrenar espera a que conecte, y si falla sale el
  // formulario, que es donde se arregla.
  async function openSpace(space: Space, { checked = false } = {}) {
    // Dos ventanas con el mismo espacio se pisarian las consolas.
    // Una ventana abierta para este espacio ya lo comprobo quien la abrio.
    if (!checked && (await getAllWebviewWindows()).length > 1 && (await focusSpaceWindow(space.id))) return;
    const profiles = get(connectionProfiles);
    const find = (id: string) => profiles.find((profile) => profile.id === id);
    const members = space.connections.filter((id) => find(id));
    const { consoles, activeByProfile } = get(queryConsoles);
    const active = consoles.find((item) => item.id === activeByProfile[space.id]);
    const home = find(space.id) ?? (active && find(targetOf(active))) ?? find(members[0] ?? "");
    const homeId = home?.id ?? space.id;
    requestedSpace.set(space.id === homeId ? null : space.id);
    // Antes de abrir: la primera consola ya nace con su destino.
    setSpaceHome(space.id, homeId);
    const worked =
      members.length !== 1 ||
      !!get(sqlFolders).folderByProfile[space.id] ||
      consoles.some((item) => item.profileId === space.id && (item.sql.trim() || item.filePath || item.table));
    if (home && !worked) {
      void connectHome(home);
      return;
    }
    enterSpace(homeId, members);
    if (home) void connectInSpace(home);
  }

  async function connectInSpace(profile: ConnectionProfile) {
    const result = await connectToProfile(profile);
    if (!result.ok && result.reason === "no-password") openProfile(profile, null);
  }

  async function createSpace(data: { name: string; folder: string | null; connections: string[] }) {
    newSpace = null;
    const space: Space = { version: 1, id: crypto.randomUUID(), name: data.name, connections: data.connections, lastOpenedAt: Date.now() };
    try {
      await saveSpace(space);
    } catch (error) {
      reportError(error);
      return;
    }
    if (data.folder) setSqlFolder(space.id, data.folder);
    void openSpace(space);
  }

  // Una carpeta que ya es de un espacio abre ese; si no, se crea uno sin
  // conexiones: para leer y ordenar .sql no hace falta ninguna base.
  async function openFolderSpace() {
    const folder = await pickPath({ directory: true, multiple: false });
    if (typeof folder !== "string") return;
    const folders = get(sqlFolders).folderByProfile;
    const existing = recentSpaces(get(spaces), get(connectionProfiles)).find((space) => folders[space.id] === folder);
    if (existing) void openSpace(existing);
    else await createSpace({ name: folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder, folder, connections: [] });
  }

  async function confirmRemoveSpace(space: Space) {
    removingSpace = null;
    try {
      await removeSpace(space.id);
    } catch (error) {
      reportError(error);
      return;
    }
    forgetProfileConsoles(space.id);
    closeSqlFolder(space.id);
  }

  // Con un espacio abierto, el nuevo va en otra ventana.
  $effect(() =>
    registerCommand("new-space", "global", () => {
      if ($connection.connected) void openNewSpaceWindow().catch(reportError);
      else newSpace = { folder: null };
    }),
  );
  $effect(() => {
    if (!$connection.connected) return registerCommand("open-sql-folder", "global", () => void openFolderSpace().catch(reportError));
  });
  // En el inicio, los recientes y los que faltan de antes.
  $effect(() => {
    if (!$connection.connected) untrack(() => void load().catch(reportError));
  });

  // Con un espacio abierto, la conexion nueva se suma a el.
  $effect(() =>
    registerCommand("new-connection", "global", () => {
      if (!$connection.connecting) startConnection();
    }),
  );
  const connected = $derived($connection.connected);

  function selectDriver(driver: ConnectionDriver) {
    choosingDriver = false;
    selectedDriver = driver;
    activeProfile = null;
    fallbackError = null;
    formIntent = "connect";
  }

  function openProfile(
    profile: ConnectionProfile,
    error: ConnectionFailure | null = null,
    intent: "connect" | "edit" = "connect",
  ) {
    choosingDriver = false;
    activeProfile = profile;
    selectedDriver = profile.driver;
    fallbackError = error;
    formIntent = intent;
  }

  // Elegida de la lista, abre el espacio que la tiene, el mas reciente; sin
  // ninguno, el suyo.
  function handleConnect(profile: ConnectionProfile) {
    const space = recentSpaces(get(spaces), get(connectionProfiles)).find((item) => item.connections.includes(profile.id));
    if (space) void openSpace(space);
    else openOwn(profile);
  }

  function openOwn(profile: ConnectionProfile) {
    requestedSpace.set(null);
    void connectHome(profile);
  }

  async function connectHome(profile: ConnectionProfile) {
    connectingId = profile.id;
    const result = await connectToProfile(profile);
    connectingId = null;
    if (!result.ok) {
      openProfile(profile, result.reason === "connect-failed" ? result.error : null);
    }
  }

  async function confirmDelete(profile: ConnectionProfile) {
    deletingProfile = null;
    try {
      await trashAllSaved(profile.id);
      await deleteConnectionProfile(profile.id);
      deleteError = null;
    } catch (error) {
      deleteError = $t("connections.delete.failed", { error: String(error) });
    }
  }

  function closeForm() {
    selectedDriver = null;
    activeProfile = null;
    fallbackError = null;
  }

  // Al quedar conectado, los modales de esta pagina (motor y formulario)
  // cumplieron su funcion: se cierran y se limpia su estado. Si no, siguen
  // "vivos" ocultos detras del Workspace y reaparecen con datos viejos al
  // volver a la pantalla de conexiones.
  $effect(() => {
    if (!connected) return;
    untrack(() => {
      choosingDriver = false;
      closeForm();
    });
  });

  // Una ventana abierta para un espacio llega con ?space=<id>; si es el de
  // una conexion que aun no se guardo, se conecta a ella.
  onMount(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("new")) startConnection();
    if (params.has("new-space")) newSpace = { folder: null };
    const spaceId = params.get("space");
    if (spaceId) {
      void load()
        .then(() => {
          const space = get(spaces).find((candidate) => candidate.id === spaceId);
          const own = get(connectionProfiles).find((candidate) => candidate.id === spaceId);
          if (space) void openSpace(space, { checked: true });
          else if (own) openOwn(own);
        })
        .catch(reportError);
    }
  });

  // Puente para cuando el selector de conexiones del topbar (+layout.svelte)
  // falla al cambiar de conexion: abre el modal de edicion con el perfil y
  // el error correspondientes, igual que si hubiera fallado desde esta pagina.
  $effect(() => {
    const pending = $pendingEdit;
    if (pending) {
      openProfile(pending.profile, pending.error, pending.intent);
      pendingEdit.set(null);
    }
  });
</script>

<div class="stage">
  {#if $connection.connected}
    <Workspace />
  {:else}
    <ConnectionLanding
      profiles={$connectionProfiles}
      {connectingId}
      onnewconnection={startConnection}
      onconnect={handleConnect}
      onedit={(profile) => {
        requestedSpace.set(null);
        openProfile(profile, null, "edit");
      }}
      ondelete={(profile) => (deletingProfile = profile)}
      error={deleteError}
      spaces={recentSpaces($spaces, $connectionProfiles)}
      folders={$sqlFolders.folderByProfile}
      onopenspace={(space) => void openSpace(space).catch(reportError)}
      onremovespace={(space) => (removingSpace = space)}
      onnewspace={() => (newSpace = { folder: null })}
      onopenfolder={() => void openFolderSpace().catch(reportError)}
    />
  {/if}

  {#if deletingProfile}
    {@const profile = deletingProfile}
    <ConfirmDialog
      title={$t("connections.delete.title", { name: profile.name })}
      message={$t("connections.delete.message")}
      confirmLabel={$t("connections.delete.confirm")}
      onconfirm={() => void confirmDelete(profile)}
      oncancel={() => (deletingProfile = null)}
    />
  {/if}

  {#if newSpace}
    <NewSpaceDialog
      profiles={$connectionProfiles}
      folder={newSpace.folder}
      oncreate={(data) => void createSpace(data)}
      oncancel={() => (newSpace = null)}
    />
  {/if}

  {#if removingSpace}
    {@const space = removingSpace}
    <ConfirmDialog
      title={$t("connections.spaces.removeTitle", { name: space.name })}
      message={$t("connections.spaces.removeMessage")}
      confirmLabel={$t("connections.spaces.removeConfirm")}
      onconfirm={() => void confirmRemoveSpace(space)}
      oncancel={() => (removingSpace = null)}
    />
  {/if}

  {#if choosingDriver}
    <DriverPicker onselect={selectDriver} oncancel={() => (choosingDriver = false)} />
  {/if}

  <!-- Una version nueva al abrir: solo en la pantalla principal, nunca dentro
       de una conexion ni encima de otro modal. -->
  {#if !$connection.connected && $updatePrompt && !deletingProfile && !choosingDriver && !selectedDriver}
    {#await import("$lib/components/UpdatePrompt.svelte") then { default: UpdatePrompt }}
      <UpdatePrompt release={$updatePrompt} />
    {/await}
  {/if}

  {#if selectedDriver}
    <ConnectionForm
      driver={selectedDriver}
      profile={activeProfile}
      initialError={fallbackError}
      intent={formIntent}
      onclose={closeForm}
    />
  {/if}
</div>

<style>
  .stage {
    height: 100%;
    min-height: 0;
  }
</style>
