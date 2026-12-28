// Un reporte como documento: HTML estatico, sin scripts, sin red y con su
// propia hoja de estilos. Lo mismo se guarda en un archivo y se imprime.
//
// Todo texto se escapa y todo dibujo va como imagen, donde nada se ejecuta ni
// se carga. Los colores son siempre los claros: es papel.
import type { translate } from "$lib/i18n";
import { highlightSql } from "$lib/editor/highlight";
import { chartPalettes, palettes, type EditorPalette, type ShellPalette } from "$lib/theming/palettes";
// Se importa solo al exportar: ECharts sigue fuera del arranque.
import { drawChart } from "./charts/render";
import { chartHeight, defaultWidth } from "./charts/catalog";
import { reportTones } from "./tones";
import { describeChart } from "./charts/describe";
import { measure, partsOf, points, ranking, topOf } from "./data";
import { DRAWING_COLORS, drawingMarkup } from "./drawing";
import { layout } from "./layout";
import { formatNumber, labelUnit, rowsLabel, valueUnit, variation } from "./labels";
import { monthName, shiftMonth } from "./periods";
import type { CategoryNode, ChartNode, FiguresNode, IdeaIcon, LineChartNode, MetricNode, SurfaceNode } from "./schema";
import { comparing, findingOf, isEmpty, isSaved, monthParameter, previousOf, type Surface } from "./surfaces";

export interface ExportContext {
  locale: string;
  t: typeof translate;
  // El nombre que el usuario le puso a la conexion: ni host ni usuario.
  connection: string;
  // El dibujo de un paso, del catalogo de la app.
  icon: (name: IdeaIcon) => string;
  // El grafico como SVG (chart.ts), si el reporte lleva alguno.
  chart: typeof import("./chart").drawLineChart | null;
}

export interface Page {
  title: string;
  style: string;
  body: string;
}

const PAPER: { shell: ShellPalette; editor: EditorPalette } = palettes.rowly.light!;
// El ancho de la hoja sin sus margenes.
const SHEET = 936;
const GUTTER = 32;
const FONT = "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif";
const [CHART_WIDTH, CHART_HEIGHT] = [960, 220];
const STEP_COLORS = [PAPER.editor.function, PAPER.editor.keyword, PAPER.editor.string, PAPER.shell.accent, PAPER.editor.number];

const COLORS: Record<(typeof DRAWING_COLORS)[number], string> = {
  "text-primary": PAPER.shell.textPrimary,
  "text-secondary": PAPER.shell.textSecondary,
  accent: PAPER.shell.accent,
  success: PAPER.shell.success,
  warning: PAPER.shell.warning,
  danger: PAPER.shell.danger,
  "surface-content": "#ffffff",
  "control-border": PAPER.shell.controlBorder,
  "syntax-key": PAPER.editor.function,
  "syntax-string": PAPER.editor.string,
  "syntax-number": PAPER.editor.number,
  "syntax-keyword": PAPER.editor.keyword,
};

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const image = (svg: string, alt: string, width: number) =>
  `<img alt="${escapeHtml(alt)}" style="max-width:${width}px" src="data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27")}">`;

const label = (text: string) => `<h2 class="small">${escapeHtml(text)}</h2>`;
const heading = (text: string, caption?: string) => `<h2>${escapeHtml(text)}</h2>${caption ? `<p class="caption">${escapeHtml(caption)}</p>` : ""}`;
const width = (share: number) => `style="width:${(Math.max(0, Math.min(1, share)) * 100).toFixed(1)}%"`;

function metric(node: MetricNode, surface: Surface, { t, locale }: ExportContext): string {
  const [data, previous] = [surface.data[node.dataset], surface.previous[node.dataset]];
  const value = measure(data, node);
  const month = monthParameter(surface.definition);
  const change = month && comparing(surface) && previous && !data.truncated && !previous.truncated ? variation(value, measure(previous, node), node.unit, surface.values[month.id]!, t, locale) : null;
  return (
    label(labelUnit(rowsLabel(node.label, data, t, locale), node.unit)) +
    `<p class="hero">${value === null ? "–" : escapeHtml(valueUnit(formatNumber(value, locale), node.unit))}</p>` +
    (change === null ? "" : `<p class="delta${change.tone === "up" ? "" : ` ${change.tone}`}">${escapeHtml(change.text)}</p>`)
  );
}

function figures(node: FiguresNode, surface: Surface, { t, locale }: ExportContext): string {
  const items = node.items.map((item) => {
    const value = measure(surface.data[item.dataset], item);
    const name = labelUnit(rowsLabel(item.label, surface.data[item.dataset], t, locale), item.unit);
    const [data, previous] = [surface.data[item.dataset], surface.previous[item.dataset]];
    const month = monthParameter(surface.definition);
    const change = month && comparing(surface) && previous && !data.truncated && !previous.truncated ? variation(value, measure(previous, item), item.unit, surface.values[month.id]!, t, locale) : null;
    return (
      `<div><dt>${escapeHtml(name)}</dt><dd>${value === null ? "–" : escapeHtml(valueUnit(formatNumber(value, locale), item.unit))}</dd>` +
      `${change === null ? "" : `<dd class="change">${escapeHtml(change.text)}</dd>`}</div>`
    );
  });
  return `<dl class="figures" style="--columns:${Math.min(4, items.length)}">${items.join("")}</dl>`;
}

// Con el mes anterior escrito: en papel la marca no tiene ayuda al pasar.
function rank(node: CategoryNode, surface: Surface, { t, locale }: ExportContext): string {
  const { all, old, share } = ranking(surface.data[node.dataset], previousOf(surface, node.dataset), node);
  const month = monthParameter(surface.definition);
  const before = month && surface.values[month.id] ? monthName(shiftMonth(surface.values[month.id]!, -1), locale, "short") : "";
  const shown = all.map(({ value }) => value);
  const row = (item: (typeof all)[number]) => {
    const last = old?.get(item.name) ?? 0;
    return (
      `<li><span>${escapeHtml(item.name?.trim() || t("report.noName"))}</span>` +
      `<b>${old ? `<small>${escapeHtml(`${before} ${formatNumber(last, locale, shown)}`)}</small> ` : ""}${escapeHtml(formatNumber(item.value, locale, shown))}</b>` +
      `<i><u ${width(share(item.value))}></u>${last > 0 ? `<s style="left:${(share(last) * 100).toFixed(1)}%"></s>` : ""}</i></li>`
    );
  };
  const top = topOf(all);
  const rest = all.slice(top.length);
  return (
    `<ol class="rank">${top.map(row).join("")}</ol>` +
    (rest.length === 0
      ? ""
      : `<details><summary>${escapeHtml(t("report.more", { count: formatNumber(rest.length, locale) }))}</summary><ol class="rank">${rest.map(row).join("")}</ol></details>`)
  );
}

function parts(node: CategoryNode, surface: Surface, { t, locale }: ExportContext): string {
  const shown = partsOf(surface.data[node.dataset], node);
  const name = (item: (typeof shown)[number]) => (item.rest ? t("report.others") : item.name?.trim() || t("report.noName"));
  return (
    `<div class="stack">${shown.map((item) => `<i style="flex:${item.value / shown[0].value};opacity:${item.opacity}"></i>`).join("")}</div>` +
    `<ul class="legend">${shown.map((item) => `<li><i style="opacity:${item.opacity}"></i><span>${escapeHtml(name(item))}</span><b>${escapeHtml(formatNumber(item.value, locale))}</b></li>`).join("")}</ul>`
  );
}

function trend(node: LineChartNode, surface: Surface, { locale, chart }: ExportContext): string {
  const series = points(surface.data[node.dataset], node).slice(-500);
  const years = new Set(series.map((point) => point.month?.slice(0, 4))).size > 1;
  const name = (point: (typeof series)[number], style: "short" | "long") => (point.month ? monthName(point.month, locale, style, years) : point.x);
  const at = node.parameter ? series.findIndex((point) => point.month === surface.values[node.parameter!]) : -1;
  const svg = chart!(
    {
      points: series.map((point) => ({ label: name(point, "short"), value: point.value })),
      marked: at === -1 ? null : at,
      pickable: false,
      palette: { ...PAPER.shell, surfaceContent: "#ffffff" },
      font: FONT,
      format: (value) => formatNumber(value, locale),
    },
    CHART_WIDTH,
    CHART_HEIGHT,
  );
  const spoken = series.slice(0, 36).map((point) => `${name(point, "long")} ${point.value === null ? "–" : formatNumber(point.value, locale)}`);
  return image(svg, spoken.join(", "), CHART_WIDTH);
}

function chartPiece(node: ChartNode, surface: Surface, { locale, t }: ExportContext, span: number): string {
  const data = surface.data[node.dataset];
  const room = Math.round((SHEET - GUTTER * 11 / 12) * (span / 12));
  const height = chartHeight(node.kind, data, node);
  const drawn = drawChart(
    {
      node,
      data,
      palette: { ...PAPER.shell, surfaceContent: "#ffffff" },
      colors: chartPalettes.rowly.light!,
      tones: reportTones(surface, t, locale),
      font: FONT,
      locale,
      t,
      month: node.parameter ? surface.values[node.parameter] : null,
      pickable: false,
      still: true,
    },
    room,
    height,
  );
  if ("note" in drawn) return `<p>${escapeHtml(t(`charts.${drawn.note}`))}</p>`;
  const picture = image(drawn.svg, describeChart(node, data, node.label, locale), room);
  if (!drawn.shown) return picture;
  const [shown, total] = drawn.shown.map((count) => formatNumber(count, locale));
  return `${picture}<p>${escapeHtml(t("charts.shown", { shown, total }))}</p>`;
}

// Quieto: una imagen no espera a que termine una animacion para imprimirse.
function drawing(svg: string, alt: string, t: ExportContext["t"]): string {
  const drawn = drawingMarkup(svg);
  if (!drawn) return `<p>${escapeHtml(t("report.brokenDrawing"))}</p>`;
  const still = drawn.markup
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/var\(--([\w-]+)\)/g, (whole, name: keyof typeof COLORS) => COLORS[name] ?? whole)
    // Como imagen necesita su espacio de nombres, y su tamaño una sola vez.
    .replace(/^<svg\b[^>]*>/, (root) =>
      root
        .replace(/\s(?:xmlns|width|height|font-family)="[^"]*"/g, "")
        .replace("<svg", `<svg xmlns="http://www.w3.org/2000/svg" width="${drawn.width}" height="${drawn.height}" font-family="${escapeHtml(FONT)}"`),
    );
  return image(still, alt, drawn.width);
}

function piece(node: SurfaceNode, surface: Surface, context: ExportContext, span = 12): string {
  const { t, locale } = context;
  switch (node.type) {
    case "metric":
      return metric(node, surface, context);
    case "figures":
      return figures(node, surface, context);
    case "chart":
    case "barList":
    case "stackedBar":
    case "lineChart":
      return (
        heading(labelUnit(rowsLabel(node.label, surface.data[node.dataset], t, locale), node.unit), node.caption) +
        (node.type === "chart"
          ? chartPiece(node, surface, context, span)
          : node.type === "lineChart"
            ? trend(node, surface, context)
            : node.type === "barList"
              ? rank(node, surface, context)
              : parts(node, surface, context))
      );
    case "drawing":
      return drawing(node.svg, node.alt, t);
    case "ideaSteps":
      return (
        `<p class="idea">${escapeHtml(node.title)}</p><ol class="steps">` +
        node.steps.map((step, index) => `<li style="color:${STEP_COLORS[index]}">${context.icon(step.icon)}<b>${index + 1}. ${escapeHtml(step.label)}</b></li>`).join("") +
        `</ol>`
      );
    case "querySteps":
      return `<dl class="query">${node.steps.map((step) => `<div><dt>${escapeHtml(step.label)}</dt><dd>${highlightSql(step.code)}</dd></div>`).join("")}</dl>`;
  }
}

// De donde sale una explicacion: del SQL, deducido o simulado.
function provenance(node: SurfaceNode, surface: Surface, t: ExportContext["t"]): string {
  const text =
    node.type === "querySteps"
      ? t("report.fromSql", { title: surface.sources[node.id]?.title ?? "" })
      : "evidence" in node && node.evidence
        ? t(node.evidence === "simulated" ? "report.simulated" : "report.inferred")
        : "";
  return text ? `<p class="note">${escapeHtml(text)}</p>` : "";
}

const { shell, editor } = PAPER;
const STYLE = `
.page{box-sizing:border-box;max-width:1000px;margin:0 auto;padding:40px 32px;background:#fff;color:${shell.textPrimary};font:14px/1.45 ${FONT}}
.page *{box-sizing:border-box}
.page h1,.page h2,.page p,.page dl,.page dd,.page ol,.page ul{margin:0;padding:0;list-style:none}
.page h1{font-size:22px;font-weight:600;overflow-wrap:anywhere}
.page h2{margin-bottom:12px;font-size:15px;font-weight:600;overflow-wrap:anywhere}
.page h2.small{margin-bottom:4px;color:${shell.textSecondary};font-size:12px;font-weight:400}
.page .caption{margin:-10px 0 12px;color:${shell.textSecondary};font-size:13px}
.page header{margin-bottom:28px}
.page header p,.note,footer{color:${shell.textSecondary};font-size:12px}
.page header p{margin-top:4px}
.page header .subtitle{font-size:14px}
.page .notes{margin-bottom:12px;color:${shell.textSecondary};font-size:12px}
.page section{margin-bottom:28px;break-inside:avoid}
.lead{display:flex;flex-wrap:wrap;align-items:flex-end;gap:0 56px}
.hero{font-size:44px;font-weight:600;letter-spacing:-.04em;line-height:1.1;font-variant-numeric:tabular-nums}
.delta{color:${shell.success};font-size:12px;font-weight:600}
.delta.down{color:${shell.danger}}
.delta.same{color:inherit}
.lead section:has(.figures){flex:1 1 340px}
.figures{display:grid;grid-template-columns:repeat(var(--columns),minmax(0,1fr));gap:16px 24px}
.figures dt{color:${shell.textSecondary};font-size:12px}
.finding{margin-top:12px!important;color:${shell.textPrimary}!important;font-size:16px!important;font-weight:500;line-height:1.5}
.figures dd{font-size:24px;font-weight:600;font-variant-numeric:tabular-nums}
.figures .change{color:${shell.textSecondary};font-size:12px;font-weight:400}
.grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:0 ${GUTTER}px}
.rank li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 16px;margin-bottom:10px;break-inside:avoid}
.rank span,.legend span{overflow-wrap:anywhere}
.rank b,.legend b{font-weight:400;font-variant-numeric:tabular-nums}
.rank small{margin-right:8px;color:${shell.textSecondary};font-size:12px}
.rank i{position:relative;grid-column:1/-1;height:6px;border-radius:3px;background:${shell.gridLine}}
.rank u{display:block;height:100%;border-radius:3px;background:${shell.accent}}
.rank s{position:absolute;top:-2px;bottom:-2px;width:2px;background:${shell.textPrimary}}
.page summary{margin-bottom:10px;color:${shell.textSecondary};font-size:12px;cursor:pointer}
.stack{display:flex;gap:2px;height:12px;margin-bottom:12px;overflow:hidden;border-radius:6px}
.stack i,.legend i{background:${shell.accent}}
.legend li{display:grid;grid-template-columns:8px minmax(0,1fr) auto;align-items:center;gap:10px;margin-bottom:6px}
.legend i{width:8px;height:8px;border-radius:2px}
.page img{display:block;width:100%;height:auto;margin:0 auto}
.idea{margin-bottom:28px!important;font-size:20px;font-weight:600;text-align:center}
.steps{display:flex;flex-wrap:wrap;justify-content:center;gap:24px}
.steps li{display:flex;width:128px;flex-direction:column;align-items:center;gap:12px;text-align:center}
.steps b{color:${shell.textPrimary};font-size:13px;font-weight:600}
.query div{display:grid;grid-template-columns:140px minmax(0,1fr);gap:16px;padding:8px 0;break-inside:avoid}
.query dt{font-weight:600;overflow-wrap:anywhere}
.query dd{font-family:ui-monospace,'JetBrains Mono',Consolas,monospace;font-size:13px;overflow-wrap:anywhere;white-space:pre-wrap}
.s-kw{color:${editor.keyword}}.s-str{color:${editor.string}}.s-num{color:${editor.number}}.s-com{color:${editor.comment}}
.note{margin-top:16px!important;text-align:center}
@media (max-width:640px){.figures{grid-template-columns:repeat(2,minmax(0,1fr))}.grid{display:block}.page{padding:24px 16px}}
@media print{.page summary{list-style:none}.page{max-width:none;padding:0;print-color-adjust:exact;-webkit-print-color-adjust:exact}}
`;

export function reportPage(surface: Surface, context: ExportContext): Page {
  const { definition } = surface;
  const { t, locale } = context;
  const section = (node: SurfaceNode, span?: number) =>
    `<section${span === undefined ? "" : ` style="grid-column:span ${span}"`}>${piece(node, surface, context, span)}${provenance(node, surface, t)}</section>`;
  let body = "";
  if (isEmpty(surface)) body = `<p>${escapeHtml((definition.kind === "report" && definition.empty) || t("report.empty"))}</p>`;
  else if (definition.kind === "explanation") body = definition.nodes.map((node) => section(node)).join("");
  else {
    const top = definition.nodes.filter((node) => node.type === "metric" || node.type === "figures");
    if (top.length > 0) body += `<div class="lead">${top.map((node) => section(node)).join("")}</div>`;
    // La misma reticula que en pantalla.
    body += `<div class="grid">${layout(definition.nodes).map(({ node, span }) => section(node!, span)).join("")}</div>`;
  }
  const finding = isEmpty(surface) ? null : findingOf(surface);
  const since = finding?.since ? `${t("report.since", { date: new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(finding.since) })} ` : "";
  const notes = definition.kind === "report" && definition.notes ? `<p class="notes">${escapeHtml(definition.notes)}</p>` : "";
  const subtitle = definition.kind === "report" && definition.subtitle ? `<p class="subtitle">${escapeHtml(definition.subtitle)}</p>` : "";
  const said = finding ? `<p class="finding">${escapeHtml(since + finding.text)}</p>` : "";
  // Fuera de la app el año no se sobreentiende.
  const chosen = (definition.kind === "report" ? definition.parameters : []).flatMap((item) => {
    const value = surface.values[item.id];
    return value ? [item.type === "month" ? monthName(value, locale, "long", true) : value] : [];
  });
  const read = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(surface.at ?? Date.now());
  const facts = [context.connection, read, ...(surface.saved && isSaved(surface) ? [t("report.version", { version: surface.saved.version })] : [])];
  return {
    title: definition.title,
    style: STYLE,
    body:
      `<div class="page"><header><h1>${escapeHtml(definition.title)}</h1>${subtitle}${chosen.length > 0 ? `<p>${escapeHtml(chosen.join(", "))}</p>` : ""}${said}</header>` +
      `<main>${body}</main>${notes}<footer>${escapeHtml(facts.join(", "))}</footer></div>`,
  };
}

// El archivo. Su CSP es la ultima defensa: aunque algo se colara, no hay
// scripts ni red.
export function htmlDocument({ title, style, body }: Page, locale: string): string {
  return (
    `<!doctype html>\n<html lang="${escapeHtml(locale)}"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">` +
    `<meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light">` +
    `<title>${escapeHtml(title)}</title><style>body{margin:0;background:#fff}${style}</style></head><body>${body}</body></html>\n`
  );
}

// Imprime con el dialogo del sistema, que tambien guarda como PDF. La hoja
// vive aparte del resto de la app y solo existe para el papel (print.css).
export async function printPage({ title, style, body }: Page): Promise<void> {
  document.querySelector(".print-sheet")?.remove();
  const sheet = document.createElement("div");
  sheet.className = "print-sheet";
  const root = sheet.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>${style}</style>${body}`;
  document.body.append(sheet);
  await Promise.all([...root.querySelectorAll("img")].map((item) => item.decode().catch(() => {})));
  // El nombre que propone el dialogo para el PDF.
  const before = document.title;
  const clean = () => {
    window.removeEventListener("afterprint", clean);
    document.title = before;
    sheet.remove();
  };
  document.title = title;
  window.addEventListener("afterprint", clean);
  try {
    // En macOS lo abre Tauri, que contesta despues y puede fallar.
    await (window.print() as void | Promise<void>);
  } catch (error) {
    clean();
    throw error;
  }
}
