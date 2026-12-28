<script lang="ts">
  import { tooltip } from "$lib/tooltip";
  import { tick } from "svelte";
  import { ArrowDown, ArrowUp, ListFilter, Search, X } from "@lucide/svelte";
  import type { FindOptions } from "$lib/results/gridFind";
  import { numberFormat, t } from "$lib/i18n";

  // El campo de buscar del grid (Ctrl+F), en la barra de sus acciones. Solo UI: la busqueda la hace
  // ResultPane con findInPage.
  let {
    query = $bindable(""),
    options = $bindable({ matchCase: false, regex: false, wholeWord: false }),
    filterRows = $bindable(false),
    count,
    current,
    capped,
    partial = null,
    error,
    onnext,
    onprevious,
    onclose,
  }: {
    query?: string;
    options?: FindOptions;
    filterRows?: boolean;
    count: number;
    // Indice (base 0) de la coincidencia actual, -1 si no hay.
    current: number;
    capped: boolean;
    // Filas cargadas, si la tabla tiene mas: solo se busco en ellas.
    partial?: number | null;
    error: string | null;
    onnext: () => void;
    onprevious: () => void;
    onclose: () => void;
  } = $props();

  let input = $state<HTMLInputElement>();

  export async function focus() {
    await tick();
    input?.focus();
    input?.select();
  }

  $effect(() => {
    void focus();
  });

  function onKeydown(event: KeyboardEvent) {
    // Las teclas de la busqueda no llegan al grid (Ctrl+C, Supr...).
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) onprevious();
      else onnext();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onclose();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      // Toggle: Ctrl+F con la barra abierta la cierra.
      event.preventDefault();
      onclose();
    }
  }

  const status = $derived.by(() => {
    if (error) return $t("results.find.invalid");
    if (query === "") return "";
    if (count === 0) return partial ? $t("results.find.noMatchesLoaded", { count: $numberFormat.format(partial) }) : $t("results.find.noMatches");
    const total = `${$numberFormat.format(count)}${capped ? "+" : ""}`;
    return $t("results.find.position", { current: $numberFormat.format(current + 1), total });
  });

  const toggles = [
    { key: "matchCase", sign: "Cc", label: "results.find.matchCase" },
    { key: "regex", sign: ".*", label: "results.find.regex" },
    { key: "wholeWord", sign: "W", label: "results.find.wholeWord" },
  ] as const;

  function toggle(key: keyof FindOptions) {
    options = { ...options, [key]: !options[key] };
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="find" class:invalid={error !== null} role="search" onkeydown={onKeydown}>
  <Search size={14} class="find-icon" aria-hidden="true" />
  <input
    bind:this={input}
    bind:value={query}
    placeholder={$t("results.find.label")}
    aria-label={$t("results.find.label")}
    spellcheck="false"
    autocomplete="off"
  />
  <span class="status" class:error={error !== null} use:tooltip={error ?? (status || undefined)} aria-live="polite">{status}</span>
  <div class="options" role="group" aria-label={$t("results.find.options")}>
    {#each toggles as { key, sign, label } (key)}
      <button type="button" class="toggle" aria-pressed={options[key]} aria-label={$t(label)} use:tooltip={$t(label)} onclick={() => toggle(key)}>{sign}</button>
    {/each}
    <button
      type="button"
      class="toggle"
      aria-pressed={filterRows}
      aria-label={$t("results.find.filterRows")}
      use:tooltip={$t("results.find.filterRows")}
      onclick={() => (filterRows = !filterRows)}
    >
      <ListFilter size={13} aria-hidden="true" />
    </button>
  </div>
  <div class="nav">
    <button type="button" aria-label={$t("results.find.previousLabel")} use:tooltip={$t("results.find.previousTitle")} disabled={count === 0} onclick={onprevious}>
      <ArrowUp size={14} aria-hidden="true" />
    </button>
    <button type="button" aria-label={$t("results.find.nextLabel")} use:tooltip={$t("results.find.nextTitle")} disabled={count === 0} onclick={onnext}>
      <ArrowDown size={14} aria-hidden="true" />
    </button>
  </div>
  <button type="button" aria-label={$t("results.find.closeLabel")} use:tooltip={$t("results.find.closeTitle")} onclick={onclose}>
    <X size={14} aria-hidden="true" />
  </button>
</div>

<style>
  /* Ocupa el lugar de su boton en la barra. */
  .find {
    display: flex;
    width: 25rem;
    height: 1.75rem;
    min-width: 0;
    flex: 0 1 auto;
    align-items: center;
    gap: 1px;
    padding: 0 2px 0 var(--space-2);
    box-sizing: border-box;
    border: 1px solid var(--control-border);
    border-radius: var(--radius-sm);
    background: var(--surface-content);
    color: var(--text-secondary);
    font-size: 0.8125rem;
    animation: find-in var(--duration-fast) ease-out;
  }

  @keyframes find-in {
    from {
      width: 10rem;
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .find {
      animation: none;
    }
  }

  .find:focus-within {
    border-color: var(--focus-ring);
  }

  .find.invalid {
    border-color: var(--danger);
  }

  .find :global(.find-icon) {
    flex-shrink: 0;
    margin-right: var(--space-1);
  }

  input {
    min-width: 4rem;
    flex: 1;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    outline: none;
    -webkit-user-select: text;
    user-select: text;
  }

  .status {
    max-width: 9rem;
    overflow: hidden;
    padding: 0 var(--space-2);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .status:empty {
    display: none;
  }

  .status.error {
    color: var(--danger);
  }

  .options,
  .nav {
    display: flex;
    flex-shrink: 0;
    gap: 1px;
  }

  button {
    display: inline-flex;
    width: 1.375rem;
    height: 1.375rem;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.6875rem;
    cursor: pointer;
  }

  button:hover:not(:disabled) {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  button:disabled {
    cursor: default;
    opacity: 0.35;
  }

  button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .toggle[aria-pressed="true"] {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    color: var(--accent);
  }

  /* En un panel angosto queda lo esencial. */
  @container (max-width: 44rem) {
    .find {
      width: 15rem;
    }

    .options {
      display: none;
    }
  }
</style>
