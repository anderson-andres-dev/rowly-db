// La forma de un reporte o una explicacion (schemaVersion 1). La describe
// services/report_schema.json, que tambien es la entrada de las herramientas del agente;
// validate.ts la comprueba. Aqui, los mismos tipos para TypeScript.

export const SCHEMA_VERSION = 1;

export type ParameterValue = string | null;

export interface MonthParameter {
  id: string;
  type: "month";
  label: string;
  value: string;
  from: string;
  to: string;
}

export interface ChoiceParameter {
  id: string;
  type: "choice";
  label: string;
  value?: string;
  options?: string[];
  optionsFrom?: { dataset: string; column: string };
}

export type Parameter = MonthParameter | ChoiceParameter;

export interface DatasetDefinition {
  id: string;
  sql: string;
}

export type Aggregate = "sum" | "average" | "count" | "max" | "min";

export interface Measure {
  dataset: string;
  value?: string;
  aggregate?: Aggregate;
  unit?: string;
}

export type NodeWidth = "third" | "half" | "twoThirds" | "full";

interface Base {
  id: string;
  label: string;
  // Bajo el titulo de la pieza, si hace falta para leerla.
  caption?: string;
  // Sin el, el de su tipo.
  width?: NodeWidth;
}

export interface MetricNode extends Base, Measure {
  type: "metric";
}
export interface FiguresNode extends Base {
  type: "figures";
  items: (Measure & { label: string })[];
}
export interface CategoryNode extends Base {
  type: "barList" | "stackedBar";
  dataset: string;
  category: string;
  value: string;
  unit?: string;
}
export interface LineChartNode extends Base {
  type: "lineChart";
  dataset: string;
  x: string;
  value: string;
  unit?: string;
  parameter?: string;
}
export const CHART_KINDS = [
  "line", "stepLine", "area", "stackedArea", "stream", "bar", "horizontalBar", "groupedBar",
  "stackedBars", "percentBars", "divergingBar", "lollipop", "pictogram", "polarBar", "combo", "pareto",
  "waterfall", "bullet", "slope", "bump", "gauge", "progressRings", "donut", "rose",
  "treemap", "sunburst", "tree", "funnel", "radar", "parallel", "scatter", "bubble",
  "pulse", "histogram", "boxplot", "errorRange", "candlestick", "heatmap", "calendar", "gantt",
  "sankey", "chord", "network", "routes", "pointMap", "choropleth",
] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

export const CHART_ROLES = [
  "x", "y", "category", "series", "value", "value2", "size", "source", "target", "parent",
  "open", "high", "low", "close", "start", "end", "goal", "geometry",
] as const;
export type ChartRole = (typeof CHART_ROLES)[number];

// Un grafico del catalogo (charts/catalog.ts): el agente dice cual y que
// columna hace cada papel; como se dibuja es de Rowly.
export interface ChartNode extends Base {
  type: "chart";
  kind: ChartKind;
  dataset: string;
  fields?: Partial<Record<ChartRole, string>>;
  columns?: string[];
  unit?: string;
  // Parametro de mes que cambia un clic, si `x` son meses.
  parameter?: string;
}
export type Evidence = "simulated" | "inferred";
export interface DrawingNode extends Base {
  type: "drawing";
  svg: string;
  alt: string;
  evidence?: Evidence;
  tabId?: string;
}

export const IDEA_ICONS = [
  "bag", "note", "coins", "check", "user", "users", "package", "truck", "calendar", "clock", "database", "table",
  "filter", "sum", "join", "sort", "search", "mail", "card", "building", "pin", "chart", "layers", "key",
] as const;
export type IdeaIcon = (typeof IDEA_ICONS)[number];

export interface IdeaStepsNode extends Base {
  type: "ideaSteps";
  title: string;
  evidence: Evidence;
  tabId?: string;
  steps: { label: string; icon: IdeaIcon }[];
}
export interface QueryStepsNode extends Base {
  type: "querySteps";
  tabId: string;
  steps: { label: string; code: string }[];
}

export type ReportNode = MetricNode | FiguresNode | CategoryNode | LineChartNode | ChartNode | DrawingNode;
export type ExplanationNode = IdeaStepsNode | QueryStepsNode | DrawingNode;
export type SurfaceNode = ReportNode | ExplanationNode;

export interface ReportDefinition {
  schemaVersion: typeof SCHEMA_VERSION;
  kind: "report";
  title: string;
  // De que trata, en una frase que vale para cualquier periodo.
  subtitle?: string;
  // La respuesta en una frase, y al pie lo que hay que saber para no leerla mal.
  finding?: string;
  notes?: string;
  // Cuando y con que valores se escribio la conclusion (surfaces.ts): con otros
  // no se muestra.
  written?: { at: string; values: Record<string, ParameterValue> };
  empty?: string;
  compare?: boolean;
  parameters: Parameter[];
  datasets: DatasetDefinition[];
  nodes: ReportNode[];
}

export interface ExplanationDefinition {
  schemaVersion: typeof SCHEMA_VERSION;
  kind: "explanation";
  title: string;
  nodes: ExplanationNode[];
}

export type SurfaceDefinition = ReportDefinition | ExplanationDefinition;

// Los datasets que alimentan un nodo.
export function datasetsOf(node: SurfaceNode): string[] {
  if (node.type === "figures") return [...new Set(node.items.map((item) => item.dataset))];
  return "dataset" in node ? [node.dataset] : [];
}
