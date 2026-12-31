<script lang="ts">
  import { onMount } from "svelte";
  import { FolderOpen } from "@lucide/svelte";
  import { AGENT_COMPANIES, AGENT_NAMES } from "$lib/agent/bridge";
  import type { FilesPrompt } from "$lib/agent/prompts";
  import { closeOnAbort, ignoresTyping } from "$lib/agent/promptDialog";
  import { t } from "$lib/i18n";

  // El agente pide leer los .sql de la carpeta del espacio: lo que lea sale
  // del equipo hacia su proveedor.
  let { prompt }: { prompt: FilesPrompt } = $props();

  // La pregunta de este dialogo, fija: puede llegar otra mientras se cierra.
  // svelte-ignore state_referenced_locally
  const { agent, request, signal, answer, done } = prompt;

  let dialog: HTMLDialogElement;
  let denyButton: HTMLButtonElement;
  let answered = false;

  onMount(() => {
    dialog.showModal();
    denyButton.focus();
    return closeOnAbort(dialog, signal);
  });

  function respond(share: boolean) {
    if (answered) return;
    answered = true;
    answer({ share });
    dialog.close();
  }
</script>

<dialog
  class="review-dialog agent-files"
  aria-labelledby="agent-files-title"
  aria-describedby="agent-files-summary"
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
    <span class="review-heading-icon" aria-hidden="true"><FolderOpen size={16} /></span>
    <div class="review-heading-content">
      <h2 id="agent-files-title">{$t("agent.files.title", { agent: AGENT_NAMES[agent] })}</h2>
      <p class="review-heading-summary" id="agent-files-summary">
        {$t("agent.files.summary", { company: AGENT_COMPANIES[agent] })}
      </p>
    </div>
  </header>
  <p class="folder">{request.folder}</p>
  <footer data-dialog-actions>
    <button type="button" class="action-button secondary" bind:this={denyButton} onclick={() => respond(false)}>
      {$t("agent.files.deny")}
    </button>
    <button type="button" class="action-button primary" onclick={() => respond(true)}>{$t("agent.files.allow")}</button>
  </footer>
</dialog>

<style>
  .agent-files {
    width: min(26rem, calc(100vw - 2rem));
  }

  .folder {
    margin: 0;
    overflow-wrap: anywhere;
    color: var(--text-secondary);
    font-family: var(--font-mono);
    font-size: 0.75rem;
  }
</style>
