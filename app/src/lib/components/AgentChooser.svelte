<script lang="ts">
  import { onMount } from "svelte";
  import { Download, LogIn, TriangleAlert } from "@lucide/svelte";
  import AgentLogo, { type SoonAgent } from "$lib/components/AgentLogo.svelte";
  import { AGENT_NAMES, agentStatus, type AgentKind, type AgentState } from "$lib/agent/bridge";
  import { backendText } from "$lib/backend";
  import { t, type MessageKey } from "$lib/i18n";

  // Elegir el agente, dentro de su panel. Una ficha lista no dice nada; las
  // demas, lo que les falta.
  let { onpick, onerror }: {
    onpick: (agent: AgentKind, state: AgentState) => void;
    onerror: (message: string) => void;
  } = $props();

  const AGENTS: AgentKind[] = ["claude", "codex"];
  const SOON: { id: SoonAgent; name: string }[] = [
    { id: "opencode", name: "OpenCode" },
    { id: "gemini", name: "Gemini CLI" },
    { id: "deepseek", name: "DeepSeek" },
    { id: "kimi", name: "Kimi" },
    { id: "qwen", name: "Qwen Code" },
    { id: "copilot", name: "Copilot CLI" },
  ];
  const MISSING: Record<Exclude<AgentState, "ready">, { text: MessageKey; icon: typeof LogIn }> = {
    signedOut: { text: "agent.state.signedOut", icon: LogIn },
    missing: { text: "agent.state.missing", icon: Download },
    unavailable: { text: "agent.state.unavailable", icon: TriangleAlert },
  };

  let states = $state<Partial<Record<AgentKind, AgentState>>>({});
  let tiles = $state<(HTMLButtonElement | undefined)[]>([]);

  export function focus() {
    tiles[Math.max(0, AGENTS.findIndex((agent) => states[agent] === "ready"))]?.focus();
  }

  onMount(() => {
    agentStatus().then(
      (list) => {
        for (const item of list) states[item.agent] = item.state;
      },
      (error) => onerror(backendText(error)),
    );
  });

  function onkeydown(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    const at = tiles.indexOf(document.activeElement as HTMLButtonElement);
    tiles[(at + step + tiles.length) % tiles.length]?.focus();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="chooser" {onkeydown}>
  <div class="ready">
    {#each AGENTS as agent, index (agent)}
      {@const state = states[agent]}
      <button type="button" class="tile" aria-busy={!state} bind:this={tiles[index]} onclick={() => state && onpick(agent, state)}>
        <AgentLogo {agent} size={34} />
        <strong>{AGENT_NAMES[agent]}</strong>
        {#if state && state !== "ready"}
          {@const { text, icon: Icon } = MISSING[state]}
          <span class="needs"><Icon size={12} aria-hidden="true" />{$t(text)}</span>
        {/if}
      </button>
    {/each}
  </div>
  <h3>{$t("agent.state.soon")}</h3>
  <div class="soon">
    {#each SOON as item (item.id)}
      <button type="button" class="tile" disabled>
        <AgentLogo agent={item.id} size={24} />
        <span>{item.name}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .chooser {
    height: 100%;
    padding: var(--space-1) var(--space-3) var(--space-3);
    box-sizing: border-box;
    overflow-y: auto;
    container-type: size;
  }

  .ready,
  .soon {
    display: grid;
    gap: var(--space-2);
  }

  .ready {
    grid-template-columns: repeat(auto-fill, minmax(8.75rem, 1fr));
    grid-auto-rows: 7.5rem;
  }

  .soon {
    grid-template-columns: repeat(auto-fill, minmax(6rem, 1fr));
    grid-auto-rows: 5.25rem;
  }

  /* Abajo, el panel es ancho y bajo. */
  @container (max-height: 19rem) {
    .ready {
      grid-auto-rows: 6rem;
    }

    .soon {
      grid-auto-rows: 4.25rem;
    }

    h3 {
      margin-top: var(--space-3) !important;
    }
  }

  h3 {
    margin: var(--space-5) 2px var(--space-2);
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 600;
  }

  .tile {
    display: flex;
    min-width: 0;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.625rem;
    padding: var(--space-2);
    border: 1px solid var(--grid-line);
    border-radius: var(--radius-md);
    outline: none;
    background: var(--surface);
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
    transition:
      background-color var(--duration-fast) ease,
      border-color var(--duration-fast) ease;
  }

  .tile strong {
    font-weight: 600;
  }

  .ready .tile:hover {
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    background: var(--surface-elevated);
  }

  .ready .tile:focus-visible {
    border-color: var(--focus-ring);
    box-shadow: 0 0 0 1px var(--focus-ring);
  }

  .needs {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 1.375rem;
    padding: 0 0.5625rem;
    border-radius: 999px;
    background: var(--surface-elevated);
    color: var(--text-secondary);
    font-size: 0.71875rem;
    white-space: nowrap;
  }

  .ready .tile:hover .needs {
    background: var(--surface-content);
    color: var(--text-primary);
  }

  .soon .tile {
    gap: var(--space-2);
    background: transparent;
    color: var(--text-secondary);
    font-size: 0.71875rem;
    cursor: default;
  }
</style>
