<script lang="ts">
  import { tooltip } from "$lib/tooltip";
  import { glide } from "$lib/motion";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { browser } from "$app/environment";
  import { Database, FolderOpen, Layers, LayoutGrid, List, LoaderCircle, Pencil, Trash2 } from "@lucide/svelte";
  import { spaceName, type Space } from "$lib/stores/spaces";
  import Button from "$lib/components/Button.svelte";
  import { getDriver } from "$lib/connections";
  import ConnectionAvatar from "$lib/components/ConnectionAvatar.svelte";
  import RowlyMark from "$lib/components/RowlyMark.svelte";
  import { NEUTRAL_IDENTITY_COLOR } from "$lib/connectionColors";
  import { t } from "$lib/i18n";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { loadLastProfileId } from "$lib/stores/connection";

  let {
    profiles,
    connectingId = null,
    onnewconnection,
    onconnect,
    onedit,
    ondelete,
    error = null,
    spaces = [],
    folders = {},
    onopenspace,
    onremovespace,
    onnewspace,
    onopenfolder,
  }: {
    profiles: ConnectionProfile[];
    connectingId?: string | null;
    onnewconnection: () => void;
    onconnect: (profile: ConnectionProfile) => void;
    onedit: (profile: ConnectionProfile) => void;
    ondelete: (profile: ConnectionProfile) => void;
    error?: string | null;
    // Los espacios recientes, ya en orden, y la carpeta de cada uno.
    spaces?: Space[];
    folders?: Record<string, string>;
    onopenspace: (space: Space) => void;
    onremovespace: (space: Space) => void;
    onnewspace: () => void;
    onopenfolder: () => void;
  } = $props();

  // Sin elegir, los recientes; si no hay ninguno, las conexiones.
  let chosenTab = $state<"spaces" | "connections" | null>(null);
  const tab = $derived(chosenTab ?? (spaces.length > 0 ? "spaces" : "connections"));

  const byId = (id: string) => profiles.find((profile) => profile.id === id);
  const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? "";

  type View = "cards" | "list";
  const VIEW_KEY = "khipu:connections-view:v1";

  function loadView(): View {
    if (!browser) return "cards";
    try {
      return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "cards";
    } catch {
      return "cards";
    }
  }

  let view = $state<View>(loadView());

  function setView(next: View) {
    view = next;
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Sin almacenamiento, la vista dura lo que dure la sesion.
    }
  }

  // Primero las conexiones sin grupo, sin titulo; despues una seccion por
  // grupo, en orden alfabetico.
  const sections = $derived.by(() => {
    const byGroup = new Map<string, ConnectionProfile[]>();
    for (const profile of profiles) {
      const key = profile.group ?? "";
      byGroup.set(key, [...(byGroup.get(key) ?? []), profile]);
    }
    const named = [...byGroup.keys()].filter((key) => key !== "").sort((a, b) => a.localeCompare(b));
    const ordered = [...(byGroup.has("") ? [""] : []), ...named];
    return ordered.map((key) => ({
      title: key || null,
      profiles: byGroup.get(key) ?? [],
    }));
  });

  const busy = $derived(connectingId !== null);

  // La ultima conexion usada queda resaltada y con el foco: al abrir la app
  // basta Enter para volver a ella.
  const lastProfileId = loadLastProfileId();

  function focusIfLast(node: HTMLButtonElement, profileId: string) {
    if (profileId === lastProfileId) node.focus();
  }

  function focusFirst(node: HTMLButtonElement, index: number) {
    if (index === 0) node.focus();
  }

  function identityStyle(profile: ConnectionProfile): string {
    return `--identity: ${profile.color ?? NEUTRAL_IDENTITY_COLOR}`;
  }

  function endpoint(profile: ConnectionProfile): string {
    return `${profile.host}:${profile.port}`;
  }

  // En la tarjeta el puerto solo aparece si no es el de siempre del motor.
  function shortEndpoint(profile: ConnectionProfile): string {
    return profile.port === getDriver(profile.driver).defaultPort ? profile.host : endpoint(profile);
  }
</script>

{#snippet cornerActions(profile: ConnectionProfile)}
  <button
    class="corner-button"
    type="button"
    aria-label={$t("connections.landing.editLabel", { name: profile.name })}
    use:tooltip={$t("connections.landing.editTitle")}
    disabled={busy}
    onclick={(event) => {
      event.stopPropagation();
      onedit(profile);
    }}
  >
    <Pencil size={14} aria-hidden="true" />
  </button>
  <button
    class="corner-button danger"
    type="button"
    aria-label={$t("connections.landing.deleteLabel", { name: profile.name })}
    use:tooltip={$t("connections.landing.deleteTitle")}
    disabled={busy}
    onclick={(event) => {
      event.stopPropagation();
      ondelete(profile);
    }}
  >
    <Trash2 size={14} aria-hidden="true" />
  </button>
{/snippet}

<section class="landing ui-panel" aria-labelledby="connection-state-title">
  {#if profiles.length === 0 && spaces.length === 0}
    <div class="empty">
      <span class="brand-mark"><RowlyMark /></span>
      <h1 id="connection-state-title">{$t("connections.landing.emptyTitle")}</h1>
      <Button type="button" variant="primary" onclick={onnewconnection}>{$t("connections.newConnection")}</Button>
      <Button type="button" variant="secondary" onclick={onopenfolder}>{$t("connections.spaces.openFolder")}</Button>
    </div>
  {:else}
    <div class="home">
      <nav class="start" aria-label="Rowly DB">
        <h1 id="connection-state-title">Rowly DB</h1>
        <button type="button" onclick={onnewconnection}><Database size={16} aria-hidden="true" />{$t("connections.newConnection")}</button>
        <button type="button" onclick={onopenfolder}><FolderOpen size={16} aria-hidden="true" />{$t("connections.spaces.openFolder")}</button>
        <button type="button" onclick={onnewspace}><Layers size={16} aria-hidden="true" />{$t("connections.spaces.new")}</button>
      </nav>
      <div class="saved">
      <header class="landing-header">
        <div class="ui-segmented tabs" use:glide={'[aria-pressed="true"]'} role="group">
          <button type="button" aria-pressed={tab === "spaces"} onclick={() => (chosenTab = "spaces")}>{$t("connections.spaces.recent")}</button>
          <button type="button" aria-pressed={tab === "connections"} onclick={() => (chosenTab = "connections")}>{$t("connections.spaces.connections")}</button>
        </div>
        {#if tab === "connections"}
          <div class="ui-segmented" use:glide={'[aria-pressed="true"]'} role="group" aria-label={$t("connections.landing.view")}>
            <button
              type="button"
              aria-pressed={view === "cards"}
              aria-label={$t("connections.landing.viewCards")}
              use:tooltip={$t("connections.landing.cards")}
              onclick={() => setView("cards")}
            >
              <LayoutGrid size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={view === "list"}
              aria-label={$t("connections.landing.viewList")}
              use:tooltip={$t("connections.landing.list")}
              onclick={() => setView("list")}
            >
              <List size={16} aria-hidden="true" />
            </button>
          </div>
        {/if}
      </header>
      {#if error}
        <p class="landing-error" role="alert">{error}</p>
      {/if}

      {#if tab === "spaces"}
        {#if spaces.length === 0}
          <p>{$t("connections.spaces.empty")}</p>
        {:else}
          <div class="list" role="list">
            {#each spaces as space, index (space.id)}
              {@const title = spaceName(space, profiles)}
              {@const members = space.connections.map(byId).filter((profile) => profile !== undefined)}
              <div class="row" role="listitem" style={members[0] ? identityStyle(members[0]) : ""}>
                <button
                  class="row-main space-main"
                  type="button"
                  aria-label={$t("connections.spaces.open", { name: title })}
                  disabled={busy}
                  use:focusFirst={index}
                  onclick={() => onopenspace(space)}
                >
                  <ConnectionAvatar name={title} color={members[0]?.color} size={24} />
                  <span class="row-name"><strong>{title}</strong></span>
                  <span class="space-members">
                    {#each members as member (member.id)}
                      <span class="row-driver">
                        <DriverLogo driver={member.driver} color={member.color} size={15} tile />
                        {member.name === title ? getDriver(member.driver).name : member.name}
                        {#if member.environment === "production"}<EnvironmentBadge environment="production" />{/if}
                      </span>
                    {/each}
                  </span>
                  <span class="row-database">{folders[space.id] ? baseName(folders[space.id]) : ""}</span>
                </button>
                {#if !byId(space.id)}
                  <div class="row-corner">
                    <button
                      class="corner-button danger"
                      type="button"
                      aria-label={$t("connections.spaces.remove", { name: title })}
                      onclick={() => onremovespace(space)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      {:else}
      {#each sections as section (section.title ?? "")}
        <section class="group" aria-label={section.title ?? $t("connections.landing.ungrouped")}>
          {#if section.title}
            <h2 class="group-title">
              {section.title}
              <span class="group-count">{section.profiles.length}</span>
            </h2>
          {/if}

          {#if view === "cards"}
            <div class="card-grid">
              {#each section.profiles as profile (profile.id)}
                {@const driver = getDriver(profile.driver)}
                <div
                  class="card"
                  class:connecting={connectingId === profile.id}
                  class:recent={profile.id === lastProfileId}
                  style={identityStyle(profile)}>
                  <button
                    class="card-main"
                    type="button"
                    aria-label={$t("connections.landing.connectTo", { name: profile.name, driver: driver.name })}
                    aria-busy={connectingId === profile.id}
                    disabled={busy}
                    use:focusIfLast={profile.id}
                    onclick={() => onconnect(profile)}
                  >
                    <span class="portrait">
                      <ConnectionAvatar name={profile.name} color={profile.color} size={32} />
                      <span class="portrait-driver"><DriverLogo driver={profile.driver} color={profile.color} size={15} /></span>
                    </span>
                    <!-- Dos lineas: nombre y base@host. El motor lo dice su logo
                         y el entorno va como icono. -->
                    <span class="card-text">
                      <span class="card-name">
                        <strong>{profile.name}</strong>
                        {#if profile.environment}
                          <EnvironmentBadge environment={profile.environment} />
                        {/if}
                      </span>
                      <span class="meta">
                        {profile.database || $t("connections.form.databaseAll")}@{shortEndpoint(profile)}
                      </span>
                    </span>
                  </button>
                  <div class="card-corner">
                    {#if connectingId === profile.id}
                      <LoaderCircle size={16} class="spin" aria-label={$t("connections.connecting")} />
                    {:else}
                      {@render cornerActions(profile)}
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
          {:else}
            <div class="list" role="list">
              {#each section.profiles as profile (profile.id)}
                {@const driver = getDriver(profile.driver)}
                <div
                  class="row"
                  class:connecting={connectingId === profile.id}
                  class:recent={profile.id === lastProfileId}
                  role="listitem"
                  style={identityStyle(profile)}
                >
                  <button
                    class="row-main"
                    type="button"
                    aria-label={$t("connections.landing.connectTo", { name: profile.name, driver: driver.name })}
                    aria-busy={connectingId === profile.id}
                    disabled={busy}
                    use:focusIfLast={profile.id}
                    onclick={() => onconnect(profile)}
                  >
                    <ConnectionAvatar name={profile.name} color={profile.color} size={24} />
                    <span class="row-name">
                      <strong>{profile.name}</strong>
                      {#if profile.environment}
                        <EnvironmentBadge environment={profile.environment} />
                      {/if}
                    </span>
                    <span class="row-driver">
                      <DriverLogo driver={profile.driver} color={profile.color} size={15} tile />
                      {driver.name}
                    </span>
                    <span class="row-database">{profile.database || $t("connections.form.databaseAll")}</span>
                    <code class="endpoint">{endpoint(profile)}</code>
                  </button>
                  <div class="row-corner">
                    {#if connectingId === profile.id}
                      <LoaderCircle size={16} class="spin" aria-label={$t("connections.connecting")} />
                    {:else}
                      {@render cornerActions(profile)}
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </section>
      {/each}
      {/if}
      </div>
    </div>
  {/if}
</section>

<style>
  .landing {
    width: 100%;
    height: 100%;
    overflow: auto;
    padding: var(--space-6);
    box-sizing: border-box;
  }

  .empty {
    display: flex;
    min-height: 100%;
    box-sizing: border-box;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    text-align: center;
  }

  .brand-mark {
    display: block;
    margin-bottom: var(--space-1);
  }

  .home {
    display: grid;
    width: min(100%, 68rem);
    grid-template-columns: 12rem minmax(0, 1fr);
    gap: var(--space-6);
    margin: 0 auto;
    padding-top: clamp(var(--space-5), 6vh, 3.5rem);
  }

  .saved {
    min-width: 0;
  }

  .start {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: var(--space-1);
  }

  .start h1 {
    margin-bottom: var(--space-4);
  }

  .start button {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    text-align: left;
    cursor: pointer;
  }

  .start button:hover {
    background: var(--surface-hover);
  }

  .start button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .tabs button {
    padding-inline: var(--space-3);
  }

  .row-main.space-main {
    grid-template-columns: 1.5rem minmax(6rem, 1fr) minmax(0, 2fr) minmax(0, max-content);
  }

  .space-members {
    display: flex;
    min-width: 0;
    gap: var(--space-3);
    overflow: hidden;
  }

  .landing-header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--space-4);
    margin-bottom: var(--space-6);
  }

  .landing-error {
    margin: calc(-1 * var(--space-3)) 0 var(--space-4);
    color: var(--danger);
    font-size: 0.8125rem;
  }

  h1 {
    margin: 0 0 var(--space-1);
    color: var(--text-primary);
    font-size: var(--font-size-heading);
    font-weight: var(--font-weight-heading);
    letter-spacing: var(--tracking-heading);
    line-height: var(--leading-heading);
  }

  p {
    margin: 0;
    color: var(--text-secondary);
    line-height: var(--leading-body);
  }

  .group + .group {
    margin-top: var(--space-6);
  }

  .group-title {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    margin: 0 0 var(--space-3);
    color: var(--text-secondary);
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .group-count {
    font-weight: 400;
    letter-spacing: 0;
    opacity: 0.8;
  }

  /* --- Identidad compartida por tarjetas y filas ------------------------ */

  .endpoint {
    overflow: hidden;
    color: var(--text-secondary);
    font-family: ui-monospace, "SF Mono", "JetBrains Mono", monospace;
    font-size: 0.72rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .corner-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 5px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    opacity: 0;
    transition:
      opacity var(--duration-fast),
      color var(--duration-fast),
      background-color var(--duration-fast);
  }

  .card:hover .corner-button,
  .card:has(.corner-button:focus-visible) .corner-button,
  .row:hover .corner-button,
  .row:has(.corner-button:focus-visible) .corner-button {
    opacity: 1;
  }

  .corner-button:hover:not(:disabled) {
    background: color-mix(in srgb, var(--text-primary) 10%, transparent);
    color: var(--text-primary);
  }

  .corner-button.danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
    color: var(--danger);
  }

  .corner-button:focus-visible {
    opacity: 1;
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .corner-button:disabled {
    cursor: not-allowed;
  }

  .card-corner :global(.spin),
  .row-corner :global(.spin) {
    color: var(--identity);
    animation: landing-spin 0.8s linear infinite;
  }

  @keyframes landing-spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* --- Tarjetas ---------------------------------------------------------- */

  .card-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
    gap: var(--space-3);
  }

  .card {
    position: relative;
    min-width: 0;
  }

  /* El degradado vive en un pseudo-elemento para poder animar su opacidad:
     los gradientes en si no se interpolan con transition. */
  /* Horizontal y compacta: avatar a la izquierda, los tres datos a la
     derecha, sin espacio muerto. El padding derecho deja lugar al lapiz. */
  .card-main {
    position: relative;
    display: flex;
    width: 100%;
    align-items: center;
    gap: var(--space-3);
    overflow: hidden;
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-elevated);
    color: var(--text-primary);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: border-color 240ms ease;
  }

  .card-main::before {
    content: "";
    position: absolute;
    inset: 0;
    background:
      radial-gradient(90% 160% at 0% 50%, color-mix(in srgb, var(--identity) 26%, transparent), transparent 60%),
      linear-gradient(180deg, color-mix(in srgb, var(--identity) 8%, transparent), transparent 70%);
    opacity: 0;
    pointer-events: none;
    transition: opacity 240ms ease;
  }

  :global(:root[data-scheme="light"]) .card-main::before {
    background:
      radial-gradient(90% 160% at 0% 50%, color-mix(in srgb, var(--identity) 16%, transparent), transparent 60%),
      linear-gradient(180deg, color-mix(in srgb, var(--identity) 5%, transparent), transparent 70%);
  }

  .card-main > :global(*) {
    position: relative;
  }

  /* Dos estados, una sola senal: el color de la conexion. Al pasar el
     mouse aparece su degradado; la elegida (la ultima usada, o la que esta
     conectando) ademas se contornea con su color. Sin saltos ni sombras. */
  .card.recent .card-main,
  .card.connecting .card-main {
    border-color: color-mix(in srgb, var(--identity) 50%, var(--border));
  }

  .card-main:hover:not(:disabled)::before,
  .card.connecting .card-main::before,
  .card.recent .card-main::before {
    opacity: 1;
  }

  .card-main:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .card-main:disabled {
    cursor: default;
  }

  .card-text {
    display: flex;
    min-width: 0;
    flex: 1;
    flex-direction: column;
    gap: 2px;
  }

  .card-name {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: var(--space-2);
  }

  .card-text strong {
    overflow: hidden;
    font-size: 0.875rem;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    overflow: hidden;
    color: var(--text-secondary);
    font-size: 0.8rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* El motor, en la esquina del avatar: no le quita ancho al texto. */
  .portrait {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
  }

  .portrait-driver {
    position: absolute;
    right: -8px;
    bottom: -8px;
    display: grid;
    width: 1.375rem;
    height: 1.375rem;
    place-items: center;
    border-radius: 50%;
    background: var(--surface-elevated);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--text-primary) 14%, transparent);
  }

  /* Las acciones aparecen al pasar el mouse o al llegar a ellas con Tab,
     centradas a la derecha sobre un velo del fondo de la tarjeta que tapa el
     final del texto. El foco en la tarjeta misma (la ultima conexion) no las
     muestra: la tarjeta queda limpia. */
  .card-corner {
    position: absolute;
    top: 1px;
    right: 1px;
    bottom: 1px;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    padding: 0 var(--space-3) 0 var(--space-6);
    border-radius: 0 var(--radius-md) var(--radius-md) 0;
    background: linear-gradient(90deg, transparent, var(--surface-elevated) var(--space-5));
    pointer-events: none;
    opacity: 0;
    transition: opacity var(--duration-fast);
  }

  .card:hover .card-corner,
  .card.connecting .card-corner,
  .card:has(.corner-button:focus-visible) .card-corner {
    opacity: 1;
  }

  .card-corner > :global(*) {
    pointer-events: auto;
  }

  /* --- Lista compacta ---------------------------------------------------- */

  .list {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .row {
    position: relative;
  }

  .row + .row {
    border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }

  .row-main {
    position: relative;
    display: grid;
    width: 100%;
    grid-template-columns: 1.5rem minmax(8rem, 1.4fr) minmax(6rem, 0.8fr) minmax(6rem, 1fr) minmax(8rem, 1.2fr);
    align-items: center;
    gap: var(--space-3);
    padding: 9px 4rem 9px var(--space-3);
    border: 0;
    /* La de la lista menos su borde: el anillo de foco la sigue. */
    border-radius: calc(var(--radius-md) - 1px);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    text-align: left;
    cursor: pointer;
  }

  .row-main::before {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: linear-gradient(90deg, color-mix(in srgb, var(--identity) 18%, transparent), transparent 55%);
    opacity: 0;
    pointer-events: none;
    transition: opacity 200ms ease;
  }

  :global(:root[data-scheme="light"]) .row-main::before {
    background: linear-gradient(90deg, color-mix(in srgb, var(--identity) 11%, transparent), transparent 55%);
  }

  .row-main > :global(*) {
    position: relative;
  }

  .row-main:hover:not(:disabled)::before,
  .row.connecting .row-main::before,
  .row.recent .row-main::before {
    opacity: 1;
  }

  .row-main:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -1px;
  }

  .row-main:disabled {
    cursor: default;
  }

  .row-name,
  .row-database {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row-name {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-weight: 600;
  }

  .row-name strong {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .row-driver {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .row-database {
    color: var(--text-secondary);
  }

  .row-corner {
    position: absolute;
    top: 50%;
    right: var(--space-2);
    display: flex;
    gap: 2px;
    transform: translateY(-50%);
  }

  @media (max-width: 44rem) {
    .home {
      grid-template-columns: minmax(0, 1fr);
    }

    .row-main {
      grid-template-columns: 1.5rem minmax(0, 1fr) auto;
    }

    .row-database,
    .row-main .endpoint {
      display: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .card-main,
    .card-main::before,
    .row-main::before {
      transition: none;
    }

    .card-corner :global(.spin),
    .row-corner :global(.spin) {
      animation: none;
    }
  }
</style>
