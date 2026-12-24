<script lang="ts">
  import { tooltip } from "$lib/tooltip";
  import { tick } from "svelte";
  import { FilePenLine } from "@lucide/svelte";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { AGENT_NAMES, type AgentKind } from "$lib/agent/bridge";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { t, type MessageKey } from "$lib/i18n";
  import { blocksHeldEnter, confirmsOnEnter } from "$lib/dialogKeys";
  import { highlightSql } from "$lib/editor/highlight";
  import type { ChangeError, ResultChanges } from "$lib/results/resultEditing";

  // Vista previa de los cambios pendientes: el SQL exacto que se va a
  // ejecutar. Llega ya generado (el padre lo pide al backend ANTES de abrir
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
    proposal?: { agent: AgentKind; profile: ConnectionProfile | null } | null;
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

  const summary = $derived(
    [
      { count: changes.deletes.length, one: "results.changes.deletesOne", many: "results.changes.deletesOther", tone: "delete", keyword: "DELETE" },
      { count: changes.updates.length, one: "results.changes.updatesOne", many: "results.changes.updatesOther", tone: "update", keyword: "UPDATE" },
      { count: changes.inserts.length, one: "results.changes.insertsOne", many: "results.changes.insertsOther", tone: "insert", keyword: "INSERT" },
    ].filter(
      (item): item is { count: number; one: MessageKey; many: MessageKey; tone: string; keyword: string } =>
        item.count > 0,
    ),
  );

  // Se resalta linea por linea (no el texto entero y despues se corta): un
  // valor con saltos de linea dentro de un string no deja spans abiertos
  // entre dos <li>.
  // Cada linea sabe a que sentencia pertenece (null = la linea en blanco
  // entre dos), para marcar la que fallo.
  const lines = $derived(
    statements.flatMap((statement, index) => [
      ...(index > 0 ? [{ html: "", statement: null, kind: null }] : []),
      ...statement.split("\n").map((line, lineIndex) => ({
        html: highlightSql(line),
        statement: index,
        // Solo la primera linea de la sentencia lleva el punto de su tipo.
        kind: lineIndex === 0 ? statementKind(statement) : null,
      })),
    ]),
  );

  function statementKind(statement: string): "delete" | "update" | "insert" | null {
    const keyword = statement.trimStart().slice(0, 6).toUpperCase();
    if (keyword === "DELETE") return "delete";
    if (keyword === "UPDATE") return "update";
    if (keyword === "INSERT") return "insert";
    return null;
  }

  // Lo que propone el agente ya se vio en la grilla: su SQL queda a un clic.
  let sqlOpen = $state(false);
  const sqlShown = $derived(!proposal || sqlOpen);

  // Cada intento fallido "golpea": el aviso de error se sacude y la
  // sentencia culpable destella y queda a la vista. Asi un reintento que
  // choca con el mismo error se nota, sin que el modal parpadee.
  let codeBox = $state<HTMLElement>();
  let attempt = $state(0);
  let lastError: ChangeError | null = null;

  $effect(() => {
    if (!error || error === lastError) return;
    lastError = error;
    // La sentencia que fallo tiene que verse.
    sqlOpen = true;
    attempt += 1;
    void tick().then(() => {
      codeBox?.querySelector("li.failed")?.scrollIntoView({ block: "nearest" });
    });
  });

  $effect(() => {
    void tick().then(() => {
      dialog?.showModal();
      (proposal ? cancelButton : confirmButton)?.focus();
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
    if (applying || proposal || !confirmsOnEnter(event)) return;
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
  class:compact={!sqlShown}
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
  <!-- Titulo y, debajo, una pastilla por tipo de sentencia: la palabra SQL
       (igual en cualquier idioma) y la cantidad en su bolita. El mismo color
       marca en el margen donde empieza cada sentencia de ese tipo. -->
  <header class="review-heading">
    <span class="review-heading-icon" aria-hidden="true"><FilePenLine size={16} strokeWidth={2.25} /></span>
    <div class="review-heading-content">
      <h2 id="changes-preview-title">{proposal ? $t("agent.proposal.title", { agent: AGENT_NAMES[proposal.agent] }) : $t("results.changes.title")}</h2>
      {#if proposal}
        <p class="review-heading-summary">
          {summary.map((item) => $t(item.count === 1 ? item.one : item.many, { count: item.count })).join(", ")}
        </p>
      {:else}
        <div class="summary">
          {#each summary as item (item.tone)}
            {@const label = $t(item.count === 1 ? item.one : item.many, { count: item.count })}
            <span class={`kind ${item.tone}`} use:tooltip={label} aria-label={label}>
              {item.keyword}<span class="count" aria-hidden="true">{item.count}</span>
            </span>
          {/each}
        </div>
      {/if}
      {#if proposal?.profile}
        <p class="review-place">
          {proposal.profile.name}
          {#if proposal.profile.environment}<EnvironmentBadge environment={proposal.profile.environment} />{/if}
        </p>
      {/if}
    </div>
  </header>

  <!-- Una fila por linea: el numero en su propia columna (no seleccionable)
       y el codigo resaltado al lado. -->
  {#if proposal}
    <button type="button" class="review-more" aria-expanded={sqlShown} onclick={() => (sqlOpen = !sqlOpen)}>
      {$t(sqlShown ? "agent.proposal.hideSql" : "agent.proposal.showSql")}
    </button>
  {/if}
  <div class="code" hidden={!sqlShown} role="region" aria-label={$t("results.changes.sql")} bind:this={codeBox}>
    {#key attempt}
      <ol>
        {#each lines as line, index (index)}
          <li
            class={line.kind ? `start ${line.kind}` : undefined}
            class:failed={error !== null && line.statement !== null && line.statement === error.statementIndex}
          >
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            <span class="line-code selectable">{@html line.html || " "}</span>
          </li>
        {/each}
      </ol>
    {/key}
  </div>

  {#if error}
    {#key attempt}
      <div class="apply-error" class:nudge={attempt > 1} role="alert">
        <strong>{$t("results.changes.notApplied")}</strong>
        <!-- Armado como un solo texto: Svelte recorta los espacios en los bordes
             de los bloques {#if} y pegaba "Sentencia 1:" al mensaje. -->
        <span>{errorDetail}</span>
      </div>
    {/key}
  {/if}

  <footer data-dialog-actions>
    <button type="button" class="action-button secondary" bind:this={cancelButton} disabled={applying} onclick={close}>{$t("common.cancel")}</button>
    <button
      type="button"
      class="action-button {production ? 'danger' : 'primary'}"
      disabled={applying}
      onclick={onapply}
      bind:this={confirmButton}
    >
      <!-- El texto no cambia mientras aplica: un reintento rapido no hace
           saltar el boton; basta con que quede deshabilitado. -->
      {production ? $t("results.changes.applyInProduction") : $t("results.applyChanges")}
    </button>
  </footer>
</dialog>

<style>
  .changes-dialog {
    width: min(46rem, calc(100vw - 2rem));
  }

  .changes-dialog.compact {
    width: min(26rem, calc(100vw - 2rem));
  }

  .summary {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .kind {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 1.375rem;
    padding: 0 3px 0 var(--space-2);
    box-sizing: border-box;
    border-radius: 999px;
    background: color-mix(in srgb, var(--kind-color) 14%, transparent);
    color: var(--kind-color);
    font-family: ui-monospace, SFMono-Regular, "SF Mono", "JetBrains Mono", Consolas, monospace;
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  .count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1rem;
    height: 1rem;
    padding: 0 4px;
    box-sizing: border-box;
    border-radius: 999px;
    background: var(--kind-color);
    color: #fff;
    font-family: inherit;
    font-size: 0.625rem;
    font-variant-numeric: tabular-nums;
  }

  li.start::after {
    content: "";
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--kind-color);
  }

  .delete {
    --kind-color: var(--danger-solid);
  }

  .update {
    --kind-color: var(--accent);
  }

  .insert {
    --kind-color: var(--success);
  }

  .code {
    min-height: 6rem;
    max-height: 55vh;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-content);
    font-family: ui-monospace, SFMono-Regular, "SF Mono", "JetBrains Mono", Consolas, monospace;
    font-size: 0.8125rem;
    line-height: 1.6;
  }

  ol {
    margin: 0;
    padding: var(--space-2) 0;
    list-style: none;
    counter-reset: line;
  }

  li {
    position: relative;
    display: flex;
    counter-increment: line;
  }

  li.start::after {
    position: absolute;
    top: calc(0.8em - 3px);
    left: 0.625rem;
  }

  li::before {
    content: counter(line);
    flex-shrink: 0;
    width: 2.75rem;
    padding-right: var(--space-3);
    box-sizing: border-box;
    color: color-mix(in srgb, var(--text-secondary) 60%, transparent);
    text-align: right;
    font-variant-numeric: tabular-nums;
    -webkit-user-select: none;
    user-select: none;
  }

  /* La sentencia que fallo: destella en rojo al llegar y despues queda solo
     una barra fina a la izquierda; el codigo conserva sus colores. */
  li.failed {
    box-shadow: inset 2px 0 0 var(--danger);
    animation: failed-flash 700ms ease-out;
  }

  @keyframes failed-flash {
    0%,
    40% {
      background: color-mix(in srgb, var(--danger) 26%, transparent);
    }
    100% {
      background: transparent;
    }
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
    li.failed,
    .apply-error.nudge {
      animation: none;
    }
  }

  .line-code {
    min-width: 0;
    padding-right: var(--space-3);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .code :global(.s-kw) {
    color: var(--syntax-keyword, var(--text-primary));
  }

  .code :global(.s-str) {
    color: var(--syntax-string, var(--text-primary));
  }

  .code :global(.s-num) {
    color: var(--syntax-number, var(--text-primary));
  }

  .code :global(.s-com) {
    color: var(--syntax-comment, var(--text-secondary));
    font-style: italic;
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
