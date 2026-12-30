<script lang="ts">
  import { highlightSql } from "$lib/editor/highlight";
  import { t } from "$lib/i18n";

  // El SQL exacto de los cambios, resaltado y numerado, sin montar un editor.
  let { statements, failed = null }: {
    statements: readonly string[];
    // La sentencia que rechazo la base.
    failed?: number | null;
  } = $props();

  const KINDS: Record<string, string> = { DELETE: "delete", UPDATE: "update", INSERT: "insert" };

  // Se resalta linea por linea (no el texto entero y despues se corta): un
  // valor con saltos de linea dentro de un string no deja spans abiertos
  // entre dos <li>. La primera de cada sentencia lleva el punto de su tipo.
  const lines = $derived(
    statements.flatMap((statement, index) => [
      ...(index > 0 ? [{ html: "", statement: null, kind: "" }] : []),
      ...statement.split("\n").map((line, at) => ({
        html: highlightSql(line),
        statement: index,
        kind: at === 0 ? (KINDS[statement.trimStart().slice(0, 6).toUpperCase()] ?? "") : "",
      })),
    ]),
  );
</script>

<!-- Con foco, un SQL largo se recorre con el teclado. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="code" role="region" tabindex="0" aria-label={$t("results.changes.sql")}>
  <ol>
    {#each lines as line, index (index)}
      <li class={line.kind ? `start ${line.kind}` : undefined} class:failed={failed !== null && line.statement === failed}>
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        <span class="line-code selectable">{@html line.html || " "}</span>
      </li>
    {/each}
  </ol>
</div>

<style>
  .code {
    overflow: auto;
    background: var(--surface-content);
    font-family: var(--font-mono);
    font-size: 0.8125rem;
    line-height: 1.6;
  }

  .code:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .code li.start::after {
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

  ol {
    margin: 0;
    padding: var(--space-2) 0;
    list-style: none;
    counter-reset: line;
  }

  .code li {
    position: relative;
    display: flex;
    counter-increment: line;
  }

  .code li.start::after {
    position: absolute;
    top: calc(0.8em - 3px);
    left: 0.625rem;
  }

  .code li::before {
    content: counter(line);
    flex-shrink: 0;
    width: 3.25rem;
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
  .code li.failed {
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

  @media (prefers-reduced-motion: reduce) {
    li.failed {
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
</style>
