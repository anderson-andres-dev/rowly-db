<script lang="ts">
  import { Code, ListTree, LoaderCircle, Search, TriangleAlert } from "@lucide/svelte";
  import { onMount, tick, untrack } from "svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import ObjectIcon from "$lib/components/icons/ObjectIcon.svelte";
  import { closeWithoutDrag } from "$lib/closeWithoutDrag";
  import { t } from "$lib/i18n";
  import { knownNames, readNames } from "$lib/objectFinder/names";
  import { findObjects, hiddenObjects, objectKey, pieceText, shownObjects, type FoundObject, type Match } from "$lib/objectFinder/search";
  import { scrollFade } from "$lib/scrollFade";
  import { connectionProfiles } from "$lib/stores/connectionProfiles";
  import { spaceConnections } from "$lib/stores/connection";
  import { recentObjects } from "$lib/stores/recentObjects";
  import { formatShortcutEvent, shortcuts, shortcutUses } from "$lib/stores/shortcuts";
  import { tooltip } from "$lib/tooltip";

  // Buscar un objeto por su nombre en todo lo conectado, tambien en los schemas
  // que el explorador no muestra. El foco se queda en el campo; las flechas
  // mueven la marca.
  let { query: initialQuery = "", onopen, oncode, onreveal, onclose }: {
    query?: string;
    onopen: (object: FoundObject) => void;
    oncode: (object: FoundObject) => void;
    onreveal: (object: FoundObject) => void;
    onclose: () => void;
  } = $props();

  let popover = $state<HTMLElement>();
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();
  let query = $state(untrack(() => initialQuery));
  let marked = $state(0);

  const open = $derived($spaceConnections.flatMap(({ profileId, explorer }) => (explorer ? [{ profileId, explorer, known: $knownNames[explorer.context.connection] }] : [])));
  const objects = $derived(open.flatMap(({ profileId, explorer, known }) => [...shownObjects(profileId, explorer), ...hiddenObjects(profileId, explorer, known?.names ?? [])]));
  const recent = $derived.by((): Match[] => {
    const keys = new Map(open.flatMap(({ profileId }) => ($recentObjects[profileId] ?? []).map((key, order) => [profileId + key, order] as const)));
    if (keys.size === 0) return [];
    return objects
      .flatMap((object) => {
        const order = object.owner ? undefined : keys.get(object.profileId + objectKey(object));
        return order === undefined ? [] : [{ object, hits: [], order }];
      })
      .sort((a, b) => a.order - b.order);
  });
  const searching = $derived(query.trim() !== "");
  const rows = $derived(searching ? findObjects(objects, query) : recent);
  const at = $derived(Math.min(marked, rows.length - 1));
  const reading = $derived(open.some(({ known }) => known?.state === "reading"));
  const failed = $derived(open.filter(({ known }) => known?.state === "failed"));

  const keysOf = (id: string) => $shortcuts.find((shortcut) => shortcut.id === id);
  const codeKeys = $derived(keysOf("open-table-definition"));
  const profileOf = (id: string) => $connectionProfiles.find((profile) => profile.id === id);

  const opener = document.activeElement;
  function dismiss() {
    if (popover?.contains(document.activeElement) && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    onclose();
  }

  function finish(action: (object: FoundObject) => void, object: FoundObject) {
    dismiss();
    action(object);
  }

  onMount(() => {
    for (const { profileId } of open) void readNames(profileId);
    input?.focus();
    input?.select();
    const outside = (event: PointerEvent) => {
      if (popover?.contains(event.target as Node)) return;
      closeWithoutDrag(event);
      onclose();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("khipu:context-menu", onclose);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("khipu:context-menu", onclose);
    };
  });

  async function onKeydown(event: KeyboardEvent) {
    // Con un IME a medias, las teclas son suyas.
    if (event.isComposing) return;
    const keys = formatShortcutEvent(event) ?? "";
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[event.key];
    const object = rows[at]?.object;
    const finder = keysOf("find-object");
    if (event.key === "Escape" || (finder && shortcutUses(finder, keys))) {
      dismiss();
    } else if (step) {
      marked = Math.min(rows.length - 1, Math.max(0, at + step));
      await tick();
      list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      if (object) finish(event.ctrlKey || event.metaKey ? onreveal : onopen, object);
    } else if (codeKeys && shortcutUses(codeKeys, keys)) {
      if (object && !object.owner) finish(oncode, object);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<div class="ui-menu finder" role="dialog" aria-label={$t("explorer.find.label")} bind:this={popover}>
  <div class="ui-menu-head">
    <Search size={14} aria-hidden="true" />
    <input
      bind:this={input}
      bind:value={query}
      type="text"
      role="combobox"
      aria-expanded={rows.length > 0}
      aria-controls="object-finder-list"
      aria-activedescendant={at >= 0 ? `found-${at}` : undefined}
      aria-label={$t("explorer.find.label")}
      placeholder={$t("explorer.find.placeholder")}
      autocomplete="off"
      spellcheck="false"
      oninput={() => {
        marked = 0;
        list?.scrollTo({ top: 0 });
      }}
      onkeydown={onKeydown}
    />
    {#if reading}<LoaderCircle size={14} class="spin" aria-label={$t("explorer.schemas.loading")} />{/if}
  </div>
  {#if !searching && rows.length > 0}<div class="ui-menu-caption">{$t("explorer.find.recent")}</div>{/if}
  <div class="list" hidden={rows.length === 0} id="object-finder-list" role="listbox" aria-label={$t("explorer.find.label")} bind:this={list} use:scrollFade>
    {#each rows as { object, hits }, index (object)}
      {@const profile = open.length > 1 ? profileOf(object.profileId) : undefined}
      <div class="row" class:active={index === at} id={`found-${index}`} role="option" aria-selected={index === at}>
        <button type="button" class="ui-menu-item" tabindex="-1" onclick={() => finish(onopen, object)}>
          <ObjectIcon kind={object.kind} />
          <span class="name">{#each pieceText(object.name, hits) as piece, n (n)}{#if piece.hit}<mark>{piece.text}</mark>{:else}{piece.text}{/if}{/each}</span>
          <span class="detail">{object.owner ? `${object.schema}.${object.owner.name}` : object.schema}</span>
          {#if profile}<span class="engine" use:tooltip={profile.name}><DriverLogo driver={profile.driver} color={profile.color} size={15} tile /></span>{/if}
        </button>
        <span class="actions">
          {#if !object.owner}
            <button type="button" class="ui-icon-button" tabindex="-1" aria-label={$t("source.view")} use:tooltip={{ label: $t("source.view"), shortcut: codeKeys?.keys }} onclick={() => finish(oncode, object)}>
              <Code size={14} aria-hidden="true" />
            </button>
          {/if}
          <button type="button" class="ui-icon-button" tabindex="-1" aria-label={$t("explorer.find.reveal")} use:tooltip={{ label: $t("explorer.find.reveal"), shortcut: "Ctrl+Enter" }} onclick={() => finish(onreveal, object)}>
            <ListTree size={14} aria-hidden="true" />
          </button>
        </span>
      </div>
    {/each}
  </div>
  {#if searching && rows.length === 0 && !reading}<p role="status">{$t("explorer.tree.noMatches")}</p>{/if}
  {#if failed.length > 0}
    <div class="failed" role="status">
      <TriangleAlert size={14} aria-hidden="true" />
      <span>{$t("explorer.find.failed")}</span>
      <button
        type="button"
        class="retry"
        onclick={() => {
          for (const { profileId } of failed) void readNames(profileId, true);
          input?.focus();
        }}>{$t("explorer.connection.retry")}</button
      >
    </div>
  {/if}
</div>

<style>
  /* Sin nada que ofrecer, es solo el campo. */
  .finder:has(> .list[hidden]:last-child) > .ui-menu-head {
    margin-bottom: 0;
    padding-bottom: 0;
    border-bottom: 0;
  }

  .list[hidden] {
    display: none;
  }

  .finder {
    --width: min(34rem, calc(100vw - 2 * var(--space-4)));
    position: fixed;
    z-index: 1000;
    top: calc(var(--page-top) + var(--space-3));
    left: calc(50vw - var(--width) / 2);
    width: var(--width);
    max-height: min(28rem, calc(100vh - var(--page-top) - 2 * var(--space-3)));
  }

  .list {
    min-height: 0;
    overflow: auto;
  }

  .row {
    display: flex;
    align-items: center;
    border-radius: 4px;
  }

  .row:hover {
    background: var(--surface-hover);
  }

  .row.active {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }

  .row .ui-menu-item {
    min-width: 0;
    flex: 1;
    background: transparent;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  mark {
    background: transparent;
    color: var(--accent);
    font-weight: 600;
  }

  .detail {
    min-width: 0;
    max-width: 50%;
    flex-shrink: 0;
    overflow: hidden;
    margin-left: auto;
    color: var(--text-secondary);
    font-size: 0.75rem;
    text-overflow: ellipsis;
  }

  .engine {
    display: inline-flex;
    flex-shrink: 0;
  }

  .actions {
    display: none;
    flex-shrink: 0;
  }

  .row:is(:hover, .active) .actions {
    display: flex;
  }

  .actions .ui-icon-button {
    width: 1.75rem;
  }

  p {
    margin: var(--space-3) var(--space-2);
    color: var(--text-secondary);
  }

  .failed {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2);
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  .failed :global(svg) {
    color: var(--warning);
  }

  .retry {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }

  .retry:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
