<script lang="ts">
  import { ICON_STROKE_STRONG } from "$lib/iconStroke";
  import { tick } from "svelte";
  import { FilePenLine, Pencil, Plus, Trash2 } from "@lucide/svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { AGENT_NAMES, type AgentKind } from "$lib/agent/bridge";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { numberFormat, t } from "$lib/i18n";
  import { constraintMessage } from "$lib/results/constraintErrors";
  import { blocksHeldEnter, confirmsOnEnter } from "$lib/dialogKeys";
  import SqlStatements from "./SqlStatements.svelte";
  import { inverseOf, type ChangeError, type ResultChanges } from "$lib/results/resultEditing";

  // Aplicar los cambios pendientes: donde se escribe, cuanto y el SQL exacto.
  // Que cambia en cada fila ya se vio en la cuadricula. El SQL llega ya generado (el padre lo pide al backend ANTES de abrir
  // el modal) y se resalta con highlightSql, sin montar un editor: el modal
  // aparece al instante y con su contenido completo.
  let {
    statements,
    changes,
    applying = false,
    error = null,
    dismiss = false,
    production = false,
    proposal = null,
    profile = null,
    table,
    restore = false,
    onapply,
    onclose,
  }: {
    statements: string[];
    changes: ResultChanges;
    applying?: boolean;
    error?: ChangeError | null;
    // El padre pide cerrar (p.ej. se aplico todo): se anima la salida y
    // recien al terminar llega onclose.
    dismiss?: boolean;
    // Conexion de produccion: el boton lo dice y toma el tono de peligro
    // (no hace falta repetirlo arriba).
    production?: boolean;
    // Los propuso un agente: se dice quien y sobre que base, y aplicar no es
    // lo que hace Enter.
    // `shared`: el usuario tambien toco ese borrador.
    proposal?: { agent: AgentKind; shared: boolean } | null;
    profile?: ConnectionProfile | null;
    table: string;
    // Devuelve lo que se guardo antes.
    restore?: boolean;
    onapply: () => void;
    onclose: () => void;
  } = $props();

  let dialog = $state<HTMLDialogElement>();
  let confirmButton = $state<HTMLButtonElement>();
  let cancelButton = $state<HTMLButtonElement>();

  const errorDetail = $derived(
    error
      ? [
          error.statementIndex !== null
            ? $t("results.changes.statement", { index: error.statementIndex + 1 })
            : null,
          error.message,
          error.code ? `(${error.code})` : null,
        ]
          .filter(Boolean)
          .join(" ")
      : "",
  );


  const effects = $derived(
    [
      { kind: "insert", icon: Plus, count: changes.inserts.length, one: "results.changes.insertsOne", many: "results.changes.insertsOther" } as const,
      { kind: "update", icon: Pencil, count: changes.updates.length, one: "results.changes.updatesOne", many: "results.changes.updatesOther" } as const,
      { kind: "delete", icon: Trash2, count: changes.deletes.length, one: "results.changes.deletesOne", many: "results.changes.deletesOther" } as const,
    ].filter(({ count }) => count > 0),
  );
  const total = $derived(changes.inserts.length + changes.updates.length + changes.deletes.length);

  // Lo que se guarde ya no tendra «Deshacer».
  const irreversible = $derived(!restore && inverseOf(changes) === null);
  const plain = $derived(constraintMessage(error?.code ?? null, error?.message));

  // Borrar, devolver, produccion o lo del agente: Enter de costumbre no aplica.
  const careful = $derived(!!proposal || restore || production || changes.deletes.length > 0);

  // Cada intento fallido "golpea": el aviso de error se sacude y la
  // sentencia culpable destella y queda a la vista. Asi un reintento que
  // choca con el mismo error se nota, sin que el modal parpadee.
  let codeBox = $state<HTMLElement>();
  let attempt = $state(0);
  let lastError: ChangeError | null = null;

  $effect(() => {
    if (!error || error === lastError) return;
    lastError = error;
    attempt += 1;
    void tick().then(() => {
      codeBox?.querySelector("li.failed")?.scrollIntoView({ block: "nearest" });
    });
  });

  $effect(() => {
    void tick().then(() => {
      dialog?.showModal();
      (careful ? cancelButton : confirmButton)?.focus();
    });
  });

  $effect(() => {
    if (dismiss) dialog?.close();
  });

  function close() {
    if (!applying) dialog?.close();
  }

  // Enter aplica, como el boton primario/de peligro del pie: el uso a
  // teclado del modal no debe depender del mouse (dialogKeys.ts).
  function onKeydown(event: KeyboardEvent) {
    if (applying || careful || !confirmsOnEnter(event)) return;
    event.preventDefault();
    onapply();
  }

  function onKeydownCapture(event: KeyboardEvent) {
    if (blocksHeldEnter(event)) event.preventDefault();
  }
</script>

<dialog
  class="review-dialog changes-dialog"
  class:production
  tabindex="-1"
  aria-labelledby="changes-preview-title"
  bind:this={dialog}
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
  onclose={onclose}
  onkeydown={onKeydown}
  onkeydowncapture={onKeydownCapture}
>
  <header class="review-heading">
    <span class="review-heading-icon" aria-hidden="true"><FilePenLine size={16} strokeWidth={ICON_STROKE_STRONG} /></span>
    <div class="review-heading-content">
      <h2 id="changes-preview-title">{restore ? $t("results.restoreTitle") : proposal && !proposal.shared ? $t("agent.proposal.title", { agent: AGENT_NAMES[proposal.agent] }) : $t(total === 1 ? "results.changes.applyOne" : "results.changes.applyOther", { count: $numberFormat.format(total) })}</h2>
      <p class="review-place">
        {profile?.name ?? ""}
        {#if profile?.environment}<EnvironmentBadge environment={profile.environment} />{/if}
        <span class="table">{table}</span>
      </p>
    </div>
  </header>

  <ul class="effects">
    {#each effects as { kind, icon: Icon, count, one, many } (kind)}
      <li class={kind}><Icon size={14} aria-hidden="true" />{$t(count === 1 ? one : many, { count: $numberFormat.format(count) })}</li>
    {/each}
  </ul>
  <div class="sql" bind:this={codeBox}>
    {#key attempt}<SqlStatements {statements} failed={error?.statementIndex ?? null} />{/key}
  </div>

  {#if irreversible && !error}<p class="lasting">{$t("results.changes.lasting")}</p>{/if}

  {#if error}
    {#key attempt}
      <div class="apply-error" class:nudge={attempt > 1} role="alert">
        <strong>{$t("results.changes.notApplied")}</strong>
        <!-- Armado como un solo texto: Svelte recorta los espacios en los bordes
             de los bloques {#if} y pegaba "Sentencia 1:" al mensaje. -->
        {#if plain}<span>{$t(plain.key, plain.params)}</span>{/if}
        <span>{errorDetail}</span>
      </div>
    {/key}
  {/if}

  <footer data-dialog-actions>
    <button type="button" class="action-button secondary" bind:this={cancelButton} disabled={applying} onclick={close}>{$t(proposal ? "agent.proposal.back" : "common.cancel")}</button>
    <button
      type="button"
      class="action-button {production || changes.deletes.length > 0 ? 'danger' : 'primary'}"
      disabled={applying}
      onclick={onapply}
      bind:this={confirmButton}
    >
      <!-- El texto no cambia mientras aplica: un reintento rapido no hace
           saltar el boton; basta con que quede deshabilitado. -->
      {production ? $t("results.changes.applyInProduction") : $t(restore ? "results.restore" : "results.applyChanges")}
    </button>
  </footer>
</dialog>

<style>
  .changes-dialog {
    width: min(42rem, calc(100vw - 2rem));
  }

  .table {
    overflow: hidden;
    color: var(--text-primary);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .effects {
    display: flex;
    flex-wrap: wrap;
    margin: 0;
    padding: 0;
    gap: var(--space-2) var(--space-4);
    list-style: none;
    font-size: 0.8125rem;
  }

  .effects li {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }

  .effects .insert {
    color: var(--success);
  }

  .effects .update {
    color: var(--accent);
  }

  .effects .delete {
    color: var(--danger);
  }

  .sql {
    display: grid;
    min-height: 4rem;
    max-height: 50vh;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .lasting {
    margin: 0;
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .apply-error.nudge {
    animation: nudge 320ms ease-in-out;
  }

  @keyframes nudge {
    20% {
      transform: translateX(-4px);
    }
    40% {
      transform: translateX(4px);
    }
    60% {
      transform: translateX(-2px);
    }
    80% {
      transform: translateX(2px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .apply-error.nudge {
      animation: none;
    }
  }

  .apply-error {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--danger-solid) 12%, transparent);
    color: var(--text-primary);
    font-size: 0.8125rem;
    line-height: 1.45;
  }

  .apply-error strong {
    color: var(--danger);
    font-weight: 600;
  }
</style>
