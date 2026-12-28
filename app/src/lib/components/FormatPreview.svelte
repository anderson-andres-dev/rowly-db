<script lang="ts">
  import { tryFormatSqlBlock } from "$lib/editor/formatter";
  import { highlightSql } from "$lib/editor/highlight";
  import { standardSql } from "$lib/engines";
  import { t } from "$lib/i18n";
  import { editorSettings } from "$lib/stores/editorSettings";

  // Lo que hace cada ajuste de formato, con el formateador real: una consulta
  // corta que cabe o no en el ancho y otra con alias, JOIN y condiciones.
  const SAMPLES = [
    "select id, name from customers where active = 1",
    "select c.name as customer, o.total as amount from customers c join orders o on o.customer_id = c.id where c.active = 1 and o.total > 100",
  ];

  let text = $state("");

  $effect(() => {
    const { formatterLineWidth, formatterAlignColumns, indentStyle, indentSize, autoUppercaseKeywords } = $editorSettings;
    let stale = false;
    void Promise.all(
      SAMPLES.map((sql) =>
        tryFormatSqlBlock(sql, standardSql, formatterLineWidth, formatterAlignColumns, indentStyle, indentSize, autoUppercaseKeywords),
      ),
    ).then((results) => {
      if (!stale) text = results.map((result, index) => (result.ok ? result.text : SAMPLES[index])).join("\n\n");
    });
    return () => (stale = true);
  });
</script>

<figure class="preview" aria-label={$t("settings.editor.preview")}>
  <!-- La regla marca el ancho elegido, en las mismas letras. -->
  <div class="sheet" style:--width={$editorSettings.formatterLineWidth} style:tab-size={$editorSettings.indentSize}>
    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
    <pre>{@html highlightSql(text)}</pre>
  </div>
</figure>

<style>
  /* Alto fijo: las filas de abajo no se mueven al probar un ajuste. */
  .preview {
    height: 12.5rem;
    margin: 0 0 var(--space-3);
    overflow: auto;
    border-radius: var(--radius-md);
    background: var(--surface-content);
  }

  .sheet {
    position: relative;
    width: max-content;
    min-width: 100%;
    min-height: 100%;
    padding: var(--space-3) var(--space-4);
    box-sizing: border-box;
    overflow: hidden;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    line-height: 1.6;
  }

  .sheet::after {
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(var(--space-4) + var(--width) * 1ch);
    width: 1px;
    background: color-mix(in srgb, var(--accent) 45%, transparent);
    content: "";
  }

  pre {
    margin: 0;
    color: var(--text-primary);
    font: inherit;
  }

  pre :global(.s-kw) {
    color: var(--syntax-keyword, var(--text-primary));
  }

  pre :global(.s-str) {
    color: var(--syntax-string, var(--text-primary));
  }

  pre :global(.s-num) {
    color: var(--syntax-number, var(--text-primary));
  }
</style>
