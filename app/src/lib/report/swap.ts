// Con que otros graficos se pueden dibujar los mismos datos. El usuario elige
// uno en la pieza: no se consulta nada ni interviene el agente.
import { CATALOG } from "./charts/catalog";
import { column, dateOf, monthOf, numeric, type Dataset } from "./data";
import { widthOf } from "./layout";
import type { ChartKind, ChartNode, ReportNode } from "./schema";

// Los que se ofrecen, con su nombre en i18n (charts.kind.*).
const FORMS = [
  "barList", "stackedBar", "line", "stepLine", "area", "stackedArea", "stream", "bar", "horizontalBar", "groupedBar", "stackedBars", "percentBars",
  "lollipop", "pictogram", "polarBar", "combo", "pareto", "donut", "rose", "treemap", "funnel", "calendar",
] as const satisfies readonly (ChartKind | "barList" | "stackedBar")[];
export type Form = (typeof FORMS)[number];

// Los datos de una pieza, sin la forma con que se dibujan.
interface Reading {
  // Lo que va en el eje o lo que se nombra.
  by: string;
  value?: string;
  series?: string;
  columns?: string[];
  ordered: boolean;
}

const PARTS: Form[] = ["donut", "stackedBar", "treemap", "pareto"];
const RANKING: Form[] = ["barList", "horizontalBar", "bar", "lollipop"];
const OVER_TIME: Form[] = ["line", "area", "bar", "stepLine"];
const SPLIT: Form[] = ["stackedBars", "stackedArea", "percentBars"];

export function formOf(node: ReportNode): Form | null {
  const form = node.type === "chart" ? node.kind : node.type === "lineChart" ? "line" : node.type;
  return (FORMS as readonly string[]).includes(form) ? (form as Form) : null;
}

function readingOf(node: ReportNode): Reading | null {
  if (node.type === "barList" || node.type === "stackedBar") return { by: node.category, value: node.value, ordered: false };
  if (node.type === "lineChart") return { by: node.x, value: node.value, ordered: true };
  if (node.type !== "chart") return null;
  const { x, category, value, value2, series, ...rest } = node.fields ?? {};
  const by = x ?? category;
  // Con otros papeles (meta, origen, jerarquia) la forma es parte del dato.
  if (!by || (x && category) || Object.keys(rest).length > 0) return null;
  const ordered = x !== undefined;
  if (node.columns?.length) return { by, columns: node.columns, ordered };
  if (!value) return null;
  return value2 ? { by, columns: [value, value2], ordered } : { by, value, ...(series ? { series } : {}), ordered };
}

export function formsFor(node: ReportNode, data: Dataset | undefined): Form[] {
  const reading = readingOf(node);
  const current = formOf(node);
  if (!reading || !current || !data || data.rows.length === 0) return [];
  const at = column(data, reading.by);
  const names = data.rows.map((row) => row[at]).filter((name): name is string => name !== null);
  const time = names.length > 0 && names.every((name) => monthOf(name) !== null || dateOf(name) !== null);
  const values = (reading.columns ?? [reading.value!]).map((name) => column(data, name));
  const signed = data.rows.some((row) => values.some((index) => (numeric(row[index]) ?? 0) < 0));
  const many = !!reading.series || (reading.columns?.length ?? 0) > 1;
  const count = new Set(names).size;

  let forms: Form[];
  if (many) {
    // Una linea entre nombres sueltos sugiere un orden que no hay.
    forms = [...(time || reading.ordered ? (["line"] as Form[]) : []), "groupedBar", ...(signed ? [] : SPLIT.filter((form) => time || reading.ordered || form !== "stackedArea"))];
    if (!time) forms.push("horizontalBar");
    if (reading.columns?.length === 2 && reading.ordered) forms.push("combo");
  } else if (time || reading.ordered) {
    forms = [...OVER_TIME, ...(time && count >= 20 && names.every((name) => dateOf(name) !== null) ? (["calendar"] as Form[]) : [])];
    if (!time) forms.push("horizontalBar", ...(signed ? [] : (["donut"] as Form[])));
  } else {
    forms = [...RANKING, ...(signed ? [] : PARTS.filter((form) => form !== "treemap" || count >= 4))];
  }
  const all = forms.includes(current) ? forms : [current, ...forms];
  return all.length > 1 ? all : [];
}

// La misma pieza con otra forma: conserva su nombre, su lugar y su ancho.
export function redrawn(node: ReportNode, form: Form): ReportNode {
  const reading = readingOf(node)!;
  const { id, label, caption } = node;
  const base = { id, label, ...(caption ? { caption } : {}), width: widthOf(node) };
  const unit = "unit" in node && node.unit ? { unit: node.unit } : {};
  const dataset = "dataset" in node ? node.dataset : "";
  if (form === "barList" || form === "stackedBar") return { ...base, type: form, dataset, category: reading.by, value: reading.value!, ...unit };
  const spec = CATALOG[form];
  const role = spec.needs.includes("x") ? "x" : "category";
  const parameter = "parameter" in node && node.parameter && spec.months ? { parameter: node.parameter } : {};
  const chart: ChartNode = { ...base, type: "chart", kind: form, dataset, fields: { [role]: reading.by }, ...unit, ...parameter };
  if (form === "combo") chart.fields = { x: reading.by, value: reading.columns![0], value2: reading.columns![1] };
  else if (reading.columns) chart.columns = reading.columns;
  else chart.fields = { ...chart.fields, value: reading.value!, ...(reading.series ? { series: reading.series } : {}) };
  return chart;
}
