<script lang="ts">
  import { radioKeys } from "$lib/radioKeys";
  import { tick } from "svelte";
  import { ArrowRight, Check, Plus, Trash2, TriangleAlert } from "@lucide/svelte";
  import { slide } from "svelte/transition";
  import { t } from "$lib/i18n";
  import { cubicOut } from "svelte/easing";
  import { prefersReducedMotion } from "$lib/motion";
  import Select from "$lib/components/Select.svelte";
  import type { Design } from "$lib/tableDesign/tableDesign";
  import {
    columnById,
    emptyForeignKey,
    foreignKeyName,
    relate,
    setAutoNumber,
    setNotNull,
    toggleIndexColumn,
    type DefaultKind,
    type TableDraft,
  } from "$lib/tableDesign/draft";

  // El panel de lo elegido: columna, foreign key o index. Solo ofrece lo que
  // el motor admite (design, del backend).
  let { draft, design, tab, column, foreignKey, index, onunlink }: {
    draft: TableDraft;
    design: Design | null;
    tab: "columns" | "foreignKeys" | "indexes";
    column: number | null;
    foreignKey: number;
    index: number;
    onunlink: (at: number) => void;
  } = $props();

  const at = $derived(draft.columns.findIndex((item) => item.id === column));
  const current = $derived(draft.columns[at]);
  const options = $derived(design?.columns[at]);
  const relation = $derived(tab === "columns" ? draft.foreignKeys.findIndex((key) => key.columns.includes(column)) : foreignKey);
  const actions = $derived(design?.rules.actions ?? []);
  const problemsOf = (match: (problem: Design["problems"][number]) => boolean) => design?.problems.filter(match) ?? [];

  // Con la misma cosa elegida, lo que aparece se abre; al cambiar, no.
  const open = (node: Element) => slide(node, { duration: prefersReducedMotion() ? 0 : 220, easing: cubicOut });

  const tableId = (schema: string, name: string) => (name ? `${schema}.${name}` : "");
  const tables = (allowed: readonly number[] | null) => [
    ...new Map(
      (design?.keys ?? [])
        .filter((_, position) => !allowed || allowed.includes(position))
        .map((key) => {
          const value = tableId(key.schema, key.table);
          return [value, { value, label: key.schema === draft.schema ? key.table : value }];
        }),
    ).values(),
  ];

  function pickTable(position: number, value: string, from: number | null) {
    const allowed = from === null ? null : design?.columns[draft.columns.findIndex((item) => item.id === from)]?.references;
    const key = design?.keys.find((item, at) => tableId(item.schema, item.table) === value && (!allowed || allowed.includes(at)));
    if (key) draft.foreignKeys[position] = relate(draft, key, from, actions);
  }

  const columnChoices = $derived(draft.columns.filter((item) => item.name).map((item) => ({ value: String(item.id), label: item.name })));

  const kinds = $derived<{ value: DefaultKind; label: string }[]>([
    { value: "none", label: $t("tableDesign.none") },
    ...(current?.notNull ? [] : [{ value: "null" as const, label: "NULL" }]),
    { value: "literal", label: "Literal" },
    { value: "expression", label: "Expression" },
  ]);
</script>

{#snippet problems(found: Design["problems"])}
  {#each found as problem, position (position)}
    <p class="problem" role="alert" transition:open><TriangleAlert size={13} aria-hidden="true" /><span>{problem.message}</span></p>
  {/each}
{/snippet}

{#snippet flag(label: string, on: boolean, toggle: () => void, onId?: string)}
  <button id={onId} type="button" class="flag" aria-pressed={on} onclick={toggle}>
    {#if on}<Check size={12} aria-hidden="true" />{:else}<Plus size={12} aria-hidden="true" />{/if}{label}
  </button>
{/snippet}

{#snippet choices(label: string, value: string, items: readonly { value: string; label: string }[], wide: boolean, choose: (value: string) => void)}
  <div class="choices" class:wide use:radioKeys role="radiogroup" aria-label={label}>
    {#each items as item (item.value)}
      <button type="button" role="radio" aria-checked={item.value === value} onclick={() => choose(item.value)}>{item.label}</button>
    {/each}
  </div>
{/snippet}

{#snippet drawn(position: number, from: number | null)}
  {@const key = draft.foreignKeys[position]}
  {@const locked = key.columns.some((id) => columnById(draft, id)?.notNull)}
  <div class="relation">
    <Select
      id="designer-reference"
      value={tableId(key.refSchema, key.refTable)}
      options={tables(from === null ? null : (design?.columns[at]?.references ?? []))}
      label="REFERENCES"
      placeholder={$t("tableDesign.chooseTable")}
      searchPlaceholder={$t("tableDesign.search")}
      searchable
      wide
      compact
      onchange={(value) => pickTable(position, value, from)}
    />
    {#if key.refTable}
      {#each key.refColumns as target, pair (pair)}
        <div class="end" transition:open>
          {#if tab === "columns" && key.columns.length === 1}
            <span class="mono">{columnById(draft, key.columns[pair])?.name}</span>
          {:else}
            <Select
              value={String(key.columns[pair] ?? "")}
              options={columnChoices}
              label={$t("tableDesign.column")}
              placeholder={$t("tableDesign.column")}
              wide
              compact
              onchange={(value) => (draft.foreignKeys[position].columns[pair] = Number(value))}
            />
          {/if}
          <ArrowRight size={14} aria-hidden="true" />
          <span class="mono">{target}</span>
        </div>
      {/each}
    {/if}
  </div>
  {@render problems(problemsOf((problem) => problem.foreignKey === position))}
  {#if key.refTable}
    {#each [["onDelete", "ON DELETE"], ["onUpdate", "ON UPDATE"]] as const as [field, label] (field)}
      <div class="rule" transition:open>
        <span>{label}</span>
        {@render choices(
          label,
          key[field],
          actions.filter((action) => action !== "SET NULL" || !locked || key[field] === action).map((action) => ({ value: action, label: action })),
          true,
          (value) => (draft.foreignKeys[position][field] = value),
        )}
      </div>
    {/each}
  {/if}
{/snippet}

{#key `${tab}:${tab === "columns" ? column : tab === "foreignKeys" ? foreignKey : index}`}
  {#if tab === "columns" && current}
    <header>
      <strong class="mono">{current.name || $t("tableDesign.column").toLowerCase()}</strong>
      <span class="mono">{current.dataType}{current.unsigned ? " unsigned" : ""}</span>
    </header>
    {@render problems(problemsOf((problem) => problem.column === at && problem.foreignKey === null))}
    {#if current.locked}<p class="locked">{$t("tableDesign.locked")}</p>{/if}
    <fieldset disabled={current.locked}>
    {#if options && (options.autoNumber || options.unsigned || options.onUpdateTimestamp || current.autoNumber)}
      <section transition:open>
        <div class="flags">
          {#if options.autoNumber || current.autoNumber}{@render flag(design?.rules.autoNumber ?? "", current.autoNumber, () => setAutoNumber(current, !current.autoNumber))}{/if}
          {#if options.unsigned}{@render flag("UNSIGNED", current.unsigned, () => (current.unsigned = !current.unsigned))}{/if}
          {#if options.onUpdateTimestamp}{@render flag("ON UPDATE CURRENT_TIMESTAMP", current.onUpdateTimestamp, () => (current.onUpdateTimestamp = !current.onUpdateTimestamp))}{/if}
        </div>
      </section>
    {/if}
    {#if !current.autoNumber}
      <section transition:open>
        <h4>DEFAULT</h4>
        {@render choices("DEFAULT", current.default.kind, kinds, false, (value) => {
          if (value === "null") setNotNull(current, false);
          current.default = { kind: value as DefaultKind, value: current.default.value };
        })}
        {#if current.default.kind === "literal" || current.default.kind === "expression"}
          <div transition:open>
            <input
              class="input mono"
              data-field="default"
              aria-label="DEFAULT"
              placeholder={current.default.kind === "literal" ? "literal" : "expression"}
              spellcheck="false"
              bind:value={current.default.value}
            />
            {#if current.default.kind === "expression" && options?.expressions.length}
              <div class="hints">
                {#each options.expressions as expression (expression)}
                  <button type="button" onclick={() => (current.default.value = expression)}>{expression}</button>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      </section>
    {/if}
    {#if relation >= 0}
      <section transition:open>
        <h4>
          Foreign key
          <button type="button" class="ui-icon-button" aria-label={$t("tableDesign.remove")} onclick={() => onunlink(relation)}><Trash2 size={13} aria-hidden="true" /></button>
        </h4>
        {@render drawn(relation, column)}
      </section>
    {:else if options?.references.length}
      <!-- Sin una PRIMARY KEY o UNIQUE compatible no hay a donde apuntar. -->
      <section transition:open>
        <button type="button" class="adder" disabled={!current.name} onclick={async (event) => {
          const panel = event.currentTarget.closest("aside");
          draft.foreignKeys.push(emptyForeignKey(column, actions));
          await tick();
          panel?.querySelector<HTMLElement>("#designer-reference")?.focus();
        }}><Plus size={14} aria-hidden="true" />Foreign key</button>
      </section>
    {/if}
    <section>
      <h4>COMMENT</h4>
      <input class="input" aria-label="COMMENT" bind:value={current.comment} />
    </section>
    {#if options?.collate}
      <section transition:open>
        <h4>COLLATE</h4>
        <Select
          value={current.collation}
          options={[{ value: "", label: $t("tableDesign.fromTable") }, ...(design?.rules.collations ?? []).map((value) => ({ value, label: value }))]}
          label="COLLATE"
          wide
          compact
          onchange={(value) => (current.collation = value)}
        />
      </section>
    {/if}
    </fieldset>
  {:else if tab === "foreignKeys" && draft.foreignKeys[foreignKey]}
    <header><strong class="mono">{foreignKeyName(draft, draft.foreignKeys[foreignKey])}</strong></header>
    {#if draft.foreignKeys[foreignKey].locked}<p class="locked">{$t("tableDesign.locked")}</p>{/if}
    <fieldset disabled={draft.foreignKeys[foreignKey].locked}>
      <section>{@render drawn(foreignKey, null)}</section>
    </fieldset>
  {:else if tab === "indexes" && draft.indexes[index]}
    {@const item = draft.indexes[index]}
    <header>
      <strong class="mono">{item.name || $t("tableDesign.newIndex")}</strong>
      {#if item.unique}<span class="mono">UNIQUE</span>{/if}
    </header>
    {@render problems(problemsOf((problem) => problem.index === index))}
    {#if item.locked}<p class="locked">{$t("tableDesign.locked")}</p>{/if}
    <fieldset disabled={item.locked}>
    <section>
      <div class="flags">{@render flag("UNIQUE", item.unique, () => (item.unique = !item.unique), "designer-index-first")}</div>
    </section>
    <section>
      <h4>{$t("tableDesign.columns")}</h4>
      <div class="members">
        {#each draft.columns as member, position (member.id)}
          {#if member.name}
            {@const order = item.columns.indexOf(member.id)}
            <!-- El numero es el orden dentro del index. -->
            <button type="button" class="member" role="checkbox" aria-checked={order >= 0} disabled={order < 0 && design?.columns[position]?.index === false} onclick={() => toggleIndexColumn(draft, item, member.id)}>
              <i>{order >= 0 ? order + 1 : ""}</i>
              <span class="mono">{member.name}</span>
              <em class="mono">{member.dataType}</em>
            </button>
          {/if}
        {/each}
      </div>
    </section>
    <section>
      <h4>{$t("tableDesign.name")}</h4>
      <input class="input mono" aria-label={$t("tableDesign.name")} spellcheck="false" bind:value={item.name} />
    </section>
    </fieldset>
  {/if}
{/key}

<style>
  .mono {
    font-family: var(--font-mono);
  }

  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  fieldset:disabled {
    opacity: 0.55;
  }

  .locked {
    margin: 0;
    padding: var(--space-3) var(--space-4) 0;
    color: var(--text-secondary);
    font-size: 0.75rem;
  }

  header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-4);
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }

  header strong {
    overflow: hidden;
    font-size: 0.875rem;
    text-overflow: ellipsis;
  }

  header span {
    color: var(--accent);
    font-size: 0.75rem;
    white-space: nowrap;
  }

  section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
  }

  section + section,
  fieldset section + section {
    border-top: 1px solid var(--grid-line);
  }

  h4 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 1.25rem;
    margin: 0;
    color: var(--text-secondary);
    font: 600 0.6875rem var(--font-mono);
    letter-spacing: 0.02em;
  }

  .input {
    width: 100%;
    height: 1.875rem;
    box-sizing: border-box;
    padding: 0 var(--space-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-content);
    color: var(--text-primary);
    font-size: 0.75rem;
    outline: none;
  }

  .input:focus {
    border-color: var(--focus-ring);
    box-shadow: 0 0 0 1px var(--focus-ring);
  }

  button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 2px;
    border-radius: var(--radius-sm);
    background: var(--surface-content);
  }

  /* Dos por fila las acciones de una foreign key. */
  .choices.wide {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .choices button {
    flex: 1 0 auto;
    min-height: 1.625rem;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--text-secondary);
    font: 0.6875rem var(--font-mono);
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color var(--duration-fast),
      color var(--duration-fast);
  }

  .choices button:hover {
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .choices button[aria-checked="true"] {
    background: color-mix(in srgb, var(--accent) 24%, transparent);
    color: var(--text-primary);
    font-weight: 600;
  }

  .flags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .flag {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 1.75rem;
    padding: 0 var(--space-3);
    border: 1px solid var(--border);
    border-radius: 999px;
    background: none;
    color: var(--text-secondary);
    font: 0.6875rem var(--font-mono);
    cursor: pointer;
    transition:
      background-color var(--duration-fast),
      border-color var(--duration-fast);
  }

  .flag[aria-pressed="true"] {
    border-color: transparent;
    background: color-mix(in srgb, var(--accent) 24%, transparent);
    color: var(--text-primary);
    font-weight: 600;
  }

  .hints {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    margin-top: var(--space-2);
  }

  .hints button {
    padding: 2px var(--space-2);
    border: 0;
    border-radius: 4px;
    background: var(--surface-hover);
    color: var(--text-secondary);
    font: 0.6875rem var(--font-mono);
    cursor: pointer;
  }

  .hints button:hover {
    color: var(--accent);
  }

  .adder {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    min-height: 2rem;
    border: 1px dashed var(--control-border);
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.75rem;
    cursor: pointer;
  }

  .adder:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }

  .adder:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .relation {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-2);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--accent) 7%, transparent);
  }

  .end {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 14px minmax(0, 1fr);
    align-items: center;
    gap: var(--space-2);
    font-size: 0.75rem;
  }

  .end > span {
    overflow: hidden;
    padding-left: var(--space-2);
    text-overflow: ellipsis;
  }

  .end :global(svg) {
    color: var(--accent);
  }

  .rule {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .rule > span {
    color: var(--text-secondary);
    font: 600 0.6875rem var(--font-mono);
  }

  .members {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .member {
    display: grid;
    grid-template-columns: 1.25rem minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--space-2);
    min-height: 1.875rem;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-secondary);
    font-size: 0.75rem;
    text-align: left;
    cursor: pointer;
    transition: background-color var(--duration-fast);
  }

  .member:hover:not(:disabled) {
    background: var(--surface-hover);
  }

  .member:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .member i {
    display: grid;
    place-items: center;
    width: 1.125rem;
    height: 1.125rem;
    border: 1px solid var(--control-border);
    border-radius: 4px;
    font: 600 0.6875rem var(--font-mono);
  }

  .member em {
    color: var(--text-secondary);
    font-size: 0.6875rem;
    font-style: normal;
  }

  .member[aria-checked="true"] {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--text-primary);
  }

  .member[aria-checked="true"] i {
    border-color: transparent;
    background: var(--accent-solid);
    color: var(--text-on-accent);
  }

  .problem {
    display: flex;
    gap: var(--space-2);
    margin: 0;
    padding: var(--space-2) var(--space-4);
    background: color-mix(in srgb, var(--danger-solid) 17%, transparent);
    font-size: 0.75rem;
  }

  .problem :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--danger);
  }
</style>
