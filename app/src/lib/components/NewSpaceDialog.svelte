<script lang="ts">
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import { untrack } from "svelte";
  import { open as pickPath } from "@tauri-apps/plugin-dialog";
  import { FolderOpen, X } from "@lucide/svelte";
  import Button from "$lib/components/Button.svelte";
  import Checkbox from "$lib/components/Checkbox.svelte";
  import { t } from "$lib/i18n";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";

  // Nombre, carpeta opcional y conexiones. La primera marcada es la principal
  // de su ventana.
  let {
    profiles,
    folder: initialFolder = null,
    oncreate,
    oncancel,
  }: {
    profiles: ConnectionProfile[];
    folder?: string | null;
    oncreate: (space: { name: string; folder: string | null; connections: string[] }) => void;
    oncancel: () => void;
  } = $props();

  const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? "";

  let folder = $state(untrack(() => initialFolder));
  let name = $state(untrack(() => (initialFolder ? baseName(initialFolder) : "")));
  let chosen = $state<string[]>([]);
  let dialog = $state<HTMLDialogElement>();
  let done = false;
  const ready = $derived(name.trim() !== "" && chosen.length > 0);

  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal();
  });

  async function pickFolder() {
    const picked = await pickPath({ directory: true, multiple: false });
    if (typeof picked !== "string") return;
    folder = picked;
    if (name.trim() === "") name = baseName(picked);
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!ready) return;
    done = true;
    dialog?.close();
  }

  function handleClose() {
    if (done) oncreate({ name: name.trim(), folder, connections: chosen });
    else oncancel();
  }
</script>

<dialog bind:this={dialog} aria-labelledby="new-space-title" onclose={handleClose}>
  <form onsubmit={submit}>
    <header>
      <h1 id="new-space-title">{$t("connections.spaces.new")}</h1>
      <button class="ghost" type="button" aria-label={$t("common.close")} onclick={() => dialog?.close()}>
        <X size={16} aria-hidden="true" />
      </button>
    </header>

    <label class="field">
      <span>{$t("connections.spaces.name")}</span>
      <!-- svelte-ignore a11y_autofocus -->
      <input bind:value={name} maxlength="80" spellcheck="false" autofocus />
    </label>

    <div class="field">
      <span>{$t("connections.spaces.folder")}</span>
      <button class="folder" type="button" onclick={() => void pickFolder()}>
        <FolderOpen size={14} aria-hidden="true" />
        <span>{folder ?? $t("connections.spaces.choose")}</span>
      </button>
    </div>

    <fieldset class="field">
      <legend>{$t("connections.spaces.pick")}</legend>
      <div class="picks">
        {#each profiles as profile (profile.id)}
          {#snippet mark()}<DriverLogo driver={profile.driver} color={profile.color} size={13} tile />{/snippet}
          {#snippet trail()}{#if profile.environment === "production"}<EnvironmentBadge environment="production" />{/if}{/snippet}
          <Checkbox
            label={profile.name}
            {mark}
            {trail}
            bind:checked={
              () => chosen.includes(profile.id),
              (checked) => (chosen = checked ? [...chosen, profile.id] : chosen.filter((id) => id !== profile.id))
            }
          />
        {/each}
      </div>
      <p class="hint" class:met={chosen.length > 0}>{$t("connections.spaces.needsOne")}</p>
    </fieldset>

    <footer>
      <Button type="button" variant="secondary" onclick={() => dialog?.close()}>{$t("common.cancel")}</Button>
      <Button type="submit" variant="primary" disabled={!ready}>{$t("connections.spaces.create")}</Button>
    </footer>
  </form>
</dialog>

<style>
  /* Ocupa su sitio aunque ya no haga falta: la lista no se mueve al marcar. */
  .hint.met {
    visibility: hidden;
  }

  dialog {
    width: min(28rem, calc(100vw - 2rem));
    padding: var(--space-5);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--text-primary);
    box-shadow: var(--shadow-elevated);
  }

  form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  header,
  footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  footer {
    justify-content: flex-end;
  }

  h1 {
    margin: 0;
    font-size: 0.9375rem;
    font-weight: var(--font-weight-heading);
  }

  .field {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    border: 0;
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  legend {
    margin-bottom: var(--space-2);
    padding: 0;
  }

  input,
  .folder {
    height: 2rem;
    padding: 0 var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-elevated);
    color: var(--text-primary);
    font: inherit;
  }

  .folder {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: var(--space-2);
    text-align: left;
    cursor: pointer;
  }

  .folder span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .picks {
    display: flex;
    max-height: 14rem;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    overflow: auto;
    color: var(--text-primary);
  }

  .ghost {
    display: inline-flex;
    padding: 6px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  /* Como los demas campos de la app (.ui-field). */
  input:focus-visible {
    border-color: var(--focus-ring);
    outline: none;
  }

  .hint {
    margin: 0;
  }

  .folder:focus-visible,
  .ghost:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
