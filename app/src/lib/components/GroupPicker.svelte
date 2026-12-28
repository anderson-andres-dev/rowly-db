<script lang="ts">
  import { scrollFade } from "$lib/scrollFade";
  import { tick } from "svelte";
  import { Check, ChevronDown, FolderMinus, Plus, Search } from "@lucide/svelte";
  import { t } from "$lib/i18n";

  // Pastilla para elegir el grupo de una conexion: sin grupo muestra
  // "+ Añadir grupo"; con grupo, su nombre. La pastilla no cambia de forma al
  // abrirse: debajo aparece un menu con un filtro arriba y los grupos
  // existentes, con "Crear «x»" cuando lo escrito no existe todavia.
  let {
    value = $bindable<string | undefined>(undefined),
    groups,
    disabled = false,
  }: {
    value?: string;
    // Grupos ya usados por otras conexiones.
    groups: string[];
    disabled?: boolean;
  } = $props();

  let open = $state(false);
  let query = $state("");
  let active = $state(0);
  let input = $state<HTMLInputElement>();
  let trigger = $state<HTMLButtonElement>();
  let root = $state<HTMLElement>();

  const trimmed = $derived(query.trim());
  const matches = $derived(
    groups.filter((group) => group.toLowerCase().includes(trimmed.toLowerCase())),
  );
  const canCreate = $derived(
    trimmed !== "" && !groups.some((group) => group.toLowerCase() === trimmed.toLowerCase()),
  );
  // Una lista plana de acciones para la navegacion con flechas.
  const options = $derived([
    ...matches.map((group) => ({ kind: "select" as const, group })),
    ...(canCreate ? [{ kind: "create" as const, group: trimmed }] : []),
    ...(value && trimmed === "" ? [{ kind: "remove" as const, group: value }] : []),
  ]);

  async function openPicker() {
    if (disabled) return;
    open = true;
    query = "";
    active = 0;
    await tick();
    input?.focus();
  }

  function close() {
    open = false;
    query = "";
  }

  function choose(option: (typeof options)[number]) {
    value = option.kind === "remove" ? undefined : option.group;
    close();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      active = Math.min(options.length - 1, active + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      active = Math.max(0, active - 1);
    } else if (event.key === "Enter") {
      // Enter nunca envia el formulario desde aca.
      event.preventDefault();
      const option = options[active];
      if (option) choose(option);
    } else if (event.key === "Escape") {
      // Cierra solo el selector, no el modal que lo contiene.
      event.preventDefault();
      event.stopPropagation();
      close();
      trigger?.focus();
    }
  }

  function handleFocusOut(event: FocusEvent) {
    if (!root?.contains(event.relatedTarget as Node | null)) close();
  }

  $effect(() => {
    // La seleccion vuelve al primer resultado cada vez que cambia el filtro.
    void trimmed;
    active = 0;
  });
</script>

<div class="group-picker" bind:this={root} onfocusout={handleFocusOut}>
  <button
    bind:this={trigger}
    type="button"
    class="pill"
    class:empty={!value}
    class:open
    {disabled}
    aria-label={`${$t("connections.group.label")}: ${value || $t("connections.group.none")}`}
    aria-haspopup="listbox"
    aria-expanded={open}
    onclick={() => (open ? close() : openPicker())}
  >
    <span class="pill-label">{value || $t("connections.group.none")}</span>
    <ChevronDown size={14} class="pill-chevron" aria-hidden="true" />
  </button>

  {#if open}
    <div class="ui-menu menu">
      <div class="ui-menu-head">
      <Search size={14} aria-hidden="true" />
      <input
        bind:this={input}
        bind:value={query}
        placeholder={$t("connections.group.search")}
        aria-label={$t("connections.group.search")}
        aria-autocomplete="list"
        aria-controls="group-picker-list"
        aria-activedescendant={options[active] ? `group-option-${active}` : undefined}
        role="combobox"
        aria-expanded="true"
        onkeydown={handleKeydown}
      />
      </div>

      {#if options.length > 0}
        <div id="group-picker-list" class="options" use:scrollFade role="listbox" aria-label={$t("connections.group.list")}>
          {#each options as option, index (option.kind + option.group)}
            <button
              id={`group-option-${index}`}
              type="button"
              role="option"
              class="ui-menu-item"
              aria-selected={index === active}
              class:active={index === active}
              tabindex="-1"
              onmousedown={(event) => event.preventDefault()}
              onmouseenter={() => (active = index)}
              onclick={() => choose(option)}
            >
              {#if option.kind === "create"}
                <Plus size={14} aria-hidden="true" />
                <span class="ui-menu-label">{$t("connections.group.create", { name: option.group })}</span>
              {:else if option.kind === "remove"}
                <FolderMinus size={14} aria-hidden="true" />
                <span class="ui-menu-label">{$t("connections.group.remove")}</span>
              {:else}
                <span class="ui-menu-label">{option.group}</span>
                <span class="ui-menu-check">
                  {#if option.group === value}<Check size={14} aria-hidden="true" />{/if}
                </span>
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .group-picker {
    position: relative;
    display: flex;
    justify-content: flex-end;
    min-width: 0;
  }

  .pill {
    display: flex;
    width: 100%;
    align-items: center;
    gap: var(--space-2);
    height: 2rem;
    box-sizing: border-box;
    padding: 0 var(--space-2) 0 var(--space-3);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: var(--control-track);
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color var(--duration-fast),
      border-color var(--duration-fast),
      color var(--duration-fast);
  }

  .pill.empty {
    color: var(--text-secondary);
  }

  .pill:hover:not(:disabled),
  .pill.open {
    border-color: var(--control-hover-border);
  }

  .pill:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .pill:disabled {
    color: var(--control-disabled);
    cursor: not-allowed;
  }

  .pill-label {
    overflow: hidden;
    flex: 1;
    text-align: left;
    text-overflow: ellipsis;
  }

  :global(:root[data-scheme="light"]) .pill.open {
    background: var(--surface-hover);
  }

  .pill :global(.pill-chevron) {
    flex-shrink: 0;
    color: var(--text-secondary);
    transition: transform var(--duration-move) var(--ease-out);
  }

  .pill.open :global(.pill-chevron) {
    transform: rotate(180deg);
  }

  /* fixed sin coordenadas: queda bajo su boton, pero el panel que se desplaza
     no lo recorta. */
  .menu {
    position: fixed;
    z-index: 30;
    margin-top: calc(2rem + 4px);
    width: 15rem;
  }

  .options {
    display: flex;
    flex-direction: column;
    max-height: 12rem;
    overflow-y: auto;
  }
</style>
