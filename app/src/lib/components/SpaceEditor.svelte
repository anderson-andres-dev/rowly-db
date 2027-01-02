<script lang="ts">
  import { tick, untrack } from "svelte";
  import { open as pickPath } from "@tauri-apps/plugin-dialog";
  import { ArrowLeft, Check, FolderOpen, Plus, Search, X } from "@lucide/svelte";
  import Button from "$lib/components/Button.svelte";
  import Drawing from "$lib/components/Drawing.svelte";
  import SpaceLogos from "$lib/components/SpaceLogos.svelte";
  import { ICON_STROKE_STRONG } from "$lib/iconStroke";
  import { locale, t } from "$lib/i18n";
  import { scrollFade } from "$lib/scrollFade";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { proposedName, type Space } from "$lib/stores/spaces";

  // Crear o editar un espacio: nombre, conexiones y carpeta. La primera marcada
  // es la principal de su ventana.
  let { space = null, folder: initialFolder = null, profiles, onsave, onback, onnewconnection }: {
    // null: uno nuevo.
    space?: Space | null;
    folder?: string | null;
    profiles: ConnectionProfile[];
    onsave: (data: { name: string; folder: string | null; connections: string[] }) => void;
    onback: () => void;
    onnewconnection: () => void;
  } = $props();

  // Desde aqui la lista no se ve entera.
  const SEARCHABLE = 6;

  const known = (id: string) => profiles.some((profile) => profile.id === id);
  let name = $state(untrack(() => space?.name ?? ""));
  let folder = $state(untrack(() => initialFolder));
  let chosen = $state<string[]>(untrack(() => space?.connections.filter(known) ?? []));
  let query = $state("");
  let searchInput = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();
  let nameInput = $state<HTMLInputElement>();
  // Las del espacio van primero; marcar no las cambia de lugar.
  let order = $state(untrack(() => [...chosen, ...profiles.map((profile) => profile.id).filter((id) => !chosen.includes(id))]));

  const listed = $derived(order.flatMap((id) => profiles.find((profile) => profile.id === id) ?? []));
  const text = $derived(query.trim().toLocaleLowerCase());
  const shown = $derived(listed.filter((profile) => `${profile.name} ${profile.host}`.toLocaleLowerCase().includes(text)));
  const proposal = $derived(
    proposedName(chosen.flatMap((id) => profiles.find((profile) => profile.id === id)?.name ?? []), $locale, (count) => $t("connections.spaces.more", { count })),
  );
  const count = $derived(chosen.length === 0 ? "" : chosen.length === 1 ? $t("connections.spaces.chosenOne") : $t("connections.spaces.chosenOther", { count: chosen.length }));

  $effect(() => nameInput?.focus());

  // La que se acaba de crear desde aqui: arriba y marcada.
  export function include(id: string) {
    query = "";
    order = [id, ...order.filter((item) => item !== id)];
    if (!chosen.includes(id)) chosen = [...chosen, id];
  }

  function toggle(id: string) {
    chosen = chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id];
  }

  async function pickFolder() {
    const picked = await pickPath({ directory: true, multiple: false });
    if (typeof picked === "string") folder = picked;
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (chosen.length > 0) onsave({ name: name.trim() || proposal, folder, connections: chosen });
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    if (query) query = "";
    else onback();
  }

  // En el buscador, Enter no envia el formulario.
  function onSearchKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (shown[0]) toggle(shown[0].id);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      list?.querySelector("button")?.focus();
    }
  }

  function onListKeydown(event: KeyboardEvent) {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    const rows = [...(list?.querySelectorAll("button") ?? [])];
    const at = rows.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : at + step!;
      (rows[next] ?? (next < 0 ? searchInput : undefined))?.focus();
    } else if (event.key.length === 1 && event.key !== " ") {
      event.preventDefault();
      if (searchInput) {
        query += event.key;
        searchInput.focus();
        void tick().then(() => searchInput?.setSelectionRange(query.length, query.length));
      } else {
        const letter = event.key.toLocaleLowerCase();
        const next = [...shown.slice(at + 1), ...shown.slice(0, at + 1)].find((profile) => profile.name.toLocaleLowerCase().startsWith(letter));
        if (next) rows[shown.indexOf(next)]?.focus();
      }
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="start-page ui-panel" aria-labelledby="space-title" onkeydown={onKeydown}>
  <div class="start-column">
    <Drawing name="nest" count={chosen.length} />
    <form class="start-narrow" onsubmit={submit}>
      <header>
        <button type="button" class="ui-icon-button start-back" aria-label={$t("connections.start.back")} onclick={onback}>
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <h1 id="space-title">{$t(space ? "connections.spaces.editTitle" : "connections.spaces.newTitle")}</h1>
      </header>

      <div class="fields">
        <label for="space-name">{$t("connections.spaces.name")}</label>
        <div class="ui-field">
          <input bind:this={nameInput} bind:value={name} id="space-name" type="text" maxlength="80" placeholder={proposal} autocomplete="off" spellcheck="false" />
        </div>

        <span id="space-connections">{$t("connections.spaces.connections")}</span>
        <div class="connections">
          {#if listed.length > SEARCHABLE}
            <div class="ui-field search">
              <Search size={14} aria-hidden="true" />
              <input bind:this={searchInput} bind:value={query} type="text" placeholder={$t("connections.search.connection")} aria-label={$t("connections.search.connection")} autocomplete="off" spellcheck="false" onkeydown={onSearchKeydown} />
            </div>
          {/if}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <div class="list" bind:this={list} role="group" aria-labelledby="space-connections" use:scrollFade onkeydown={onListKeydown}>
            {#each shown as profile (profile.id)}
              {@const checked = chosen.includes(profile.id)}
              <button type="button" class="ui-checkbox row" class:checked role="checkbox" aria-checked={checked} onclick={() => toggle(profile.id)}>
                <span class="ui-checkbox-box" aria-hidden="true">{#if checked}<Check size={10} strokeWidth={ICON_STROKE_STRONG} />{/if}</span>
                <SpaceLogos profiles={[profile]} size={22} />
                <span class="name">{profile.name}</span>
                <span class="host">{profile.host}</span>
              </button>
            {:else}
              {#if listed.length > 0}<p>{$t("connections.search.none")}</p>{/if}
            {/each}
          </div>
          <div class="under">
            <button type="button" class="start-quiet" onclick={onnewconnection}><Plus size={14} aria-hidden="true" />{$t("connections.newConnection")}</button>
            <span role="status">{count}</span>
          </div>
        </div>

        <span id="space-folder">{$t("connections.spaces.folder")}</span>
        <div class="folder">
          <button type="button" class="ui-field" aria-describedby="space-folder" onclick={() => void pickFolder()}>
            <FolderOpen size={14} aria-hidden="true" />
            <span>{folder ?? $t("connections.spaces.noFolder")}</span>
          </button>
          {#if folder}
            <button type="button" class="ui-icon-button" aria-label={$t("connections.spaces.clearFolder")} onclick={() => (folder = null)}><X size={14} aria-hidden="true" /></button>
          {/if}
        </div>
      </div>

      <footer>
        <Button type="button" variant="secondary" onclick={onback}>{$t("common.cancel")}</Button>
        <Button type="submit" variant="primary" disabled={chosen.length === 0}>{$t(space ? "connections.form.save" : "connections.spaces.create")}</Button>
      </footer>
    </form>
  </div>
</section>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  header,
  footer,
  .under,
  .folder {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  footer {
    justify-content: flex-end;
  }

  .fields {
    display: grid;
    grid-template-columns: 6.25rem minmax(0, 1fr);
    align-items: start;
    gap: var(--space-4) var(--space-3);
    font-size: 0.8125rem;
  }

  .fields > :is(label, span) {
    line-height: 2rem;
  }

  /* Sin buscador, su altura es la de la primera fila. */
  .fields > span:has(+ .connections > .list:first-child) {
    line-height: 2.375rem;
  }

  .connections {
    display: flex;
    min-width: 0;
    flex-direction: column;
  }

  .search {
    margin-bottom: 6px;
  }

  .list {
    display: flex;
    max-height: 9.75rem;
    flex-direction: column;
    gap: 2px;
    overflow: auto;
  }

  .row {
    display: grid;
    height: 2.375rem;
    flex: none;
    grid-template-columns: 0.875rem 1.375rem minmax(0, 1fr) minmax(0, auto);
    gap: var(--space-3);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    text-align: left;
  }

  .row:hover {
    background: var(--surface-hover);
  }

  .row.checked {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }

  .row:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .name,
  .host,
  .folder .ui-field span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .host,
  .under span,
  .list p {
    color: var(--text-secondary);
  }

  .list p {
    margin: var(--space-3);
  }

  .under {
    justify-content: space-between;
    padding: 6px var(--space-3) 0 0;
  }

  .folder .ui-field {
    min-width: 0;
    flex: 1;
    font: inherit;
    cursor: pointer;
  }

  .folder .ui-field:focus-visible {
    border-color: var(--focus-ring);
    outline: none;
  }
</style>
