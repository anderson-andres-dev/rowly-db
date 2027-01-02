<script lang="ts">
  import { Database, Ellipsis, Layers, LoaderCircle, Plus, Search } from "@lucide/svelte";
  import Button from "$lib/components/Button.svelte";
  import Drawing from "$lib/components/Drawing.svelte";
  import ContextMenu from "$lib/components/ContextMenu.svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import SpaceLogos from "$lib/components/SpaceLogos.svelte";
  import { connectionDrivers, type ConnectionDriver } from "$lib/connections";
  import { parseConnectionUrl, type ConnectionUrl } from "$lib/connections/connectionUrl";
  import { engineFor } from "$lib/engines";
  import { t } from "$lib/i18n";
  import { startItemKey, startMenu } from "$lib/connections/startActions";
  import { itemDetail } from "$lib/connections/startText";
  import { matchesItem, type StartItem } from "$lib/stores/spaces";

  // El inicio. Sin nada guardado ofrece la primera conexion; con algo, lo
  // ultimo que se uso, para volver con Enter.
  let { items, connectingId = null, error = null, onopen, onedit, ondelete, onnew, onurl, onall, onnewspace }: {
    // En orden de uso.
    items: StartItem[];
    connectingId?: string | null;
    error?: string | null;
    onopen: (item: StartItem) => void;
    onedit: (item: StartItem) => void;
    ondelete: (item: StartItem) => void;
    // Sin motor, el formulario empieza por elegirlo.
    onnew: (driver?: ConnectionDriver) => void;
    onurl: (url: ConnectionUrl) => void;
    onall: () => void;
    onnewspace: () => void;
  } = $props();

  // Lo que cabe sin convertirse en una lista: el resto, en «Todas».
  const TILES = 6;
  const FIRST_ENGINES = 3;

  let query = $state("");
  let url = $state("");
  let urlRejected = $state(false);
  let urlInput = $state<HTMLInputElement>();
  let searchInput = $state<HTMLInputElement>();
  let tilesBox = $state<HTMLElement>();

  // El mismo menu que en «Todas».
  let menu = $state<{ x: number; y: number; item: StartItem; from: HTMLElement } | null>(null);
  const itemActions = { onopen: (item: StartItem) => onopen(item), onedit: (item: StartItem) => onedit(item), ondelete: (item: StartItem) => ondelete(item) };
  function openMenu(event: MouseEvent, item: StartItem) {
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new Event("khipu:context-menu"));
    menu = { x: event.clientX, y: event.clientY, item, from: event.currentTarget as HTMLElement };
  }
  function closeMenu() {
    menu?.from.focus({ preventScroll: true });
    menu = null;
  }

  const busy = $derived(connectingId !== null);
  const found = $derived(items.filter((item) => matchesItem(item, query)));
  const example = $derived(`${engineFor(connectionDrivers[0].id).connectionUrl.scheme}://`);

  // El primero queda con el foco al llegar; al filtrar no se lo quita al campo.
  let entered = false;
  function focusFirst(node: HTMLButtonElement) {
    if (!entered) node.focus();
    entered = true;
  }

  function submitUrl(event: SubmitEvent) {
    event.preventDefault();
    const parsed = parseConnectionUrl(url);
    urlRejected = !parsed && url.trim() !== "";
    if (parsed) onurl(parsed);
    else urlInput?.focus();
  }

  function onSearchKeydown(event: KeyboardEvent) {
    // Con un IME a medias, Enter y Esc son suyos.
    if (event.isComposing) return;
    if (event.key === "Enter" && found[0] && !busy) onopen(found[0]);
    else if (event.key === "Escape") query = "";
    else if (event.key === "ArrowDown" && tilesBox) {
      event.preventDefault();
      tilesBox.querySelector<HTMLElement>("button")?.focus();
    }
  }

  // Las flechas recorren la cuadricula y salen por arriba al campo de buscar;
  // Tab sigue pasando por cada una. Escribir sobre una tarjeta busca.
  function onTilesKeydown(event: KeyboardEvent, columns: number) {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    const typed = event.key.length === 1 && event.key !== " " && !!searchInput;
    if (typed) searchInput?.focus();
    if (typed || !step) return;
    const tiles = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button")];
    const at = tiles.indexOf(event.target as HTMLElement) + step;
    const next = tiles[at] ?? (event.key === "ArrowUp" ? searchInput : event.key === "ArrowDown" ? tiles.at(-1) : undefined);
    if (!next) return;
    event.preventDefault();
    next.focus();
  }
</script>

<section class="start-page ui-panel" aria-labelledby="start-title">
  <div class="start-column">
    {#if items.length === 0}
      <Drawing name="hatching" />
      <div class="heading">
        <h1 id="start-title">{$t("connections.start.title")}</h1>
        <p>{$t("connections.start.subtitle")}</p>
      </div>
      <div class="setup start-narrow">
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="engines" onkeydown={(event) => onTilesKeydown(event, 4)}>
          {#each connectionDrivers.slice(0, FIRST_ENGINES) as driver (driver.id)}
            <button type="button" class="start-tile engine" use:focusFirst onclick={() => onnew(driver.id)}>
              <DriverLogo driver={driver.id} size={35} tile />
              <strong>{driver.name}</strong>
            </button>
          {/each}
          <button type="button" class="start-tile engine" onclick={() => onnew()}>
            <span class="other"><Ellipsis size={22} aria-hidden="true" /></span>
            <strong>{$t("connections.start.otherEngine")}</strong>
          </button>
        </div>
        <form class="start-search" onsubmit={submitUrl}>
          <div class="ui-field" class:rejected={urlRejected}>
            <input
              bind:this={urlInput}
              bind:value={url}
              type="text"
              placeholder={$t("connections.start.urlExample", { scheme: example })}
              aria-label={$t("connections.start.url")}
              aria-invalid={urlRejected}
              aria-describedby={urlRejected ? "start-url-error" : undefined}
              autocomplete="off"
              spellcheck="false"
              oninput={() => (urlRejected = false)}
            />
          </div>
          <Button type="submit" variant="secondary">{$t("connections.start.connectUrl")}</Button>
        </form>
        {#if urlRejected}<p id="start-url-error" class="error" role="alert">{$t("connections.start.urlInvalid")}</p>{/if}
      </div>
      <button type="button" class="start-quiet" onclick={onnewspace}><Layers size={14} aria-hidden="true" />{$t("connections.start.createSpace")}</button>
    {:else}
      <Drawing name="bird" />
      <h1 id="start-title" class="start-hidden">{$t("connections.start.home")}</h1>
      <div class="start-search start-wide">
        <div class="ui-field">
          <Search size={14} aria-hidden="true" />
          <input
            type="text"
            bind:this={searchInput}
            bind:value={query}
            placeholder={$t("connections.search.label")}
            aria-label={$t("connections.search.label")}
            autocomplete="off"
            spellcheck="false"
            onkeydown={onSearchKeydown}
          />
        </div>
        <Button type="button" variant="primary" disabled={busy} onclick={() => onnew()}>
          <Plus size={14} aria-hidden="true" />{$t("connections.newConnection")}
        </Button>
      </div>
      {#if error}<p class="error start-wide" role="alert">{error}</p>{/if}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="tiles start-wide" bind:this={tilesBox} onkeydown={(event) => onTilesKeydown(event, 3)}>
        {#each found.slice(0, TILES) as item, index (item.id)}
          <button
            type="button"
            class="start-tile"
            class:latest={index === 0}
            aria-busy={connectingId === item.id}
            data-start-item={item.id}
            disabled={busy}
            use:focusFirst
            onclick={() => onopen(item)}
            oncontextmenu={(event) => openMenu(event, item)}
            onkeydown={(event) => startItemKey(event, item, itemActions)}
          >
            {#if connectingId === item.id}
              <span class="other"><LoaderCircle size={22} class="spin" aria-label={$t("connections.connecting")} /></span>
            {:else}
              <SpaceLogos profiles={item.members} size={40} />
            {/if}
            <strong>{item.name}</strong>
            <span class="detail">{itemDetail(item, $t)}</span>
          </button>
        {:else}
          <p class="start-empty">{$t("connections.search.none")}</p>
        {/each}
      </div>
      <div class="more">
        <button type="button" class="start-quiet" onclick={onall}><Database size={14} aria-hidden="true" />{$t("connections.start.all")}</button>
        <button type="button" class="start-quiet" onclick={onnewspace}><Layers size={14} aria-hidden="true" />{$t("connections.start.createSpace")}</button>
      </div>
    {/if}
  </div>
</section>

{#if menu}
  <ContextMenu x={menu.x} y={menu.y} items={startMenu(menu.item, itemActions, $t)} onclose={closeMenu} />
{/if}

<style>
  .heading {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    text-align: center;
  }

  .heading h1 {
    font-size: 1.375rem;
  }

  p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  p.error {
    color: var(--danger);
  }

  .setup {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
  }

  .setup .error {
    margin-top: calc(-1 * var(--space-4));
  }

  .engines {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-3);
  }

  .engine {
    height: 7rem;
    gap: var(--space-3);
  }

  .engine strong {
    font-weight: 500;
  }

  .other {
    display: inline-grid;
    width: 40px;
    height: 40px;
    place-items: center;
    color: var(--text-secondary);
  }

  .rejected {
    border-color: var(--danger);
  }

  /* El alto de dos filas: al buscar, lo de abajo no se mueve. */
  .tiles {
    display: grid;
    min-height: calc(16rem + var(--space-3));
    grid-template-columns: repeat(3, minmax(0, 1fr));
    align-content: start;
    gap: var(--space-3);
  }

  .tiles .latest {
    background: var(--surface-elevated);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent);
  }

  .tiles strong {
    max-width: 100%;
    margin-top: var(--space-3);
    overflow: hidden;
    font-size: 0.875rem;
    font-weight: 600;
    line-height: 1.4;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .detail {
    max-width: 100%;
    overflow: hidden;
    color: var(--text-secondary);
    line-height: 1.5;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tiles .start-empty {
    grid-column: 1 / -1;
  }

  .more {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--space-2);
  }

  .tiles :global(.spin) {
    animation: start-spin 0.8s linear infinite;
  }

  @keyframes start-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .tiles :global(.spin) {
      animation: none;
    }
  }
</style>
