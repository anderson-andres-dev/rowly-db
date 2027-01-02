<script lang="ts">
  import { Search } from "@lucide/svelte";
  import { tick } from "svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import { connectionDrivers, type ConnectionDriver } from "$lib/connections";
  import { parseConnectionUrl, type ConnectionUrl } from "$lib/connections/connectionUrl";
  import { t } from "$lib/i18n";
  import { scrollFade } from "$lib/scrollFade";
  import { connectionProfiles } from "$lib/stores/connectionProfiles";

  // El motor de una conexion: buscar en el catalogo o pegar su URL. El foco se
  // queda en el campo; las flechas mueven la marca.
  let { onpick, onurl }: {
    onpick: (driver: ConnectionDriver) => void;
    onurl: (url: ConnectionUrl) => void;
  } = $props();

  const COLUMNS = 3;
  // Con un catalogo que se ve entero, los frecuentes solo se repetirian.
  const LONG_CATALOG = 12;
  const MAX_FREQUENT = 3;

  let query = $state("");
  // -1: nada marcado hasta escribir o usar las flechas.
  let marked = $state(-1);
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();

  const text = $derived(query.trim().toLocaleLowerCase());
  const shown = $derived(
    connectionDrivers
      .filter((driver) => driver.name.toLocaleLowerCase().includes(text))
      .sort((a, b) =>
        text ? Number(b.name.toLocaleLowerCase().startsWith(text)) - Number(a.name.toLocaleLowerCase().startsWith(text)) : 0,
      ),
  );
  const frequent = $derived.by(() => {
    if (text || connectionDrivers.length <= LONG_CATALOG) return [];
    const uses = (id: ConnectionDriver) => $connectionProfiles.filter((profile) => profile.driver === id).length;
    return connectionDrivers
      .filter((driver) => uses(driver.id) > 1)
      .sort((a, b) => uses(b.id) - uses(a.id))
      .slice(0, MAX_FREQUENT);
  });

  // Despues de que el dialogo se abra, que pone el foco en su primer boton.
  $effect(() => void tick().then(() => input?.focus()));

  function onInput() {
    const url = parseConnectionUrl(query);
    if (url) onurl(url);
    else marked = text ? 0 : -1;
  }

  function onKeydown(event: KeyboardEvent) {
    // Con un IME a medias, las teclas son suyas.
    if (event.isComposing) return;
    // Izquierda y derecha son del texto mientras lo haya.
    const step = { ArrowDown: COLUMNS, ArrowUp: -COLUMNS, ArrowRight: query ? 0 : 1, ArrowLeft: query ? 0 : -1 }[event.key];
    if (step && shown.length > 0) {
      event.preventDefault();
      marked = marked < 0
        ? (step < 0 ? shown.length - 1 : 0)
        : Math.max(0, Math.min(marked + step, shown.length - 1));
      list?.querySelectorAll("[data-engine]")[marked]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      const selected = shown[marked] ?? shown[0];
      if (selected) onpick(selected.id);
    }
  }
</script>

{#snippet tile(driver: (typeof connectionDrivers)[number], index: number | null)}
  <button
    type="button"
    class="engine"
    class:marked={index !== null && index === marked}
    id={index === null ? undefined : `engine-${index}`}
    data-engine={index === null ? undefined : driver.id}
    role="option"
    tabindex="-1"
    aria-selected={index !== null && index === marked}
    onclick={() => onpick(driver.id)}
  >
    <DriverLogo driver={driver.id} size={17} tile />
    <span>{driver.name}</span>
  </button>
{/snippet}

<div class="picker">
  <div class="ui-field">
    <Search size={14} aria-hidden="true" />
    <input
      bind:this={input}
      bind:value={query}
      type="text"
      role="combobox"
      aria-expanded="true"
      aria-controls="engine-list"
      aria-activedescendant={marked >= 0 ? `engine-${marked}` : undefined}
      aria-label={$t("connections.engine.search")}
      placeholder={$t("connections.engine.search")}
      autocomplete="off"
      spellcheck="false"
      oninput={onInput}
      onkeydown={onKeydown}
    />
  </div>
  <div class="catalog" id="engine-list" role="listbox" aria-label={$t("connections.engine.all")} bind:this={list} use:scrollFade>
    {#if frequent.length > 0}
      <h2 role="presentation">{$t("connections.engine.frequent")}</h2>
      <div class="grid">{#each frequent as driver (driver.id)}{@render tile(driver, null)}{/each}</div>
      <h2 role="presentation">{$t("connections.engine.all")}</h2>
    {/if}
    <div class="grid">{#each shown as driver, index (driver.id)}{@render tile(driver, index)}{/each}</div>
    {#if shown.length === 0}<p>{$t("connections.search.none")}</p>{/if}
  </div>
</div>

<style>
  .picker {
    display: flex;
    min-height: 0;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0 var(--frame-gap) var(--frame-gap);
    padding: var(--space-5);
    border-radius: var(--card-radius);
    background: var(--surface-content);
  }

  .picker > .ui-field {
    flex-shrink: 0;
  }

  .catalog {
    max-height: 22rem;
    min-height: 0;
    overflow: auto;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-1);
  }

  .grid + h2 {
    margin-top: var(--space-4);
  }

  h2 {
    margin: 0;
    padding: 0 var(--space-3) var(--space-1);
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 500;
  }

  .engine {
    display: flex;
    min-width: 0;
    height: 2.5rem;
    align-items: center;
    gap: var(--space-3);
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    text-align: left;
    cursor: pointer;
  }

  .engine > span:last-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .engine:hover {
    background: var(--surface-hover);
  }

  .engine.marked {
    background: var(--control-selected);
  }

  .engine:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  p {
    margin: var(--space-5) var(--space-3);
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }
</style>
