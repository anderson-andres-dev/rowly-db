<script lang="ts">
  import { Ban, Check, ChevronDown, Pipette } from "@lucide/svelte";
  import { CONNECTION_COLORS, colorLabel, isPaletteColor } from "$lib/connectionColors";
  import { connectionTone } from "$lib/connections/connectionTone";
  import { t } from "$lib/i18n";
  import { typedRow } from "$lib/treeKeys";
  import { menuKeys } from "$lib/menuKeys";
  import { effectiveScheme } from "$lib/theming/theme";

  // El color de la conexion en su formulario, con el aspecto de un campo: sin
  // color, la paleta con nombre y un color
  // personalizado con el selector nativo del sistema.
  let {
    value = $bindable<string | undefined>(undefined),
    disabled = false,
  }: {
    value?: string;
    disabled?: boolean;
  } = $props();

  let open = $state(false);
  let root = $state<HTMLElement>();
  let trigger = $state<HTMLButtonElement>();
  let customInput = $state<HTMLInputElement>();
  const custom = $derived(value !== undefined && !isPaletteColor(value));

  // Como se va a ver en la app, no el color crudo.
  const dot = (color: string) => connectionTone(color, $effectiveScheme).tile;

  function choose(color: string | undefined) {
    value = color;
    trigger?.focus({ preventScroll: true });
    open = false;
  }

  let typed = "";
  let typedAt = -Infinity;

  function typeAhead(event: KeyboardEvent & { currentTarget: HTMLElement }) {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.key.length !== 1 || event.key === " ") return;
    const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    typed = event.timeStamp - typedAt < 700 ? typed + event.key : event.key;
    typedAt = event.timeStamp;
    const at = options.indexOf(event.target as HTMLButtonElement);
    options[typedRow(options.map((option) => option.textContent ?? ""), Math.max(0, at), typed)]?.focus();
    event.preventDefault();
    event.stopPropagation();
  }

  function handleFocusOut(event: FocusEvent) {
    if (!root?.contains(event.relatedTarget as Node | null)) open = false;
  }
</script>

<div class="color-picker" bind:this={root} onfocusout={handleFocusOut} role="presentation">
  <button
    type="button"
    class="trigger"
    bind:this={trigger}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-label={$t("connections.color.buttonLabel", { color: colorLabel(value, $t) })}
    {disabled}
    onclick={() => { typedAt = -Infinity; open = !open; }}
  >
    {#if value}
      <span class="dot" style:--dot={dot(value)}></span>
    {/if}
    <span class="name">{colorLabel(value, $t)}</span>
    <ChevronDown size={14} aria-hidden="true" />
  </button>

  {#if open}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div class="ui-menu menu" onkeydown={typeAhead} tabindex="-1" use:menuKeys={{ opener: trigger, onclose: () => (open = false) }} role="menu" aria-label={$t("connections.color.menu")}>
      <button type="button" class="ui-menu-item" role="menuitemradio" aria-checked={!value} onclick={() => choose(undefined)}>
        <Ban size={14} aria-hidden="true" />
        <span class="ui-menu-label">{$t("connections.color.none")}</span>
        <span class="ui-menu-check">{#if !value}<Check size={14} aria-hidden="true" />{/if}</span>
      </button>
      <div class="ui-menu-separator" role="separator"></div>
      {#each CONNECTION_COLORS as option (option.value)}
        <button
          type="button"
          class="ui-menu-item"
          role="menuitemradio"
          aria-checked={value === option.value}
          onclick={() => choose(option.value)}
        >
          <span class="dot" style:--dot={dot(option.value)}></span>
          <span class="ui-menu-label">{$t(option.labelKey)}</span>
          <span class="ui-menu-check">{#if value === option.value}<Check size={14} aria-hidden="true" />{/if}</span>
        </button>
      {/each}
      <div class="ui-menu-separator" role="separator"></div>
      <button
        type="button"
        class="ui-menu-item"
        role="menuitemradio"
        aria-checked={custom}
        onclick={() => customInput?.click()}
      >
        {#if custom && value}
          <span class="dot" style:--dot={dot(value)}></span>
        {:else}
          <Pipette size={14} aria-hidden="true" />
        {/if}
        <span class="ui-menu-label">{$t("connections.color.customOption")}</span>
        <span class="ui-menu-check">{#if custom}<Check size={14} aria-hidden="true" />{/if}</span>
      </button>
    </div>
  {/if}

  <!-- Fuera del menu a proposito: el dialogo de color del sistema le quita
       el foco al menu y lo cierra, y el input tiene que seguir existiendo
       para recibir el color elegido. -->
  <input
    bind:this={customInput}
    class="native-color"
    type="color"
    tabindex="-1"
    aria-hidden="true"
    value={value ?? "#3b82f6"}
    oninput={(event) => (value = event.currentTarget.value.toLowerCase())}
  />
</div>

<style>
  .color-picker {
    position: relative;
    display: flex;
    justify-content: flex-end;
    min-width: 0;
  }

  .trigger {
    display: flex;
    width: 100%;
    height: 2rem;
    align-items: center;
    gap: var(--space-2);
    padding: 0 var(--space-2) 0 var(--space-3);
    box-sizing: border-box;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: var(--control-track);
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    text-align: left;
    cursor: pointer;
    transition: border-color var(--duration-fast);
  }

  .trigger > :global(svg) {
    flex-shrink: 0;
    color: var(--text-secondary);
    transition: transform var(--duration-move) var(--ease-out);
  }

  .trigger[aria-expanded="true"] > :global(svg) {
    transform: rotate(180deg);
  }

  .name {
    overflow: hidden;
    flex: 1;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .trigger:hover:not(:disabled) {
    border-color: var(--control-hover-border);
  }

  .trigger:focus-visible {
    border-color: var(--focus-ring);
    outline: none;
  }

  .trigger:disabled {
    cursor: not-allowed;
  }

  .dot {
    display: inline-block;
    flex-shrink: 0;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--dot);
  }

  /* fixed sin coordenadas: queda bajo su boton, pero el panel que se desplaza
     no lo recorta. */
  .menu {
    position: fixed;
    z-index: 30;
    margin-top: calc(2rem + 4px);
    min-width: 11rem;
  }

  /* Ocupa lo que un icono: los nombres quedan en la misma columna. */
  .menu .dot {
    margin: 0 1px;
  }

  .native-color {
    position: absolute;
    right: 0;
    bottom: 0;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }
</style>
