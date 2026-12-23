<script lang="ts">
  import { onMount, tick } from "svelte";
  import { FilePenLine } from "@lucide/svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { AGENT_NAMES } from "$lib/agent/bridge";
  import type { WritePrompt, WriteAnswer } from "$lib/agent/prompts";
  import { closeOnAbort, ignoresTyping } from "$lib/agent/promptDialog";
  import { highlightSql } from "$lib/editor/highlight";
  import { numberFormat, t, type MessageKey } from "$lib/i18n";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";

  // El agente quiere modificar datos. El ticket y su plazo son de Rust: el
  // reloj de aqui solo lo cuenta, y aprobar tarde no ejecuta nada.
  let { prompt, profile }: { prompt: WritePrompt; profile: ConnectionProfile | null } = $props();

  // La pregunta de este dialogo, fija: puede llegar otra mientras se cierra, y
  // su cierre no debe llevarsela.
  // svelte-ignore state_referenced_locally
  const { agent, request, signal, answer, done } = prompt;

  const RING = 2 * Math.PI * 8;

  let dialog: HTMLDialogElement;
  let cancelButton: HTMLButtonElement;
  let left = $state(request.expiresInMs);
  let answered = false;

  const production = $derived(profile?.environment === "production");
  const expired = $derived(left <= 0);
  const seconds = $derived(Math.ceil(left / 1000));
  const effect = $derived.by(() => {
    const { rows, table, statement } = request;
    if (rows !== null && table) {
      return $t(rows === 1 ? "agent.write.rowsOne" : "agent.write.rowsOther", { count: $numberFormat.format(rows), table });
    }
    if (statement !== "writeInProduction") return $t(`workspace.guard.${statement}` as MessageKey);
    return table ? $t("agent.write.unknownIn", { table }) : $t("agent.write.unknown");
  });

  onMount(() => {
    dialog.showModal();
    cancelButton.focus();
    const deadline = performance.now() + request.expiresInMs;
    const timer = setInterval(() => {
      left = Math.max(0, deadline - performance.now());
      if (left > 0) return;
      clearInterval(timer);
      // El boton de ejecutar deja de existir: el foco no puede quedar en el.
      void tick().then(() => cancelButton.focus());
    }, 250);
    const stop = closeOnAbort(dialog, signal);
    return () => {
      clearInterval(timer);
      stop();
    };
  });

  function respond(decision: WriteAnswer["decision"]) {
    if (answered) return;
    answered = true;
    answer({ decision });
    dialog.close();
  }
</script>

<dialog
  class="review-dialog agent-write"
  class:production
  aria-labelledby="agent-write-title"
  bind:this={dialog}
  use:ignoresTyping
  oncancel={(event) => {
    event.preventDefault();
    respond("cancel");
  }}
  onclose={() => {
    respond("cancel");
    done();
  }}
>
  <header class="review-heading">
    <span class="review-heading-icon" aria-hidden="true"><FilePenLine size={16} /></span>
    <div class="review-heading-content">
      <h2 id="agent-write-title">{$t("agent.write.title", { agent: AGENT_NAMES[agent] })}</h2>
    </div>
  </header>
  <dl class="review-facts">
    <dt>{$t("agent.connection")}</dt>
    <dd>
      {profile?.name ?? ""}
      {#if profile?.environment}<EnvironmentBadge environment={profile.environment} />{/if}
    </dd>
    <dt>{$t("agent.write.schema")}</dt>
    <dd>{request.schema}</dd>
    <dt>{$t("agent.write.effect")}</dt>
    <dd>{effect}</dd>
    <dt>{$t("agent.write.limit")}</dt>
    <dd>{$t("agent.write.seconds", { count: $numberFormat.format(request.timeoutMs / 1000) })}</dd>
    <dt>{$t("agent.write.leaving")}</dt>
    <dd>{$t(request.sharesRows ? "agent.write.leavingResult" : "agent.write.leavingNone")}</dd>
  </dl>
  <!-- Con foco, un SQL largo se recorre con el teclado. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <pre class="review-sql" class:expired tabindex="0" aria-label="SQL">{@html highlightSql(request.sql)}</pre>
  <footer data-dialog-actions>
    <span class="timer" role={expired ? "alert" : "timer"}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8" />
        <circle
          class="left"
          cx="10"
          cy="10"
          r="8"
          stroke-dasharray={RING}
          stroke-dashoffset={RING * (1 - left / request.expiresInMs)}
        />
      </svg>
      {expired ? $t("agent.write.expired") : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}
    </span>
    <button type="button" class="action-button secondary" bind:this={cancelButton} onclick={() => respond("cancel")}>
      {$t(expired ? "common.close" : "common.cancel")}
    </button>
    {#if expired}
      <button type="button" class="action-button primary" onclick={() => respond("renew")}>{$t("agent.write.renew")}</button>
    {:else}
      <button type="button" class="action-button danger" onclick={() => respond("approve")}>
        {$t(production ? "workspace.guard.runInProduction" : "workspace.guard.run")}
      </button>
    {/if}
  </footer>
</dialog>

<style>
  .agent-write {
    --review-tone: var(--danger);
    width: min(34rem, calc(100vw - 2rem));
  }

  .review-sql {
    transition: opacity 220ms;
  }

  .review-sql.expired {
    opacity: 0.45;
  }

  .timer {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin-right: auto;
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }

  .timer svg {
    flex-shrink: 0;
    width: 18px;
    height: 18px;
    transform: rotate(-90deg);
  }

  .timer circle {
    fill: none;
    stroke: var(--border);
    stroke-width: 3;
  }

  .timer .left {
    stroke: var(--warning);
    transition: stroke-dashoffset 250ms linear;
  }

  @media (prefers-reduced-motion: reduce) {
    .review-sql,
    .timer .left {
      transition: none;
    }
  }
</style>
