<script lang="ts">
  import { onMount, tick } from "svelte";
  import { X } from "@lucide/svelte";
  import AgentLogo from "$lib/components/AgentLogo.svelte";
  import Loader from "$lib/components/Loader.svelte";
  import { AGENT_NAMES, agentRowAccess, agentStatus, revokeAgentRows, type AgentKind, type AgentState } from "$lib/agent/bridge";
  import { backendText } from "$lib/backend";
  import { t, type MessageKey } from "$lib/i18n";
  import { tooltip } from "$lib/tooltip";

  // Elegir el agente (Ctrl+Shift+A). Cada ficha dice el estado real de su CLI
  // y hace lo que le falta: abrirlo, iniciar sesion, instalarlo o revisarlo.
  let {
    onpick,
    onclose,
    onerror,
  }: {
    onpick: (agent: AgentKind, state: AgentState) => void;
    onclose: () => void;
    onerror: (message: string) => void;
  } = $props();

  const STATE_TEXT: Record<AgentState, MessageKey> = {
    ready: "agent.state.ready",
    signedOut: "agent.state.signedOut",
    missing: "agent.state.missing",
    unavailable: "agent.state.unavailable",
  };
  const AGENTS: AgentKind[] = ["claude", "codex"];
  const SOON = [
    { id: "deepseek", name: "DeepSeek" },
    { id: "kimi", name: "Kimi" },
  ] as const;

  let dialog: HTMLDialogElement;
  let tiles = $state<(HTMLButtonElement | undefined)[]>([]);
  let states = $state<Partial<Record<AgentKind, AgentState>>>({});
  // Los que pueden recibir filas de esta conexion.
  let receiving = $state<AgentKind[]>([]);
  let current = $state(0);
  let moved = false;
  let picked: AgentKind | null = null;

  function focusTile(index: number) {
    current = (index + AGENTS.length) % AGENTS.length;
    tiles[current]?.focus();
  }

  onMount(() => {
    dialog.showModal();
    focusTile(0);
    agentRowAccess().then(
      (agents) => (receiving = agents),
      (error) => onerror(backendText(error)),
    );
    agentStatus().then(
      (list) => {
        for (const item of list) states[item.agent] = item.state;
        // Si el usuario todavia no se movio, el foco va al primero listo.
        const ready = AGENTS.findIndex((agent) => states[agent] === "ready");
        if (!moved && ready > 0) void tick().then(() => focusTile(ready));
      },
      (error) => {
        onerror(backendText(error));
        dialog.close();
      },
    );
  });

  function pick(agent: AgentKind) {
    if (picked || !states[agent]) return;
    picked = agent;
    dialog.close();
  }

  async function revoke() {
    try {
      await revokeAgentRows();
      receiving = [];
      // El boton desaparece: el foco vuelve a las fichas.
      focusTile(current);
    } catch (error) {
      onerror(backendText(error));
    }
  }

  function stateText(agent: AgentKind, state: AgentState): MessageKey {
    return state === "ready" && receiving.includes(agent) ? "agent.state.receivesRows" : STATE_TEXT[state];
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const digit = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1;
    if (step) focusTile(current + step);
    else if (AGENTS[digit]) pick(AGENTS[digit]);
    else return;
    moved = true;
    event.preventDefault();
  }

  // El cierre animado (dialogMotion.ts) avisa al terminar: recien ahi se abre
  // la terminal, que toma el foco.
  function closed() {
    onclose();
    const state = picked && states[picked];
    if (picked && state) onpick(picked, state);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  class="review-dialog agent-picker"
  aria-labelledby="agent-picker-title"
  bind:this={dialog}
  onclose={closed}
  {onkeydown}
  onclick={(event) => event.target === dialog && dialog.close()}
>
  <h2 id="agent-picker-title">{$t("agent.pick")}</h2>
  <button type="button" class="ui-icon-button close" aria-label={$t("common.close")} use:tooltip={$t("common.close")} onclick={() => dialog.close()}>
    <X size={14} aria-hidden="true" />
  </button>
  <div class="agents">
    {#each AGENTS as agent, i (agent)}
      <button
        type="button"
        class="agent"
        style:--delay={`${i * 50}ms`}
        tabindex={i === current ? 0 : -1}
        bind:this={tiles[i]}
        onfocus={() => (current = i)}
        onclick={() => pick(agent)}
      >
        <AgentLogo {agent} />
        <b>{AGENT_NAMES[agent]}</b>
        <small>
          {#if states[agent]}{$t(stateText(agent, states[agent]!))}{:else}<Loader size={12} label={$t("agent.state.checking")} />{/if}
        </small>
      </button>
    {/each}
    {#each SOON as item, i (item.id)}
      <button type="button" class="agent" style:--delay={`${(AGENTS.length + i) * 50}ms`} disabled>
        <AgentLogo agent={item.id} />
        <b>{item.name}</b>
        <small>{$t("agent.state.soon")}</small>
      </button>
    {/each}
  </div>
  {#if receiving.length > 0}
    <button type="button" class="action-button danger-soft revoke" onclick={revoke}>{$t("agent.revoke")}</button>
  {/if}
</dialog>

<style>
  .agent-picker {
    width: min(36rem, calc(100vw - 2rem));
  }

  .agent-picker[open] {
    animation: agent-picker-in 260ms cubic-bezier(0.3, 1.25, 0.5, 1);
  }

  h2 {
    text-align: center;
  }

  .close {
    position: absolute;
    top: var(--space-3);
    right: var(--space-3);
  }

  .revoke {
    align-self: center;
  }

  .agents {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-2);
  }

  .agent {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-6) var(--space-2) var(--space-4);
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    outline: none;
    background: color-mix(in srgb, var(--text-primary) 4%, transparent);
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
    transition:
      background-color var(--duration-fast),
      border-color var(--duration-fast);
    animation: agent-in 360ms cubic-bezier(0.3, 1.25, 0.5, 1) var(--delay) both;
  }

  .agent :global(svg) {
    transition: transform 260ms cubic-bezier(0.3, 1.25, 0.5, 1);
  }

  .agent:hover:not(:disabled),
  .agent:focus {
    border-color: color-mix(in srgb, var(--accent) 60%, transparent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .agent:focus-visible {
    border-color: var(--focus-ring);
  }

  .agent:hover:not(:disabled) :global(svg) {
    transform: scale(1.12);
  }

  .agent:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .agent b {
    font-size: 0.8125rem;
    font-weight: 600;
  }

  .agent small {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 1.125rem;
    margin-top: calc(-1 * var(--space-2));
    color: var(--text-secondary);
    font-size: 0.75rem;
    text-align: center;
  }

  @keyframes agent-picker-in {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }

  @keyframes agent-in {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.985);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .agent-picker[open],
    .agent {
      animation: none;
    }

    .agent,
    .agent :global(svg) {
      transition: none;
    }
  }
</style>
