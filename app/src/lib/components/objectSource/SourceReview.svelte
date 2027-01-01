<script lang="ts">
  import { tick } from "svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { blocksHeldEnter } from "$lib/dialogKeys";
  import { holdEditorFocus } from "$lib/editor/dialogFocus";
  import { highlightSql } from "$lib/editor/highlight";
  import { t } from "$lib/i18n";
  import type { ObjectSource } from "$lib/objectSource/sourceTabs";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import "$lib/styles/review-dialog.css";

  // El SQL exacto que cambia el objeto, antes de ejecutarlo.
  let { source, statements, profile = null, oncancel, onconfirm }: {
    source: ObjectSource;
    statements: string[];
    profile?: ConnectionProfile | null;
    oncancel: () => void;
    onconfirm: () => void;
  } = $props();

  const production = $derived(profile?.environment === "production");
  const sql = $derived(statements.map((statement) => `${statement.trimEnd()}${statements.length > 1 ? ";" : ""}`).join("\n\n"));

  // Solo lo que el SQL no dice.
  const note = $derived(
    source.recreated && source.grantsUnknown
      ? $t("source.grantsUnknown")
      : source.object.kind === "materializedView"
        ? $t("source.recomputes")
        : source.dependents.length > 0
          ? $t("source.usedBy", { names: source.dependents.slice(0, 3).join(", ") + (source.dependents.length > 3 ? ` +${source.dependents.length - 3}` : "") })
          : "",
  );

  let dialog = $state<HTMLDialogElement>();
  let cancelButton = $state<HTMLButtonElement>();
  let restoreFocus: (() => void) | null = null;

  $effect(() => {
    void tick().then(() => {
      restoreFocus = holdEditorFocus();
      dialog?.showModal();
      cancelButton?.focus();
    });
  });

  // El evento close llega al terminar la animacion de salida (dialogMotion.ts).
  let confirmed = false;
  let answered = false;

  function respond(apply: boolean) {
    if (answered) return;
    answered = true;
    confirmed = apply;
    dialog?.close();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  class="review-dialog source-review"
  tabindex="-1"
  aria-labelledby="source-review-title"
  bind:this={dialog}
  onkeydowncapture={(event) => blocksHeldEnter(event) && event.preventDefault()}
  oncancel={(event) => {
    event.preventDefault();
    respond(false);
  }}
  onclose={() => {
    restoreFocus?.();
    if (confirmed) onconfirm();
    else oncancel();
  }}
>
  <h2 id="source-review-title">{source.object.schema}.{source.object.name}</h2>
  {#if profile}
    <p class="review-place">
      <span>{profile.name}</span>
      {#if profile.environment}<EnvironmentBadge environment={profile.environment} />{/if}
    </p>
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <pre class="review-sql" tabindex="0" aria-label="SQL">{@html highlightSql(sql)}</pre>
  {#if note}<p class="effect">{note}</p>{/if}
  <footer data-dialog-actions>
    <button type="button" class="action-button secondary" bind:this={cancelButton} onclick={() => respond(false)}>{$t("common.cancel")}</button>
    <button type="button" class="action-button {production || source.recreated ? 'danger' : 'primary'}" onclick={() => respond(true)}>
      {$t(production ? "source.applyProduction" : "source.applyShort")}
    </button>
  </footer>
</dialog>

<style>
  .source-review {
    width: min(42rem, calc(100vw - 2rem));
  }

  .effect {
    margin: 0;
    color: var(--text-secondary);
    font-size: 0.8125rem;
    line-height: 1.5;
  }
</style>
