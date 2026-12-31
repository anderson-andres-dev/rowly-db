<script lang="ts">
  import { ICON_STROKE_STRONG } from "$lib/iconStroke";
  import { tick } from "svelte";
  import { holdEditorFocus } from "$lib/editor/dialogFocus";
  import { TriangleAlert } from "@lucide/svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { highlightSql } from "$lib/editor/highlight";
  import { t, type MessageKey } from "$lib/i18n";
  import type { DestructiveStatement } from "$lib/types";
  import { blocksHeldEnter } from "$lib/dialogKeys";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";

  // Una confirmacion por ejecucion. El resumen cuenta todas las instrucciones
  // del script, incluso las que no necesitan confirmacion por si solas.
  let { count, statement, sql, profile = null, server = null, oncancel, onconfirm }: {
    count: number;
    // Lo que hizo falta confirmar: se dice con sus palabras.
    statement: DestructiveStatement;
    sql: string;
    // La conexion en la que va a correr y la version de su servidor.
    profile?: ConnectionProfile | null;
    server?: string | null;
    oncancel: () => void;
    onconfirm: () => void;
  } = $props();

  const production = $derived(profile?.environment === "production");

  let dialog = $state<HTMLDialogElement>();
  let cancelButton = $state<HTMLButtonElement>();

  let restoreFocus: (() => void) | null = null;

  $effect(() => {
    void tick().then(() => {
      restoreFocus = holdEditorFocus();
      dialog?.showModal();
      // Solo pregunta por lo que barre una tabla o toca produccion: nunca a un
      // Enter de costumbre.
      cancelButton?.focus();
    });
  });

  // El evento close llega al terminar la animacion de salida (dialogMotion.ts).
  let answer: "confirm" | "cancel" = "cancel";
  let answered = false;

  function respond(next: typeof answer) {
    if (answered) return;
    answered = true;
    answer = next;
    dialog?.close();
  }

  function onKeydownCapture(event: KeyboardEvent) {
    if (blocksHeldEnter(event)) event.preventDefault();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  class="review-dialog execution-guard"
  tabindex="-1"
  aria-labelledby="execution-guard-title"
  aria-describedby="execution-guard-summary"
  bind:this={dialog}
  onkeydowncapture={onKeydownCapture}
  oncancel={(event) => {
    event.preventDefault();
    respond("cancel");
  }}
  onclose={() => {
    restoreFocus?.();
    if (answer === "confirm") onconfirm();
    else oncancel();
  }}
>
  <header class="review-heading">
    <span class="review-heading-icon" aria-hidden="true"><TriangleAlert size={16} strokeWidth={ICON_STROKE_STRONG} /></span>
    <div class="review-heading-content">
      <h2 id="execution-guard-title">{$t("workspace.guard.title")}</h2>
      <p class="review-heading-summary" id="execution-guard-summary">
        {#if count !== 1}{$t("workspace.guard.countOther", { count })}{/if}
        {$t(`workspace.guard.${statement}` as MessageKey)}.
      </p>
    </div>
  </header>
  {#if profile}
    <dl class="guard-target" class:production>
      <dt>{$t("connections.target.connection")}</dt>
      <dd>{profile.name}</dd>
      {#if profile.environment}
        <dt>{$t("connections.target.environment")}</dt>
        <dd class="environment"><EnvironmentBadge environment={profile.environment} />{$t(`connections.environment.${profile.environment}`)}</dd>
      {/if}
      <dt>{$t("connections.target.server")}</dt>
      <dd>{profile.host}:{profile.port}{profile.database ? ` / ${profile.database}` : ""}{server ? `, ${server}` : ""}</dd>
    </dl>
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <pre class="review-sql" tabindex="0" aria-label="SQL">{@html highlightSql(sql)}</pre>
  <footer data-dialog-actions>
    <button type="button" class="action-button secondary" bind:this={cancelButton} onclick={() => respond("cancel")}>{$t("common.cancel")}</button>
    <button type="button" class="action-button danger" onclick={() => respond("confirm")}>
      {production ? $t("workspace.guard.runInProduction") : $t("workspace.guard.run")}
    </button>
  </footer>
</dialog>

<style>
  .execution-guard {
    --review-tone: var(--danger);
    width: min(26rem, calc(100vw - 2rem));
  }

  .guard-target {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: var(--space-1) var(--space-3);
    margin: 0;
    padding: 0 var(--space-4);
    font-size: 0.8125rem;
  }

  .guard-target dt {
    color: var(--text-secondary);
  }

  .guard-target dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .guard-target .environment {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .guard-target.production .environment {
    color: var(--danger);
    font-weight: 600;
  }
</style>
