<script lang="ts">
  import { FolderOpen, Search, Trash2 } from "@lucide/svelte";
  import Button from "$lib/components/Button.svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { t } from "$lib/i18n";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { spaceName, type Space } from "$lib/stores/spaces";
  import { tooltip } from "$lib/tooltip";

  // Los espacios recientes: a la izquierda solo su nombre y cuantas
  // conexiones tiene; a la derecha, el elegido. Con 1 o con 20 la fila es igual.
  let { spaces, profiles, folders, busy, onopen, onremove }: {
    // Ya en orden de uso.
    spaces: Space[];
    profiles: ConnectionProfile[];
    folders: Record<string, string>;
    busy: boolean;
    onopen: (space: Space) => void;
    onremove: (space: Space) => void;
  } = $props();

  let query = $state("");
  let chosen = $state<string | null>(null);
  let list = $state<HTMLElement>();

  const byId = (id: string) => profiles.find((profile) => profile.id === id);
  const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? "";

  const shown = $derived.by(() => {
    const text = query.trim().toLocaleLowerCase();
    return spaces.filter((space) => !text || spaceName(space, profiles).toLocaleLowerCase().includes(text));
  });
  const current = $derived(shown.find((space) => space.id === chosen) ?? shown[0] ?? null);
  const members = $derived(current ? current.connections.map(byId).filter((profile) => profile !== undefined) : []);
  const count = (space: Space) => space.connections.filter((id) => byId(id)).length;

  // El primero queda con el foco: al abrir la app basta Enter para volver.
  // Solo al entrar: al filtrar, la primera fila no le quita el foco al buscador.
  let entered = false;
  function focusFirst(node: HTMLButtonElement) {
    if (!entered) node.focus();
    entered = true;
  }

  // Al quitar un espacio desaparece el boton que tenia el foco: pasa a la fila
  // que queda elegida.
  let known = 0;
  $effect(() => {
    const removed = spaces.length < known;
    known = spaces.length;
    if (removed) setTimeout(() => {
      if (document.activeElement === document.body) list?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
    }, 400);
  });

  const rows = () => [...(list?.querySelectorAll<HTMLButtonElement>("button") ?? [])];

  function onListKeydown(event: KeyboardEvent) {
    const items = rows();
    const at = items.indexOf(event.target as HTMLButtonElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[next]?.focus();
  }

  function onSearchKeydown(event: KeyboardEvent) {
    // Con un IME a medias, Enter y Esc son suyos.
    if (event.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      rows()[0]?.focus();
    } else if (event.key === "Enter" && current && !busy) {
      event.preventDefault();
      onopen(current);
    } else if (event.key === "Escape") {
      query = "";
    }
  }

  // Con el teclado (detail 0) la fila abre; con el raton elige, y el doble
  // clic abre. WebKit no enfoca un boton al pulsarlo.
  function onRowClick(event: MouseEvent, space: Space) {
    chosen = space.id;
    if (event.detail === 0) onopen(space);
    else (event.currentTarget as HTMLButtonElement).focus();
  }
</script>

<div class="browser">
  <div class="index">
    <div class="ui-field search">
      <Search size={14} aria-hidden="true" />
      <input type="search" bind:value={query} placeholder={$t("connections.spaces.search")} aria-label={$t("connections.spaces.search")} onkeydown={onSearchKeydown} />
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div class="rows" role="list" bind:this={list} onkeydown={onListKeydown}>
      {#each shown as space (space.id)}
        <div role="listitem">
          <button
            type="button"
            class="space"
            aria-current={space === current}
            tabindex={space === current ? 0 : -1}
            disabled={busy}
            use:focusFirst
            onfocus={() => (chosen = space.id)}
            onclick={(event) => onRowClick(event, space)}
            ondblclick={() => onopen(space)}
          >
            <strong>{spaceName(space, profiles)}</strong>
            <span>{count(space) === 1 ? $t("connections.spaces.countOne") : $t("connections.spaces.countOther", { count: count(space) })}</span>
          </button>
        </div>
      {:else}
        <p>{$t("connections.spaces.noMatch")}</p>
      {/each}
    </div>
  </div>

  {#if current}
    {@const title = spaceName(current, profiles)}
    <section class="detail" aria-label={title}>
      <h2>{title}</h2>
      {#if folders[current.id]}
        <p class="folder" use:tooltip={folders[current.id]}><FolderOpen size={14} aria-hidden="true" />{baseName(folders[current.id])}</p>
      {/if}
      {#if members.length > 0}
        <ul>
          {#each members as member (member.id)}
            <li>
              <DriverLogo driver={member.driver} color={member.color} size={15} tile />
              <span>{member.name}</span>
              {#if member.environment === "production"}<EnvironmentBadge environment="production" />{/if}
            </li>
          {/each}
        </ul>
      {/if}
      <div class="actions">
        <Button type="button" variant="primary" disabled={busy} onclick={() => onopen(current)} aria-label={$t("connections.spaces.open", { name: title })}>
          {$t("connections.spaces.openAction")}
        </Button>
        {#if !byId(current.id)}
          <button type="button" class="ui-icon-button" aria-label={$t("connections.spaces.remove", { name: title })} use:tooltip={$t("connections.spaces.removeConfirm")} onclick={() => onremove(current)}>
            <Trash2 size={14} aria-hidden="true" />
          </button>
        {/if}
      </div>
    </section>
  {/if}
</div>

<style>
  .browser {
    display: grid;
    grid-template-columns: minmax(12rem, 1fr) minmax(12rem, 1fr);
    gap: var(--space-6);
    align-items: start;
  }

  .index,
  .detail {
    min-width: 0;
  }

  .search {
    margin-bottom: var(--space-3);
  }

  /* Lo que queda de la ventana: «Abrir» no se va de la vista. */
  .rows,
  ul {
    max-height: clamp(8rem, 100vh - 24rem, 30rem);
    overflow: auto;
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .space {
    display: flex;
    width: 100%;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    text-align: left;
    cursor: pointer;
  }

  .space:hover:not(:disabled) {
    background: var(--surface-hover);
  }

  .space[aria-current="true"] {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }

  .space:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .space strong,
  li span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .space span {
    flex-shrink: 0;
    color: var(--text-secondary);
  }

  h2 {
    margin: 0;
    overflow-wrap: anywhere;
    color: var(--text-primary);
    font-size: var(--font-size-heading);
    font-weight: var(--font-weight-heading);
  }

  p {
    margin: var(--space-2) var(--space-3);
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .folder {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-1) 0 0;
  }

  ul {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: var(--space-4) 0 0;
    padding: 0;
    list-style: none;
    font-size: 0.8125rem;
  }

  li {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-2);
  }

  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin-top: var(--space-5);
  }

  @media (max-width: 44rem) {
    .browser {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
