<script lang="ts">
  import { onMount } from "svelte";
  import { Send } from "@lucide/svelte";
  import Checkbox from "$lib/components/Checkbox.svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { AGENT_COMPANIES, AGENT_NAMES } from "$lib/agent/bridge";
  import type { RowsPrompt } from "$lib/agent/prompts";
  import { closeOnAbort, ignoresTyping } from "$lib/agent/promptDialog";
  import { t } from "$lib/i18n";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";

  // El agente pide leer filas: salen del equipo hacia su proveedor.
  let { prompt, profile }: { prompt: RowsPrompt; profile: ConnectionProfile | null } = $props();

  // La pregunta de este dialogo, fija: puede llegar otra mientras se cierra, y
  // su cierre no debe llevarsela.
  // svelte-ignore state_referenced_locally
  const { agent, request, signal, answer, done } = prompt;

  let dialog: HTMLDialogElement;
  let denyButton: HTMLButtonElement;
  let remember = $state(false);
  let shown = $state(false);
  let answered = false;

  onMount(() => {
    dialog.showModal();
    denyButton.focus();
    return closeOnAbort(dialog, signal);
  });

  function respond(share: boolean) {
    if (answered) return;
    answered = true;
    answer({ share, remember: share && remember });
    dialog.close();
  }
</script>

<dialog
  class="review-dialog agent-rows"
  aria-labelledby="agent-rows-title"
  aria-describedby="agent-rows-summary"
  bind:this={dialog}
  use:ignoresTyping
  oncancel={(event) => {
    event.preventDefault();
    respond(false);
  }}
  onclose={() => {
    respond(false);
    done();
  }}
>
  <header class="review-heading">
    <span class="review-heading-icon" aria-hidden="true"><Send size={16} /></span>
    <div class="review-heading-content">
      <h2 id="agent-rows-title">{$t("agent.rows.title", { agent: AGENT_NAMES[agent] })}</h2>
      <p class="review-heading-summary" id="agent-rows-summary">
        {$t("agent.rows.summary", { company: AGENT_COMPANIES[agent], connection: profile?.name ?? "" })}
      </p>
      <!-- Cuanto sale, sin tener que abrir la muestra. -->
      <p class="volume">
        {$t("agent.rows.volume", { rows: request.rows.length, columns: request.columns.length })}
        {#if profile?.environment === "production"}<EnvironmentBadge environment="production" />{/if}
      </p>
    </div>
  </header>
  <button type="button" class="review-more" aria-expanded={shown} onclick={() => (shown = !shown)}>
    {$t(shown ? "agent.rows.hide" : "agent.rows.show")}
  </button>
  {#if shown}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="sample" tabindex="0" role="group" aria-labelledby="agent-rows-title">
      <table>
        <thead>
          <tr>
            {#each request.columns as column, i (i)}<th scope="col">{column}</th>{/each}
          </tr>
        </thead>
        <tbody>
          {#each request.rows as row, i (i)}
            <tr>
              {#each row as cell, j (j)}<td class:null={cell === null}>{cell ?? "NULL"}</td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
  {#if request.canRemember && profile}
    <Checkbox bind:checked={remember} label={$t("agent.rows.remember")} />
  {/if}
  <footer data-dialog-actions>
    <button type="button" class="action-button secondary" bind:this={denyButton} onclick={() => respond(false)}>
      {$t("agent.rows.deny")}
    </button>
    <button type="button" class="action-button primary" onclick={() => respond(true)}>{$t("agent.rows.allow")}</button>
  </footer>
</dialog>

<style>
  .volume {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-2) 0 0;
    font-size: 0.8125rem;
  }

  .agent-rows {
    width: min(26rem, calc(100vw - 2rem));
  }

  .sample:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .sample {
    flex: 0 1 auto;
    min-height: 6rem;
    max-height: 14rem;
    overflow: auto;
    border-radius: var(--radius-sm);
    background: var(--surface);
    font-family: var(--font-mono);
    font-size: 0.75rem;
  }

  table {
    border-collapse: collapse;
  }

  th,
  td {
    max-width: 20rem;
    padding: var(--space-1) var(--space-3);
    overflow: hidden;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  th {
    position: sticky;
    top: 0;
    background: var(--surface);
    color: var(--text-secondary);
    font-weight: 500;
  }

  .null {
    color: var(--text-secondary);
  }
</style>
