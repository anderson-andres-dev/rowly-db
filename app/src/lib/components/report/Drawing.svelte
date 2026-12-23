<script lang="ts">
  import { t } from "$lib/i18n";
  import { DRAWING_COLORS, drawingMarkup } from "$lib/report/drawing";
  import type { DrawingNode } from "$lib/report/schema";
  import { editorPalette, shellPalette } from "$lib/theming/theme";

  // El dibujo del agente, en un marco sin permisos: ni scripts, ni red, ni
  // navegacion, ni acceso a la app. Es una imagen: no recibe clics ni foco.
  let { node }: { node: DrawingNode } = $props();

  const drawn = $derived(drawingMarkup(node.svg));
  const page = $derived.by(() => {
    // Los colores se leen del documento: cambian con el tema.
    void [$shellPalette, $editorPalette];
    if (!drawn) return "";
    const style = getComputedStyle(document.documentElement);
    const value = (name: string) => style.getPropertyValue(`--${name}`).replace(/[<>{};]/g, "");
    const colors = DRAWING_COLORS.map((name) => `--${name}:${value(name)}`).join(";");
    return (
      `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">` +
      `<style>:root{${colors}}html,body{margin:0;height:100%;overflow:hidden;background:transparent}` +
      `svg{display:block;width:100%;height:100%;font-family:${value("font-family")}}` +
      `@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style></head><body>${drawn.markup}</body></html>`
    );
  });
</script>

<span class="report-label">{node.label}</span>
{#if drawn}
  <div class="frame" role="img" aria-label={node.alt} style:aspect-ratio={`${drawn.width} / ${drawn.height}`} style:max-width={`${drawn.width}px`}>
    <iframe sandbox="" srcdoc={page} title={node.alt} tabindex="-1" aria-hidden="true" scrolling="no"></iframe>
  </div>
{:else}
  <p>{$t("report.brokenDrawing")}</p>
{/if}

<style>
  .frame {
    width: 100%;
    margin: 0 auto;
  }

  iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    background: transparent;
    color-scheme: normal;
    pointer-events: none;
  }

  p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }
</style>
