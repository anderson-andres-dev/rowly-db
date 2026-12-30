<script lang="ts">
  import { tick } from "svelte";
  import { Copy, List, Pencil, Plus, SquareTerminal, Trash2, Undo2 } from "@lucide/svelte";
  import { writeClipboard } from "$lib/clipboard";
  import EnvironmentBadge from "$lib/components/EnvironmentBadge.svelte";
  import { AGENT_NAMES, type AgentKind } from "$lib/agent/bridge";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { numberFormat, t } from "$lib/i18n";
  import { constraintMessage } from "$lib/results/constraintErrors";
  import { blocksHeldEnter, confirmsOnEnter } from "$lib/dialogKeys";
  import SqlStatements from "./SqlStatements.svelte";
  import { tooltip } from "$lib/tooltip";
  import { type CellValue, type ChangeError, type ChangeKind, type ColumnValue, type ResultChanges } from "$lib/results/resultEditing";

  // El unico lugar donde se revisan los cambios pendientes: donde se escribe,
  // las filas que cambian y el SQL, cada uno con su desplazamiento. El SQL llega ya
  // generado (el padre lo pide al backend ANTES de abrir el modal) y se resalta con highlightSql, sin montar un editor: el modal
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
    onrevert,
    ondiscard,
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
    // Quita un cambio del borrador, o todos.
    onrevert?: (kind: ChangeKind, index: number) => void;
    ondiscard?: () => void;
    onclose: () => void;
  } = $props();

  const shown = (value: CellValue) => (value.kind === "text" ? value.value || "''" : value.kind === "null" ? "NULL" : "DEFAULT");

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


  // Lo proporcional a lo que se ve: un pegado de miles de filas no monta miles.
  const SHOWN = 100;
  interface Cell {
    value: CellValue;
    // Lo que habia, en una celda editada.
    was?: CellValue;
  }
  interface Row {
    kind: ChangeKind;
    index: number;
    cells: Map<string, Cell>;
  }
  const rows = $derived.by((): Row[] => {
    const cellsOf = (values: ColumnValue[]) => values.map(({ column, value }): [string, Cell] => [column, { value }]);
    return [
      ...changes.updates.map(({ key, set, was }, index): Row => ({
        kind: "updates",
        index,
        cells: new Map([...cellsOf(key), ...set.map((item, at): [string, Cell] => [item.column, { value: item.value, was: was[at]?.value }])]),
      })),
      ...changes.inserts.map((values, index): Row => ({ kind: "inserts", index, cells: new Map(cellsOf(values.filter(({ value }) => value.kind !== "default"))) })),
      ...changes.deletes.map(({ key, was }, index): Row => ({ kind: "deletes", index, cells: new Map(cellsOf([...key, ...was])) })),
    ];
  });
  // La clave primero; despues, las columnas en el orden de la tabla: las filas
  // nuevas y las eliminadas las traen todas.
  const columns = $derived([
    ...new Set([
      ...[...changes.updates, ...changes.deletes].flatMap(({ key }) => key.map(({ column }) => column)),
      ...changes.inserts.flatMap((values) => values.filter(({ value }) => value.kind !== "default").map(({ column }) => column)),
      ...changes.deletes.flatMap(({ was }) => was.map(({ column }) => column)),
      ...changes.updates.flatMap(({ set }) => set.map(({ column }) => column)),
    ]),
  ]);
  const KIND = {
    updates: { icon: Pencil, name: "results.changes.update" },
    inserts: { icon: Plus, name: "results.changes.insert" },
    deletes: { icon: Trash2, name: "results.changes.delete" },
  } as const;

  let copied = $state(false);
  async function copy() {
    copied = await writeClipboard(statements.map((statement) => `${statement.trimEnd().replace(/;$/, "")};`).join("\n\n"));
  }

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
  <header>
    <h2 id="changes-preview-title">{restore ? $t("results.restoreTitle") : proposal && !proposal.shared ? $t("agent.proposal.title", { agent: AGENT_NAMES[proposal.agent] }) : $t("results.applyChanges")}</h2>
    <p class="review-place">
      <span class="table">{table}</span>
      <span>{profile?.name ?? ""}</span>
      {#if profile?.environment}<EnvironmentBadge environment={profile.environment} />{/if}
    </p>
  </header>

  <h3><List size={14} aria-hidden="true" />{$t("results.changes.heading")}</h3>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="rows" tabindex="0" role="region" aria-label={$t("results.actions.review")}>
    <table>
      <thead>
        <tr>
          <th class="mark"></th>
          {#each columns as column (column)}<th>{column}</th>{/each}
          <th class="remove"></th>
        </tr>
      </thead>
      <tbody>
        {#each rows.slice(0, SHOWN) as row (`${row.kind}:${row.index}`)}
          {@const Icon = KIND[row.kind].icon}
          <tr class={row.kind}>
            <td class="mark"><span role="img" aria-label={$t(KIND[row.kind].name)}><Icon size={13} aria-hidden="true" /></span></td>
            {#each columns as column (column)}
              {@const cell = row.cells.get(column)}
              <td class:edited={cell?.was !== undefined}>
                {#if cell}
                  <span class="selectable" class:keyword={cell.value.kind !== "text"}>{shown(cell.value)}</span>
                  {#if cell.was}<del class:keyword={cell.was.kind !== "text"}>{shown(cell.was)}</del>{/if}
                {/if}
              </td>
            {/each}
            <td class="remove">
              {#if onrevert && !restore}
                <button type="button" class="ui-icon-button" disabled={applying} aria-label={$t("results.changes.revert")} use:tooltip={$t("results.changes.revert")} onclick={() => onrevert(row.kind, row.index)}>
                  <Undo2 size={13} aria-hidden="true" />
                </button>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if rows.length > SHOWN}
      <p class="rest">{$t("results.changes.moreChanges", { count: $numberFormat.format(rows.length - SHOWN) })}</p>
    {/if}
  </div>

  <h3>
    <SquareTerminal size={14} aria-hidden="true" />SQL
    <button type="button" class="ui-icon-button copy" aria-label={$t(copied ? "results.output.copied" : "results.changes.copy")} use:tooltip={$t(copied ? "results.output.copied" : "results.changes.copy")} onclick={copy}>
      <Copy size={14} aria-hidden="true" />
    </button>
  </h3>
  <div class="sql" bind:this={codeBox}>
    {#key attempt}<SqlStatements {statements} failed={error?.statementIndex ?? null} />{/key}
  </div>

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
    {#if ondiscard && !restore}
      <button type="button" class="action-button danger-soft discard" disabled={applying} onclick={ondiscard}>{$t("results.changes.discardAll")}</button>
    {/if}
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
    width: min(48rem, calc(100vw - 2rem));
  }

  header {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  h2 {
    margin: 0;
    font-size: var(--font-size-heading);
    font-weight: var(--font-weight-heading);
    letter-spacing: var(--tracking-heading);
  }

  /* El titulo de cada bloque va fuera de su recuadro: dentro, sumaba otra
     franja sobre la cabecera de columnas. */
  h3 {
    display: flex;
    min-height: 1.5rem;
    align-items: center;
    gap: var(--space-2);
    margin: 0 0 calc(var(--space-2) - var(--space-4));
    color: var(--text-secondary);
    font-size: 0.8125rem;
    font-weight: 500;
  }

  .copy {
    margin-left: auto;
  }

  .table {
    overflow: hidden;
    color: var(--text-primary);
    font-family: var(--font-mono);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Un solo fondo por recuadro. */
  .rows,
  .sql {
    min-height: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-content);
  }

  .rows {
    flex: 0 1 auto;
    max-height: 40vh;
    overflow: auto;
  }

  /* El recuadro limita el alto y el codigo se desplaza dentro. */
  .sql {
    display: flex;
    flex-direction: column;
    flex: 0 1 auto;
    max-height: 30vh;
    overflow: hidden;
  }

  .sql :global(.code) {
    min-height: 0;
    flex: 1 1 auto;
    background: transparent;
    font-size: 0.75rem;
  }

  .rows:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  table {
    min-width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    font-size: 0.8125rem;
  }

  th,
  td {
    height: 1.875rem;
    padding: 0 var(--space-3);
    border-right: 1px solid var(--grid-line);
    border-bottom: 1px solid var(--grid-line);
    text-align: left;
    white-space: nowrap;
  }

  th:last-child,
  td:last-child {
    border-right: 0;
  }

  tbody tr:last-child td {
    border-bottom: 0;
  }

  th {
    position: sticky;
    top: 0;
    z-index: 1;
    border-bottom-color: var(--border);
    background: var(--surface-content);
    color: var(--text-secondary);
    font-weight: 600;
  }

  td {
    font-family: var(--font-mono);
    font-size: 0.75rem;
  }

  /* El tipo de cambio y deshacer quedan a la vista al desplazarse. */
  .mark,
  .remove {
    position: sticky;
    width: 2.25rem;
    min-width: 2.25rem;
    padding: 0;
    text-align: center;
  }

  .mark {
    left: 0;
  }

  .remove {
    right: 0;
  }

  th.mark,
  th.remove {
    z-index: 2;
  }

  /* Opacos: lo que se desplaza pasa por debajo. */
  td.mark,
  td.remove {
    background: var(--surface-content);
  }

  tr.inserts {
    --tone: var(--success);
  }

  tr.updates {
    --tone: var(--accent);
  }

  tr.deletes {
    --tone: var(--danger);
  }

  td.mark {
    color: var(--tone);
  }

  td.mark > span {
    display: inline-flex;
    vertical-align: middle;
  }

  tr.inserts td {
    background: color-mix(in srgb, var(--success) 10%, var(--surface-content));
  }

  tr.deletes td {
    background: color-mix(in srgb, var(--danger-solid) 12%, var(--surface-content));
  }

  tr.deletes td:not(.mark, .remove) {
    color: color-mix(in srgb, var(--text-primary) 62%, transparent);
    text-decoration: line-through;
    text-decoration-color: color-mix(in srgb, var(--danger-solid) 75%, transparent);
  }

  td.edited {
    background: color-mix(in srgb, var(--accent) 18%, var(--surface-content));
  }

  del {
    margin-left: var(--space-2);
    color: color-mix(in srgb, var(--text-primary) 62%, transparent);
  }

  .keyword {
    color: var(--text-secondary);
    font-style: italic;
  }

  .rest {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .discard {
    margin-right: auto;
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
