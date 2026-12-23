<script lang="ts">
  import {
    ArrowDownWideNarrow, Building2, Calendar, ChartColumn, CircleCheck, Clock, Coins, Combine, CreditCard, Database,
    Funnel, KeyRound, Layers, Mail, MapPin, NotebookPen, Package, Search, ShoppingBag, Sigma, Table, Truck, User, Users,
  } from "@lucide/svelte";
  import { highlightSql } from "$lib/editor/highlight";
  import type { IdeaIcon, IdeaStepsNode, QueryStepsNode } from "$lib/report/schema";

  // Los pasos de una idea, en dibujos, o las partes de una consulta.
  let { node }: { node: IdeaStepsNode | QueryStepsNode } = $props();

  const ICONS: Record<IdeaIcon, typeof User> = {
    bag: ShoppingBag, note: NotebookPen, coins: Coins, check: CircleCheck, user: User, users: Users, package: Package,
    truck: Truck, calendar: Calendar, clock: Clock, database: Database, table: Table, filter: Funnel, sum: Sigma,
    join: Combine, sort: ArrowDownWideNarrow, search: Search, mail: Mail, card: CreditCard, building: Building2,
    pin: MapPin, chart: ChartColumn, layers: Layers, key: KeyRound,
  };
  const COLORS = ["--syntax-key", "--syntax-keyword", "--syntax-string", "--accent", "--syntax-number"];
</script>

{#if node.type === "ideaSteps"}
  <div class="idea">
    <p>{node.title}</p>
    <ol class="steps">
      {#each node.steps as step, index (index)}
        {@const Icon = ICONS[step.icon]}
        <li style:--delay={`${index * 160}ms`} style:--color={`var(${COLORS[index]})`}>
          {#if index > 0}<i class="link" aria-hidden="true"></i>{/if}
          <span class="art" class:square={index % 2 === 1}><Icon size={40} strokeWidth={1.6} aria-hidden="true" /></span>
          <b>{index + 1}. {step.label}</b>
        </li>
      {/each}
    </ol>
  </div>
{:else}
  <dl class="query">
    {#each node.steps as step, index (index)}
      <div style:--delay={`${index * 90}ms`}>
        <dt>{step.label}</dt>
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        <dd>{@html highlightSql(step.code)}</dd>
      </div>
    {/each}
  </dl>
{/if}

<style>
  .idea {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 40px;
  }

  p {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 600;
    text-align: center;
    text-wrap: balance;
  }

  .steps {
    display: flex;
    width: 100%;
    max-width: 760px;
    justify-content: center;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    position: relative;
    display: flex;
    min-width: 88px;
    flex: 1;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    font-size: 0.8125rem;
    text-align: center;
  }

  .art {
    display: grid;
    width: 88px;
    height: 88px;
    place-items: center;
    border-radius: 50%;
    background: color-mix(in srgb, var(--color) 18%, transparent);
    color: var(--color);
  }

  .art.square {
    border-radius: 24px;
  }

  b {
    font-weight: 600;
  }

  /* Une con el paso anterior: de borde a borde de los dibujos. */
  .link {
    position: absolute;
    top: 43px;
    right: calc(50% + 52px);
    width: calc(100% - 104px);
    height: 2px;
    border-radius: 2px;
    background: var(--control-border);
    transform-origin: left;
  }

  .query {
    display: grid;
    width: 100%;
    max-width: 680px;
    align-self: center;
    gap: var(--space-1);
    margin: auto 0;
    font-size: 0.8125rem;
  }

  .query div {
    display: grid;
    grid-template-columns: 112px minmax(0, 1fr);
    align-items: baseline;
    gap: var(--space-4);
    padding: 10px var(--space-3);
    border-radius: var(--radius-md);
  }

  .query div:hover {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }

  dt {
    overflow-wrap: anywhere;
    font-weight: 600;
  }

  dd {
    margin: 0;
    font-family: var(--font-mono);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  dd :global(.s-kw) {
    color: var(--syntax-keyword);
  }

  dd :global(.s-str) {
    color: var(--syntax-string);
  }

  dd :global(.s-num) {
    color: var(--syntax-number);
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(.report-enter) .art,
    :global(.report-enter) b {
      animation: report-rise 500ms var(--report-spring) var(--delay) both;
    }

    :global(.report-enter) .query div {
      animation: report-rise 420ms var(--report-spring) var(--delay) both;
    }

    :global(.report-enter) .link {
      animation: draw 320ms var(--report-soft) calc(var(--delay) - 60ms) both;
    }
  }

  @keyframes draw {
    from {
      transform: scaleX(0);
    }
  }

  @container (max-width: 620px) {
    .steps {
      flex-wrap: wrap;
      gap: var(--space-6);
    }

    li {
      flex: none;
    }

    .link {
      display: none;
    }
  }
</style>
