<script lang="ts">
  import { scrollFade } from "$lib/scrollFade";
  import { tooltip } from "$lib/tooltip";
  import { onMount } from "svelte";
  import { openUrl } from "@tauri-apps/plugin-opener";
  import { ArrowDownToLine, CircleCheck, ExternalLink, LoaderCircle, RefreshCw, RotateCcw, Undo2, CircleX } from "@lucide/svelte";
  import Loader from "$lib/components/Loader.svelte";
  import HighlightPoints from "$lib/components/HighlightPoints.svelte";
  import ReleaseArt from "$lib/components/ReleaseArt.svelte";
  import RowlyMark from "$lib/components/RowlyMark.svelte";
  import Segmented from "$lib/components/Segmented.svelte";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import { locale, t, type MessageKey } from "$lib/i18n";
  import {
    checkForUpdates,
    checking,
    installRelease,
    installState,
    loadReleaseHighlight,
    localizedText,
    newerRelease,
    releaseHighlights,
    releases,
    releasesError,
    retryAt,
    restartApp,
    updateContext,
    updatePrefs,
    visibleReleases,
    type ReleaseInfo,
  } from "$lib/stores/updates";

  let pendingRollback = $state<ReleaseInfo | null>(null);
  let openNotes = $state<string | null>(null);
  // Lo nuevo de la ultima version; la lista completa, solo si se pide.
  let view = $state<"news" | "versions">("news");

  onMount(() => {
    void checkForUpdates({ automatic: true });
  });

  const busy = $derived($installState.phase === "downloading" || $installState.phase === "installing");
  const canInstall = $derived($updateContext?.canInstall ?? false);
  // Una version ya instalada que espera el reinicio: la app en marcha sigue
  // siendo la vieja, asi que la lista todavia la muestra como "nueva".
  // Mientras tanto no se ofrece instalar nada: primero reiniciar.
  const pendingRestart = $derived($installState.phase === "done" ? $installState : null);
  // La que se cuenta: la nueva o, al dia, la instalada.
  const featured = $derived($newerRelease ?? $visibleReleases.find((release) => release.relation === "current") ?? null);
  const highlight = $derived(featured ? $releaseHighlights[featured.tag] : null);

  $effect(() => {
    if (featured) void loadReleaseHighlight(featured);
  });

  const checkErrorText = $derived.by(() => {
    if (!$releasesError) return "";
    const message = $t(`updates.error.${$releasesError}` as MessageKey);
    if ($releasesError !== "rateLimited" || $retryAt === null) return message;
    const time = new Intl.DateTimeFormat($locale, { hour: "numeric", minute: "2-digit" }).format(new Date($retryAt));
    return `${message} ${$t("updates.error.retryAt", { time })}`;
  });

  function formatDate(iso: string | null): string {
    if (!iso) return "—";
    return new Intl.DateTimeFormat($locale, { year: "numeric", month: "short", day: "numeric" }).format(new Date(iso));
  }


  function progressPercent(downloaded: number, total: number | null): string {
    if (!total) return "";
    return new Intl.NumberFormat($locale, { style: "percent" }).format(Math.min(1, downloaded / total));
  }

  function choose(release: ReleaseInfo) {
    if (release.relation === "older") pendingRollback = release;
    else void installRelease(release);
  }

  function open(url: string) {
    void openUrl(url);
  }

  function rowState(release: ReleaseInfo) {
    return $installState.phase !== "idle" && $installState.tag === release.tag ? $installState : null;
  }
</script>

{#snippet releaseRow(release: ReleaseInfo)}
  {@const state = rowState(release)}
  <div class="set-row release" class:current={release.relation === "current"}>
    <div class="release-main">
      <button
        class="version-toggle"
        type="button"
        aria-expanded={openNotes === release.tag}
        use:tooltip={$t("updates.action.notes")}
        onclick={() => (openNotes = openNotes === release.tag ? null : release.tag)}
      >
        v{release.version}
      </button>
      {#if state?.phase === "done"}
        <span class="badge ready">{$t("updates.badge.ready")}</span>
      {:else if release.relation === "current"}
        <span class="badge installed">{$t("updates.badge.installed")}</span>
      {:else if release.relation === "newer"}
        <span class="badge newer">{$t("updates.badge.newer")}</span>
      {/if}
      {#if release.prerelease}
        <span class="badge">{$t("updates.badge.prerelease")}</span>
      {/if}
      <span class="date">{formatDate(release.publishedAt)}</span>
    </div>
    <div class="release-action">
      {#if state?.phase === "downloading"}
        <span class="progress-text">
          <LoaderCircle size={14} class="spin" aria-hidden="true" />
          {$t("updates.progress.downloading", {
            version: `v${release.version}`,
            percent: progressPercent(state.downloaded, state.total),
          })}
        </span>
      {:else if state?.phase === "installing"}
        <span class="progress-text">
          <LoaderCircle size={14} class="spin" aria-hidden="true" />
          {$t("updates.progress.installing", { version: `v${release.version}` })}
        </span>
      {:else if state?.phase === "done" || release.relation === "current"}
        <!-- Instalada (o lista para usar tras reiniciar): la etiqueta lo dice. -->
      {:else if canInstall && release.installable}
        {@const latest = release.tag === $newerRelease?.tag && !pendingRestart}
        <!-- Con otra version esperando el reinicio, primero reiniciar. -->
        <span use:tooltip={pendingRestart ? $t("updates.restartFirst", { version: `v${pendingRestart.version}` }) : null}>
          <button
            class="action-button small {latest ? 'primary' : 'secondary'}"
            type="button"
            disabled={busy || !!pendingRestart}
            onclick={() => choose(release)}
          >
            {#if release.relation === "newer"}
              <ArrowDownToLine size={14} aria-hidden="true" />
              {release.tag === $newerRelease?.tag ? $t("updates.action.update") : $t("updates.action.install")}
            {:else}
              <Undo2 size={14} aria-hidden="true" />
              {$t("updates.action.rollback")}
            {/if}
          </button>
        </span>
      {:else}
        <button class="link" type="button" onclick={() => open(release.url)}>
          {$t("updates.action.download")}
          <ExternalLink size={12} aria-hidden="true" />
        </button>
      {/if}
    </div>
    {#if state?.phase === "downloading" && state.total}
      <div class="progress-bar" aria-hidden="true">
        <span style:width={`${Math.min(100, (state.downloaded / state.total) * 100)}%`}></span>
      </div>
    {/if}
    {#if state?.phase === "error"}
      <p class="row-extra row-error" role="alert">{$t(`updates.error.${state.code}` as MessageKey)}</p>
    {/if}
    {#if openNotes === release.tag}
      <div class="row-extra notes">{release.notes.trim() || $t("updates.noNotes")}</div>
    {/if}
  </div>
{/snippet}

<!-- Mismo lenguaje que el resto de Ajustes (styles/controls.css): la version
     instalada arriba, lo que trae y la preferencia al pie. -->
<div class="updates">
  <!-- Arriba, lo justo: la version instalada, si hay otra y la accion que
       toca (reiniciar, actualizar o buscar). -->
  <div class="set-group">
    <div class="set-row summary" aria-live="polite">
      <RowlyMark size="2.25rem" />
      <div class="set-text">
        <span class="summary-version">Rowly DB {$updateContext?.currentVersion ?? "…"}</span>
        {#if pendingRestart}
          <span class="set-desc status ready">
            <CircleCheck size={14} aria-hidden="true" />
            {$t("updates.done", { version: `v${pendingRestart.version}` })}
          </span>
        {:else if $releases && !$releasesError && $newerRelease}
          <span class="available">
            <ArrowDownToLine size={14} aria-hidden="true" />
            {$t("updates.newerAvailable", { version: `v${$newerRelease.version}` })}
          </span>
        {:else if $releases && !$releasesError && $releases.length > 0}
          <span class="set-desc status">
            <CircleCheck size={14} aria-hidden="true" />
            {$t("updates.upToDate")}
          </span>
        {/if}
      </div>
      <div class="summary-actions">
        {#if pendingRestart}
          <button class="action-button primary small" type="button" onclick={restartApp}>
            <RotateCcw size={14} aria-hidden="true" />
            {$t("updates.restart")}
          </button>
        {:else}
          {@const newest = $newerRelease && canInstall && $newerRelease.installable ? $newerRelease : null}
          <button
            class="ui-icon-button"
            type="button"
            aria-label={$t("updates.check")}
            use:tooltip={$t("updates.check")}
            disabled={$checking || busy || $retryAt !== null}
            onclick={() => void checkForUpdates()}
          >
            <RefreshCw size={16} class={$checking ? "spin" : undefined} aria-hidden="true" />
          </button>
          {#if newest}
            <button class="action-button primary small" type="button" disabled={busy} onclick={() => choose(newest)}>
              <ArrowDownToLine size={14} aria-hidden="true" />
              {$t("updates.action.update")}
            </button>
          {/if}
        {/if}
      </div>
    </div>
  </div>

  <!-- Lo que trae la version o, en la otra vista, todas las publicadas. -->
  <div class="ui-panel versions">
    <div class="versions-head">
      <Segmented
        value={view}
        options={[
          { value: "news", label: $t("updates.prompt.whatsNew") },
          { value: "versions", label: $t("updates.versions") },
        ]}
        label={$t("settings.nav.updates")}
        onchange={(next) => (view = next)}
      />
    </div>
    <div class="version-list" class:story={view === "news"} use:scrollFade>
      {#if $releasesError}
        <p class="note failed" role="alert">
          <CircleX size={14} aria-hidden="true" />
          {checkErrorText}
        </p>
      {:else if !$releases}
        <p class="note">{$checking ? $t("updates.checking") : ""}</p>
      {:else if $visibleReleases.length === 0}
        <p class="note">{$t("updates.empty")}</p>
      {/if}
      {#if view === "versions"}
        {#each $visibleReleases as release (release.tag)}
          {@render releaseRow(release)}
        {/each}
      {:else if featured && highlight}
        <article class="news">
          <h2>{localizedText(highlight.title, $locale)}</h2>
          <HighlightPoints items={highlight.items} />
        </article>
      {:else if featured && highlight === undefined}
        <p class="note"><Loader size={16} label={$t("common.loading")} /></p>
      {:else if featured}
        <p class="note plain">{featured.notes.trim() || $t("updates.noNotes")}</p>
      {/if}
      <!-- Siempre: la imagen de la version o el paisaje de Rowly. -->
      {#if view === "news" && featured && highlight !== undefined}
        <div class="art">
          <ReleaseArt
            version={featured.version}
            image={highlight?.image}
            alt={highlight?.imageAlt ? localizedText(highlight.imageAlt, $locale) : ""}
          />
        </div>
      {/if}
    </div>
  </div>

  <div class="set-group">
    <div class="set-row" data-setting="check-updates-on-start">
      <span class="set-label" id="auto-check-label">{$t("updates.autoCheck")}</span>
      <button
        class="ui-switch"
        type="button"
        role="switch"
        aria-checked={$updatePrefs.autoCheck}
        aria-labelledby="auto-check-label"
        onclick={() => updatePrefs.update((prefs) => ({ ...prefs, autoCheck: !prefs.autoCheck }))}
      >
        <span></span>
      </button>
    </div>
  </div>
</div>

{#if pendingRollback}
  {@const target = pendingRollback}
  <ConfirmDialog
    tone="warning"
    icon={RotateCcw}
    title={$t("updates.rollback.title", { version: `v${target.version}` })}
    message={$t("updates.rollback.message")}
    confirmLabel={$t("updates.rollback.confirm", { version: `v${target.version}` })}
    onconfirm={() => {
      pendingRollback = null;
      void installRelease(target);
    }}
    oncancel={() => (pendingRollback = null)}
  />
{/if}

<style>
  .updates {
    display: flex;
    min-height: 0;
    flex: 1 0 0;
    flex-direction: column;
    gap: var(--frame-gap);
  }

  .versions {
    min-height: 9rem;
    flex: 1 0 0;
    display: flex;
    flex-direction: column;
  }

  .versions-head {
    flex-shrink: 0;
    padding: var(--space-2);
  }

  .story {
    display: flex;
    flex-direction: column;
  }

  .news {
    padding: var(--space-3) var(--space-4) 0;
  }

  /* Toma lo que deja el texto y nace del fondo del panel, sin caja. */
  .art {
    min-height: 9rem;
    margin-top: var(--space-4);
    flex: 1 0 0;
    mask-image: linear-gradient(transparent, #000 2rem);
  }

  .news h2 {
    margin: 0 0 var(--space-4);
    font-size: 1.0625rem;
    font-weight: 600;
    line-height: 1.25;
    text-wrap: balance;
  }

  .note.plain {
    display: block;
    white-space: pre-wrap;
  }

  .version-list {
    min-height: 0;
    flex: 1;
    overflow-y: auto;
  }

  .summary {
    gap: var(--space-3);
    padding-block: var(--space-2);
  }

  .summary .set-text {
    flex: 1;
  }

  .summary-version {
    display: inline-flex;
    align-items: baseline;
    gap: var(--space-2);
    font-size: 1.0625rem;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .summary-actions {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-2);
  }

  /* La version nueva se ve de un vistazo: una pastilla del color de acento. */
  .available {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: var(--space-1);
    padding: 2px var(--space-2);
    border-radius: 999px;
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent);
    font-size: 0.75rem;
    font-weight: 500;
  }

  .status {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
  }

  .status.ready {
    color: var(--success);
    font-weight: 500;
  }

  .note {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    padding: var(--space-2) var(--space-4);
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .note.failed {
    color: var(--danger);
  }

  /* Una version por fila; lo que se despliega (notas, progreso, aviso)
     ocupa el ancho completo debajo. */
  .release {
    flex-wrap: wrap;
    row-gap: var(--space-2);
  }

  .release.current {
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }

  .release-main {
    display: flex;
    min-width: 0;
    flex: 1;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .release-action {
    display: flex;
    flex-shrink: 0;
    align-items: center;
  }

  .version-toggle {
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 500;
    cursor: pointer;
  }

  .version-toggle:hover {
    color: var(--accent);
  }

  .version-toggle:focus-visible,
  .link:focus-visible {
    border-radius: 3px;
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .date {
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .badge {
    padding: 0.0625rem 0.4rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
    color: var(--text-secondary);
    font-size: 0.625rem;
    font-weight: 600;
  }

  .badge.installed {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent);
  }

  .badge.ready {
    background: color-mix(in srgb, var(--success) 18%, transparent);
    color: var(--success);
  }

  .badge.newer {
    background: var(--accent-solid);
    color: var(--text-on-accent);
  }

  .link {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: 0.75rem;
    cursor: pointer;
  }

  .link:hover {
    text-decoration: underline;
  }

  .progress-text {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .row-extra,
  .progress-bar {
    flex-basis: 100%;
  }

  .progress-bar {
    height: 3px;
    overflow: hidden;
    border-radius: 999px;
    background: var(--grid-line);
  }

  .progress-bar span {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width var(--duration-fast);
  }

  .row-error {
    margin: 0;
    color: var(--danger);
    font-size: 0.75rem;
  }

  .notes {
    max-height: 12rem;
    overflow: auto;
    color: var(--text-secondary);
    font-size: 0.75rem;
    line-height: 1.5;
    white-space: pre-wrap;
  }
</style>
