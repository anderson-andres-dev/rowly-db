<script lang="ts">
  import { Pencil, Plus, Save, Trash2, Undo2 } from "@lucide/svelte";
  import { AGENT_CALLED, type AgentKind } from "$lib/agent/bridge";
  import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
  import type { ConnectionProfile } from "$lib/stores/connectionProfiles";
  import { locale, numberFormat, t, type MessageKey } from "$lib/i18n";
  import { constraintMessage } from "$lib/results/constraintErrors";
  import { tooltip } from "$lib/tooltip";
  import { type CellValue, type ChangeError, type ChangeKind, type ColumnValue, type ResultChanges } from "$lib/results/resultEditing";

  // Guardar los cambios pendientes: cuantos registros, y plegados, cuales y su
  // SQL. El SQL llega ya generado (el padre lo pide al backend ANTES de
  // abrirlo).
  let {
    statements,
    changes,
    applying = false,
    error = null,
    dismiss = false,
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
    // Los propuso un agente. `shared`: el usuario tambien toco ese borrador.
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

  // «1 registro nuevo, 2 modificados y 1 eliminado.»
  const summary = $derived.by(() => {
    const parts = ([["new", changes.inserts.length], ["changed", changes.updates.length], ["deleted", changes.deletes.length]] as const)
      .filter(([, count]) => count > 0)
      .map(([kind, count], index) => $t(`results.save.${kind}.${index > 0 ? "also." : ""}${count === 1 ? "one" : "other"}` as MessageKey, { count: $numberFormat.format(count) }));
    return `${new Intl.ListFormat($locale, { type: "conjunction" }).format(parts)}.`;
  });

  const title = $derived(
    restore
      ? $t("results.restoreTitle", { table })
      : proposal && !proposal.shared
        ? $t("results.save.ofAgent", { agent: AGENT_CALLED[proposal.agent], table })
        : $t("results.save.title", { table }),
  );

  // Lo que se entiende, y lo que respondio el servidor.
  const failure = $derived.by(() => {
    if (!error) return "";
    const plain = constraintMessage(error.code ?? null, error.message);
    return [plain && $t(plain.key, plain.params), error.message].filter(Boolean).join("\n");
  });

  const loses = $derived(changes.deletes.length > 0);
  const production = $derived(profile?.environment === "production");
  // Borrar, devolver, produccion o lo del agente: Enter de costumbre no aplica.
  const careful = $derived(!!proposal || restore || production || loses);
</script>

<ConfirmDialog
  name="changes-dialog"
  tone={loses ? "danger" : restore ? "warning" : "accent"}
  icon={restore ? Undo2 : Save}
  {title}
  message={summary}
  error={failure}
  {profile}
  {statements}
  failed={error?.statementIndex}
  details={rowsTable}
  detailsLabel={[$t("results.save.show"), $t("results.save.hide")]}
  destructive={loses || production}
  cancelLabel={proposal ? $t("common.back") : undefined}
  confirmLabel={$t(restore ? "results.restore" : "common.save")}
  busy={applying}
  locked={applying}
  enterConfirms={!careful}
  stay
  {dismiss}
  onconfirm={onapply}
  oncancel={onclose}
/>

{#snippet rowsTable()}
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
  {#if ondiscard && !restore}
    <button type="button" class="action-button danger-soft discard" disabled={applying} onclick={ondiscard}>{$t("results.changes.discardAll")}</button>
  {/if}
{/snippet}

<style>
  .rows {
    min-height: 0;
    max-height: 40vh;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-content);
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
    margin-top: var(--space-2);
  }
</style>
