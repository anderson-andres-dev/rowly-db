<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { ArrowRight, LoaderCircle, Lock, TriangleAlert } from "@lucide/svelte";
  import { backendText } from "$lib/backend";
  import Checkbox from "$lib/components/Checkbox.svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import ObjectIcon from "$lib/components/icons/ObjectIcon.svelte";
  import { blocksHeldEnter } from "$lib/dialogKeys";
  import { holdEditorFocus } from "$lib/editor/dialogFocus";
  import { highlightSql } from "$lib/editor/highlight";
  import { numberFormat, t } from "$lib/i18n";
  import { applyAction, copyName, reviewAction, someNames, type ActionKind, type ActionPlan, type ObjectAction, type ObjectTarget } from "$lib/objectActions/objectActions";
  import { notifyError } from "$lib/stores/notifications";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import "$lib/styles/review-dialog.css";

  // Lo que se va a hacer con un objeto, con su SQL a la vista.
  let { connection, profile = null, object, kind, to = "", taken, reviewed = null, problem = "", onclose, onapplied }: {
    connection: number | null;
    profile?: ConnectionProfile | null;
    object: ObjectTarget;
    kind: ActionKind;
    // El nombre nuevo, al renombrar.
    to?: string;
    taken: ReadonlySet<string>;
    // Lo ya revisado y lo que fallo, si se llega aqui despues de intentarlo.
    reviewed?: ActionPlan | null;
    problem?: string;
    onclose: () => void;
    onapplied: (plan: ActionPlan, name: string, warning: string) => void;
  } = $props();

  let name = $state(untrack(() => (kind === "duplicate" ? copyName(object.name, $t("actions.copySuffix"), taken) : to)));
  let withRows = $state(true);
  // Mientras se revisa otra vez, se ve lo anterior.
  let plan = $state.raw<ActionPlan | null>(untrack(() => reviewed));
  let fresh = $state(untrack(() => reviewed !== null));
  let applying = $state(false);
  let failure = $state(untrack(() => problem));

  const production = $derived(profile?.environment === "production");
  const action = $derived.by((): ObjectAction => {
    if (kind === "rename") return { action: kind, to: name.trim() };
    if (kind === "duplicate") return { action: kind, to: name.trim(), rows: withRows };
    return { action: kind };
  });
  const repeated = $derived(kind === "duplicate" && taken.has(name.trim()));
  const named = $derived(kind !== "duplicate" || (name.trim() !== "" && !repeated));
  const locked = $derived((kind === "drop" || kind === "truncate") && (plan?.usedBy.length ?? 0) > 0);
  const ready = $derived(fresh && named && !locked && !applying && plan !== null);
  const sql = $derived(plan ? plan.statements.map((one) => `${one}${plan!.statements.length > 1 ? ";" : ""}`).join("\n\n") : "");
  const rows = $derived.by(() => {
    if (!plan || plan.rows === null) return "";
    const count = `${{ exact: "", estimated: "~", atLeast: "> " }[plan.precision]}${$numberFormat.format(plan.rows)}`;
    return $t(plan.rows === 1 ? "actions.row" : "actions.rows", { count });
  });
  const title = $derived(kind === "drop" ? $t(`actions.title.drop.${object.kind}`) : $t(`actions.title.${kind}`));

  // Lo ultimo que se pidio manda: una respuesta vieja no pisa a la nueva.
  let asked = 0;
  async function review(next: ObjectAction) {
    const mine = ++asked;
    try {
      const answer = await reviewAction(connection, object, next);
      if (mine !== asked) return;
      plan = answer;
      fresh = true;
    } catch (error) {
      if (mine === asked) failure = backendText(error);
    }
  }

  let first = true;
  $effect(() => {
    const next = action;
    const write = named;
    return untrack(() => {
      const opening = first;
      first = false;
      if (opening && fresh) return;
      fresh = false;
      asked++;
      failure = "";
      if (!write) return;
      if (opening) return void review(next);
      // Mientras se escribe el nombre no se pregunta con cada letra.
      const timer = setTimeout(() => void review(next), 200);
      return () => clearTimeout(timer);
    });
  });

  let dialog = $state<HTMLDialogElement>();
  let cancelButton = $state<HTMLButtonElement>();
  let nameInput = $state<HTMLInputElement>();
  let restoreFocus: (() => void) | null = null;
  let open = true;

  onMount(() => {
    void tick().then(() => {
      restoreFocus = holdEditorFocus();
      dialog?.showModal();
      if (nameInput) {
        nameInput.focus();
        nameInput.select();
      } else cancelButton?.focus();
    });
    return () => (open = false);
  });

  // El evento close llega al terminar la animacion de salida (dialogMotion.ts).
  let result: (() => void) | null = null;

  async function apply() {
    if (!ready || !plan) return;
    applying = true;
    failure = "";
    // Una copia grande tarda: el dialogo se puede cerrar, y entonces avisa al
    // terminar.
    const [done, label, sent, running] = [onapplied, action.action === "rename" || action.action === "duplicate" ? action.to : object.name, plan, action];
    const fail = (message: string) => {
      if (!open) return notifyError(message);
      failure = message;
    };
    try {
      const outcome = await applyAction(connection, object, running, sent.statements);
      if (outcome.status === "applied") {
        const finish = () => done(sent, label, outcome.warning === null ? "" : backendText(outcome.warning));
        if (!open) return finish();
        result = finish;
        dialog?.close();
      } else if (outcome.status === "changed") {
        plan = outcome.plan;
        fail($t("source.stale"));
      } else fail($t(outcome.unsure ? "actions.unsure" : "actions.failed") + "\n" + backendText(outcome.message));
    } catch (error) {
      fail(backendText(error));
    } finally {
      applying = false;
    }
  }
</script>

{#snippet say(Icon: typeof Lock, text: string, error = false)}
  <p class="say" class:error role={error ? "alert" : undefined}><Icon size={14} aria-hidden="true" /><span>{text}</span></p>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  class="review-dialog object-action"
  tabindex="-1"
  aria-labelledby="object-action-title"
  bind:this={dialog}
  onkeydowncapture={(event) => blocksHeldEnter(event) && event.preventDefault()}
  oncancel={(event) => {
    event.preventDefault();
    dialog?.close();
  }}
  onclose={() => {
    open = false;
    restoreFocus?.();
    onclose();
    result?.();
  }}
>
  <h2 id="object-action-title">{title}</h2>
  {#if profile}
    <p class="review-place">
      <span>{profile.name}</span>
      {#if profile.environment}<EnvironmentBadge environment={profile.environment} />{/if}
    </p>
  {/if}

  <div class="hero">
    <ObjectIcon kind={object.kind} size={18} class="hero-icon" />
    <strong class="name" class:struck={kind === "drop" && plan !== null && !locked}>{object.name}</strong>
    {#if kind === "rename"}
      <ArrowRight size={14} class="arrow" aria-hidden="true" />
      <strong class="name">{name}</strong>
    {:else if kind === "duplicate"}
      <ArrowRight size={14} class="arrow" aria-hidden="true" />
      <div class="ui-field compact copy">
        <input
          type="text"
          bind:this={nameInput}
          bind:value={name}
          aria-label={$t("actions.newName")}
          aria-invalid={repeated}
          autocomplete="off"
          spellcheck="false"
          disabled={applying}
          onkeydown={(event) => {
            if (event.key !== "Enter" || event.isComposing || production) return;
            event.preventDefault();
            void apply();
          }}
        />
      </div>
    {:else if rows}
      <span class="count">{rows}</span>
      {#if kind === "truncate" && !locked}
        <ArrowRight size={14} class="arrow" aria-hidden="true" />
        <span class="zero">0</span>
      {/if}
    {/if}
  </div>

  {#if kind === "duplicate"}
    <fieldset class="plain" disabled={applying}>
      <Checkbox bind:checked={withRows} label={rows ? $t("actions.withRows", { rows }) : $t("actions.withAllRows")} />
    </fieldset>
  {/if}

  {#if repeated}
    {@render say(TriangleAlert, $t("actions.taken"), true)}
  {:else if locked && plan}
    {@render say(Lock, $t("actions.usedBy", { names: someNames(plan.usedBy) }), true)}
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <pre class="review-sql" class:stale={!fresh && !failure} tabindex="0" aria-label="SQL">{@html highlightSql(sql)}</pre>
    {#if plan && plan.breaks.length > 0}{@render say(TriangleAlert, $t("actions.breaks", { names: someNames(plan.breaks) }))}{/if}
    {#if plan && plan.includes.length > 0}{@render say(TriangleAlert, $t("actions.includes", { names: someNames(plan.includes) }))}{/if}
  {/if}
  {#if failure}{@render say(TriangleAlert, failure, true)}{/if}

  <footer data-dialog-actions>
    <button type="button" class="action-button secondary" bind:this={cancelButton} onclick={() => dialog?.close()}>
      {$t(locked || applying ? "common.close" : "common.cancel")}
    </button>
    {#if !locked}
      <button
        type="button"
        class="action-button {production || kind === 'drop' || kind === 'truncate' ? 'danger' : 'primary'}"
        disabled={!ready}
        aria-busy={applying}
        onclick={() => void apply()}
      >
        {#if applying}<LoaderCircle size={14} class="spin" aria-hidden="true" />{/if}
        {production ? $t("actions.production", { action: $t(`actions.${kind}`) }) : $t(`actions.${kind}`)}
      </button>
    {/if}
  </footer>
</dialog>

<style>
  .object-action {
    width: min(32rem, calc(100vw - 2rem));
  }

  .hero {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-height: 1.75rem;
    color: var(--text-secondary);
    font-size: 0.875rem;
  }

  .hero :global(.hero-icon) {
    flex-shrink: 0;
    color: var(--accent);
  }

  .hero :global(.arrow) {
    flex-shrink: 0;
  }

  .name {
    position: relative;
    min-width: 0;
    color: var(--text-primary);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .struck {
    background: linear-gradient(var(--danger), var(--danger)) no-repeat 0 55% / 100% 1.5px;
    animation: strike 260ms var(--ease-out) 120ms backwards;
  }

  @keyframes strike {
    from {
      background-size: 0 1.5px;
    }
  }

  .count {
    font-variant-numeric: tabular-nums;
  }

  .zero {
    color: var(--danger);
    font-weight: 600;
    animation: land 200ms var(--ease-out) 120ms backwards;
  }

  @keyframes land {
    from {
      opacity: 0;
      transform: translateX(-4px);
    }
  }

  .copy {
    min-width: 10rem;
    flex: 1;
  }

  .copy:has([aria-invalid="true"]) {
    border-color: var(--danger);
  }

  .plain {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .review-sql {
    min-height: 2.75rem;
    flex-shrink: 0;
    max-height: 14rem;
    transition: opacity var(--duration-fast);
  }

  .review-sql.stale {
    opacity: 0.6;
  }

  .say {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    margin: 0;
    color: var(--text-secondary);
    font-size: 0.8125rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .say :global(svg) {
    flex-shrink: 0;
    margin-top: 0.1875rem;
    color: var(--warning);
  }

  .say.error,
  .say.error :global(svg) {
    color: var(--danger);
  }

  @media (prefers-reduced-motion: reduce) {
    .struck,
    .zero {
      animation: none;
    }
  }
</style>
