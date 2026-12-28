<script lang="ts">
  import { X } from "@lucide/svelte";
  import DriverLogo from "$lib/components/DriverLogo.svelte";
  import WorkIcon from "$lib/components/icons/WorkIcon.svelte";
  import { t } from "$lib/i18n";
  import { tooltip } from "$lib/tooltip";
  import type { ResultTab } from "$lib/workspace/resultTabs";

  // Una pestaña de lo que no esta a la vista en la fila de abajo: los
  // resultados con una terminal delante, y al reves. Al elegirla, su dueño
  // toma la fila.
  let { kind, label, hint = label, engine, onselect, onclose }: {
    kind: "output" | "result" | "terminal";
    label: string;
    hint?: string;
    // Igual que en la fila de resultados.
    engine?: ResultTab["engine"];
    onselect: () => void;
    onclose?: () => void;
  } = $props();
</script>

<div class="result-tab closable" class:fixed={!onclose}>
  <button type="button" role="tab" class="tab-select" aria-selected="false" use:tooltip={hint} onclick={onselect}>
    <WorkIcon kind={kind === "result" ? "table" : kind} />
    {#if engine}
      <span class="tab-engine" style:--identity={engine.color} use:tooltip={engine.name}>
        <DriverLogo driver={engine.driver} size={11} />
      </span>
    {/if}
    <span>{label}</span>
  </button>
  {#if onclose}
    <button type="button" class="tab-close" aria-label={$t("results.tab.close", { name: label })} onclick={onclose}>
      <X size={11} aria-hidden="true" />
    </button>
  {/if}
</div>

<style>
  .fixed {
    padding-right: var(--space-3);
  }

  .result-tab .tab-select {
    cursor: pointer;
  }
</style>
