<script lang="ts">
  import { X } from "@lucide/svelte";
  import WorkIcon from "$lib/components/icons/WorkIcon.svelte";
  import { t } from "$lib/i18n";
  import { tooltip, type TooltipParams } from "$lib/tooltip";

  // Una pestaña de lo que no esta a la vista en la fila de abajo: los
  // resultados con una terminal delante, y al reves. Al elegirla, su dueño
  // toma la fila.
  let { kind, label, hint = label, onselect, onclose }: {
    kind: "output" | "result" | "terminal";
    label: string;
    hint?: TooltipParams;
    onselect: () => void;
    onclose?: () => void;
  } = $props();
</script>

<div class="result-tab closable" class:fixed={!onclose}>
  <button type="button" role="tab" class="tab-select" aria-selected="false" use:tooltip={hint} onclick={onselect}>
    <WorkIcon kind={kind === "result" ? "table" : kind} />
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
