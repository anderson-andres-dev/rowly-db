<script lang="ts">
  import { tick } from "svelte";
  import AgentLogo from "$lib/components/AgentLogo.svelte";
  import { AGENT_NAMES, type AgentKind, type AgentUsage, type UsageLimit } from "$lib/agent/bridge";
  import { locale, t } from "$lib/i18n";
  import { onPointerAway } from "$lib/pointerAway";

  // Cuanto queda del plan, segun el propio CLI. El porcentaje es el de la
  // sesion; la ficha dice lo demas. Sin plan (clave de API) no hay nada que
  // mostrar.
  let { agent, usage }: { agent: AgentKind; usage: AgentUsage } = $props();

  const NEAR = 70;
  const shown = $derived(usage.session ?? usage.week);
  const limits = $derived(
    [
      { label: $t("agent.usage.session"), limit: usage.session },
      { label: $t("agent.usage.week"), limit: usage.week },
    ].flatMap(({ label, limit }) => (limit ? [{ label, limit }] : [])),
  );
  const percent = (value: number) => new Intl.NumberFormat($locale, { style: "percent", maximumFractionDigits: 0 }).format(value / 100);

  function renewal({ resetsAt }: UsageLimit): string {
    if (resetsAt === null) return "";
    const at = new Date(resetsAt * 1000);
    const time = new Intl.DateTimeFormat($locale, { hour: "2-digit", minute: "2-digit" }).format(at);
    if (at.toDateString() === new Date().toDateString()) return $t("agent.usage.renewsAt", { time });
    return $t("agent.usage.renewsOn", { day: new Intl.DateTimeFormat($locale, { weekday: "long" }).format(at), time });
  }

  let button = $state<HTMLButtonElement>();
  let card = $state<HTMLElement>();
  let open = $state(false);
  // Con un clic queda abierta; con el puntero, mientras este encima.
  let pinned = false;
  let place = $state({ left: 0, top: 0 });
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function show() {
    clearTimeout(timer);
    if (open || !button) return;
    const box = button.getBoundingClientRect();
    place = { left: box.left, top: box.bottom + 4 };
    open = true;
    await tick();
    if (!card) return;
    const size = card.getBoundingClientRect();
    place = {
      left: Math.max(8, Math.min(box.right - size.width, window.innerWidth - size.width - 8)),
      top: box.bottom + 4 + size.height > window.innerHeight - 8 ? Math.max(8, box.top - size.height - 4) : box.bottom + 4,
    };
  }

  function hide() {
    clearTimeout(timer);
    open = false;
    pinned = false;
  }

  function later(run: () => void, ms: number) {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  }

  $effect(() => () => clearTimeout(timer));
  // Fijada con un clic, se queda.
  $effect(() => onPointerAway(() => !pinned && hide()));
</script>

<svelte:window
  onresize={hide}
  onpointerdown={(event) => {
    if (open && !button?.contains(event.target as Node) && !card?.contains(event.target as Node)) hide();
  }}
/>

{#if shown}
  <button
    type="button"
    class="usage"
    class:near={shown.used >= NEAR}
    aria-haspopup="dialog"
    aria-expanded={open}
    aria-label={$t("agent.usage.label", { percent: percent(shown.used) })}
    bind:this={button}
    onpointerenter={() => later(() => void show(), 250)}
    onpointerleave={() => !pinned && later(hide, 120)}
    onclick={() => {
      if (pinned) return hide();
      pinned = true;
      void show();
    }}
    onkeydown={(event) => {
      if (event.key !== "Escape" || !open) return;
      event.preventDefault();
      event.stopPropagation();
      hide();
    }}
    onblur={hide}
  >
    {percent(shown.used)}
  </button>
{/if}

{#if open}
  <div class="ui-menu usage-card" role="dialog" aria-label={$t("agent.usage.title")} bind:this={card} style:left={`${place.left}px`} style:top={`${place.top}px`}>
    <header>
      <AgentLogo {agent} size={18} />
      <strong>{AGENT_NAMES[agent]}</strong>
      {#if usage.model}<span>{usage.model}</span>{/if}
    </header>
    {#each limits as { label, limit } (label)}
      <div class="limit" class:near={limit.used >= NEAR}>
        <span>{label}</span>
        <strong>{percent(limit.used)}</strong>
        <div class="bar"><div style:width={`${limit.used}%`}></div></div>
        {#if limit.resetsAt !== null}<small>{renewal(limit)}</small>{/if}
      </div>
    {/each}
    {#if usage.context !== null}
      <footer><span>{$t("agent.usage.context")}</span><strong>{percent(usage.context)}</strong></footer>
    {/if}
  </div>
{/if}

<style>
  .usage {
    height: 1.75rem;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }

  .usage:hover,
  .usage[aria-expanded="true"] {
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
    color: var(--text-primary);
  }

  .usage:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .usage.near,
  .limit.near strong {
    color: var(--warning);
  }

  .usage-card {
    position: fixed;
    z-index: 1000;
    width: 16.5rem;
    gap: var(--space-3);
    padding: var(--space-3);
  }

  header,
  footer {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: var(--space-2);
  }

  strong {
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }

  header span {
    margin-left: auto;
    overflow: hidden;
    color: var(--text-secondary);
    font-size: 0.75rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .limit {
    display: grid;
    grid-template-columns: 1fr auto;
    row-gap: var(--space-1);
  }

  .bar {
    height: 5px;
    grid-column: 1 / -1;
    overflow: hidden;
    border-radius: 3px;
    background: color-mix(in srgb, var(--text-primary) 12%, transparent);
  }

  .bar div {
    height: 100%;
    border-radius: inherit;
    background: var(--accent);
  }

  .near .bar div {
    background: var(--warning);
  }

  small {
    grid-column: 1 / -1;
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  footer {
    justify-content: space-between;
    padding-top: var(--space-3);
    border-top: 1px solid var(--grid-line);
    color: var(--text-secondary);
  }

  footer strong {
    color: var(--text-primary);
  }
</style>
