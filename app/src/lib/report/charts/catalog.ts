// La ficha de cada grafico: la leen la guia del agente, el validador y quien
// coloca las piezas. No importa echarts: entra en el arranque.
import { column, dateOf, monthOf, type Dataset } from "../data";
import type { ChartKind, ChartNode, ChartRole, NodeWidth } from "../schema";

export interface ChartSpec {
  // Que pregunta responde, para el agente.
  answers: string;
  needs: ChartRole[];
  takes: ChartRole[];
  // Admite `columns` en lugar de `value` (y de `series`).
  columns?: { min: number; max: number; required?: boolean };
  // `x` puede ser un mes que un clic elige.
  months?: boolean;
  limit: string;
  avoid: string;
  width: NodeWidth;
  // Alto base; chartHeight lo ajusta a las filas.
  height: number;
}

const SERIES = "6 series, the rest become Others";

const series = (answers: string, needs: ChartRole[], extra: Partial<ChartSpec> & Pick<ChartSpec, "avoid">): ChartSpec => ({
  answers,
  needs,
  takes: ["series"],
  columns: { min: 1, max: 8 },
  months: true,
  limit: `${SERIES}; last 120 points`,
  width: "full",
  height: 300,
  ...extra,
});

// Las barras que caben en un ranking, desplazandose.
export const MAX_BARS = 40;

export const CATALOG: Record<ChartKind, ChartSpec> = {
  line: series("How does a value move over time?", ["x", "value"], { avoid: "unordered categories" }),
  stepLine: series("When did a value that holds until it changes (price, stock, status) jump?", ["x", "value"], { avoid: "continuous measures", width: "twoThirds" }),
  area: series("How much volume accumulated over time?", ["x", "value"], { avoid: "more than 2 series", limit: `${SERIES}; best with 1`, width: "twoThirds" }),
  stackedArea: series("How do the parts of a total change over time?", ["x", "value"], { avoid: "negative values, or comparing single parts" }),
  stream: series("Which themes rise and fade over time?", ["x", "value"], { avoid: "reading exact values", columns: { min: 2, max: 8 }, height: 300 }),
  bar: series("How much in each period or ordered group?", ["x", "value"], { avoid: "long names (horizontalBar)", limit: `${SERIES}; last 48 bars`, width: "twoThirds" }),
  horizontalBar: { answers: "Which are the biggest? A ranking with long names.", needs: ["category", "value"], takes: ["series"], columns: { min: 1, max: 8 }, limit: `the ${MAX_BARS} largest; ${SERIES}`, avoid: "time on the categories", width: "half", height: 240 },
  groupedBar: series("How do a few series compare side by side in each group?", ["x", "value"], { avoid: "more than 4 series or 12 groups", columns: { min: 2, max: 8 }, width: "twoThirds" }),
  stackedBars: series("Total per group and what makes it up.", ["x", "value"], { avoid: "negative values", columns: { min: 2, max: 8 }, width: "twoThirds" }),
  percentBars: series("How does the mix (share of 100%) change between groups?", ["x", "value"], { avoid: "when totals matter", columns: { min: 2, max: 8 }, width: "twoThirds" }),
  divergingBar: { answers: "Who is above and who below zero, or two opposing sides (late vs early).", needs: ["category", "value"], takes: ["value2"], limit: "20 categories (the 10 at each end); value2 is drawn to the left as the opposite side", avoid: "all values with the same sign and no value2", width: "half", height: 300 },
  lollipop: { answers: "A clean ranking of many items with one value.", needs: ["category", "value"], takes: [], limit: "top 20, the rest Others", avoid: "parts of a total", width: "half", height: 240 },
  pictogram: { answers: "Counts of a few things, felt as units.", needs: ["category", "value"], takes: [], limit: "6 categories", avoid: "money, rates or large precise numbers", width: "half", height: 240 },
  polarBar: { answers: "Cyclic groups around a circle: hours, weekdays.", needs: ["category", "value"], takes: [], limit: "24 categories in row order", avoid: "rankings", width: "half", height: 300 },
  combo: { answers: "A value as bars against a second one in the same unit as a line (actual vs plan).", needs: ["x", "value", "value2"], takes: [], months: true, limit: "48 points; both share one axis", avoid: "different units", width: "full", height: 300 },
  pareto: { answers: "Which few causes make most of the total?", needs: ["category", "value"], takes: [], limit: "top 12, the rest Others; drawn as % of total", avoid: "negative values", width: "twoThirds", height: 300 },
  waterfall: { answers: "What added and subtracted to reach the result?", needs: ["x", "value"], takes: [], limit: "16 steps in row order, the rest Others; signed values; Rowly adds the total", avoid: "unordered rankings", width: "twoThirds", height: 300 },
  bullet: { answers: "Is each item meeting its goal?", needs: ["category", "value", "goal"], takes: [], limit: "10 items", avoid: "no real goal", width: "half", height: 240 },
  slope: { answers: "What changed between two moments, item by item?", needs: ["category", "value", "value2"], takes: [], limit: "10 items; value is before, value2 after, their column names label the ends", avoid: "more than two moments", width: "half", height: 300 },
  bump: { answers: "How did the ranking positions change over time?", needs: ["x", "series", "value"], takes: [], limit: "6 series; rank is computed from value", avoid: "when the amounts matter", width: "twoThirds", height: 300 },
  gauge: { answers: "How far is one number from its goal?", needs: ["value"], takes: ["goal"], limit: "one row; without goal, value is a 0 to 100 percentage", avoid: "several items", width: "third", height: 240 },
  progressRings: { answers: "Completion of up to four things.", needs: ["category", "value"], takes: ["goal"], limit: "4 items; without goal, value is a 0 to 100 percentage", avoid: "more than 4", width: "third", height: 240 },
  donut: { answers: "Which part of a total is each of a few categories?", needs: ["category", "value"], takes: [], limit: "6 parts, the rest Others", avoid: "similar values, or more than 6 parts", width: "third", height: 300 },
  rose: { answers: "A few categories whose sizes differ a lot, cyclic or not.", needs: ["category", "value"], takes: [], limit: "6 parts, the rest Others", avoid: "similar values", width: "third", height: 300 },
  treemap: { answers: "Where is the weight, among many items or groups?", needs: ["category", "value"], takes: ["parent"], limit: "40 items; parent groups them", avoid: "negative values, fewer than 4 items", width: "half", height: 300 },
  sunburst: { answers: "How does a total split across a hierarchy?", needs: ["category", "parent", "value"], takes: [], limit: "leaves give value; parent is the name of its group; 4 levels", avoid: "flat lists", width: "half", height: 300 },
  tree: { answers: "What hangs from what (org chart, category tree).", needs: ["category", "parent"], takes: ["value"], limit: "60 nodes; parent is the name of another row, empty for the root", avoid: "cycles", width: "twoThirds", height: 300 },
  funnel: { answers: "How many are lost between ordered stages?", needs: ["category", "value"], takes: [], limit: "8 stages in row order", avoid: "stages that are not subsets", width: "half", height: 300 },
  radar: { answers: "Profile of up to 3 items across several dimensions of similar scale.", needs: ["category", "value"], takes: ["series"], columns: { min: 1, max: 4 }, limit: "category is the dimension, 3 to 8; up to 4 series", avoid: "fewer than 3 dimensions or different scales", width: "third", height: 300 },
  parallel: { answers: "Which items share a pattern across many measures?", needs: [], takes: ["category", "series"], columns: { min: 3, max: 8, required: true }, limit: "200 rows, one line each; series colors groups", avoid: "fewer than 3 measures", width: "full", height: 300 },
  scatter: { answers: "Are two measures related? Where are the outliers?", needs: ["x", "y"], takes: ["category", "series"], limit: "500 points; category names each", avoid: "categories on an axis", width: "half", height: 300 },
  bubble: { answers: "Two measures and the weight of each item.", needs: ["x", "y", "size"], takes: ["category", "series"], limit: "200 points", avoid: "negative sizes", width: "twoThirds", height: 300 },
  pulse: { answers: "What is happening now, against the recent trend?", needs: ["x", "value"], takes: [], months: true, limit: "last 120 points; the latest one stands out", avoid: "data with no time order", width: "half", height: 240 },
  histogram: { answers: "How are values distributed? Where is the typical case?", needs: ["value"], takes: ["x"], limit: "raw rows, binned by Rowly; or x = bucket and value = count", avoid: "few rows", width: "half", height: 240 },
  boxplot: { answers: "Spread and outliers of a value per group.", needs: ["category", "value"], takes: [], limit: "raw rows, one per observation; 12 groups", avoid: "already aggregated data", width: "half", height: 300 },
  errorRange: { answers: "A central value with its low and high per group.", needs: ["category", "value", "low", "high"], takes: [], limit: "16 groups", avoid: "no real uncertainty or range", width: "half", height: 300 },
  candlestick: { answers: "Open, high, low and close per period (prices, rates).", needs: ["x", "open", "high", "low", "close"], takes: [], months: true, limit: "last 90 periods", avoid: "anything that is not a price-like series", width: "full", height: 300 },
  heatmap: { answers: "Where does intensity concentrate across two dimensions (day by hour)?", needs: ["x", "y", "value"], takes: [], limit: "40 columns by 20 rows", avoid: "a single dimension", width: "twoThirds", height: 300 },
  calendar: { answers: "Which days were high or low, across the months?", needs: ["x", "value"], takes: [], limit: "x is a date; the last 2 years", avoid: "fewer than 20 days", width: "full", height: 180 },
  gantt: { answers: "When does each task or person start and end?", needs: ["category", "start", "end"], takes: ["series"], limit: "30 rows; series colors groups", avoid: "events with no duration", width: "full", height: 240 },
  sankey: { answers: "Where does a flow come from and where does it go?", needs: ["source", "target", "value"], takes: [], limit: "40 links, no cycles", avoid: "cycles or one stage", width: "full", height: 360 },
  chord: { answers: "How much moves between members of the same group?", needs: ["source", "target", "value"], takes: [], limit: "12 members", avoid: "one direction only between two sets", width: "half", height: 360 },
  network: { answers: "How are things connected?", needs: ["source", "target"], takes: ["value"], limit: "80 nodes, 160 links", avoid: "hierarchies (tree)", width: "twoThirds", height: 360 },
  routes: { answers: "From where to where, on a plane.", needs: ["source", "target"], takes: ["value"], limit: 'source and target as "lon,lat"; 100 routes; no base map', avoid: "names instead of coordinates", width: "twoThirds", height: 360 },
  pointMap: { answers: "Where are the points, on a plane.", needs: ["x", "y"], takes: ["category", "value"], limit: "x longitude, y latitude; 500 points; value sizes them; no base map", avoid: "no coordinates", width: "half", height: 360 },
  choropleth: { answers: "Which regions have more, drawn from your own geometry.", needs: ["category", "value", "geometry"], takes: [], limit: "geometry is GeoJSON per row (ST_AsGeoJSON); no world map is bundled; 300 regions", avoid: "a database without geometry", width: "half", height: 360 },
};

export const defaultWidth = (kind: ChartKind): NodeWidth => CATALOG[kind].width;

const distinct = (data: Dataset, name: string | undefined) => {
  const at = name === undefined ? -1 : column(data, name);
  return at === -1 ? 0 : new Set(data.rows.map((row) => row[at])).size;
};

// Pocas alturas (240, 300, 360...): las piezas de una fila quedan parejas.
const fit = (rows: number, row: number, base: number, most = 900) => Math.min(most, 240 + Math.max(0, Math.ceil((base + rows * row - 240) / 60)) * 60);

// Los que listan una fila por elemento crecen con ellas; el resto, su alto.
export function chartHeight(kind: ChartKind, data: Dataset, node: Pick<ChartNode, "fields" | "columns">): number {
  const fields = node.fields ?? {};
  const rows = distinct(data, fields.category);
  switch (kind) {
    case "horizontalBar": {
      const bars = Math.max(1, node.columns?.length ?? distinct(data, fields.series));
      return fit(Math.min(rows, MAX_BARS), bars > 1 ? 14 + Math.min(bars, 6) * 10 : 28, 56, 1200);
    }
    case "lollipop":
    case "divergingBar":
      return fit(Math.min(rows, 21), 26, 56);
    case "bullet":
      return fit(Math.min(rows, 10), 36, 48);
    case "gantt":
      return fit(Math.min(rows, 30), 28, 70);
    case "heatmap":
      return fit(Math.min(distinct(data, fields.y), 20), 28, 100);
    case "tree": {
      const at = column(data, fields.parent ?? "");
      const parents = new Set(data.rows.map((row) => row[at]));
      const names = column(data, fields.category ?? "");
      return fit(data.rows.filter((row) => !parents.has(row[names])).length, 22, 40);
    }
    case "calendar": {
      const at = column(data, fields.x ?? "");
      const days = data.rows.map((row) => dateOf(row[at])).filter((time) => time !== null);
      // Mas de un año va en dos filas.
      const span = days.reduce((a, b) => Math.max(a, b), -Infinity) - days.reduce((a, b) => Math.min(a, b), Infinity);
      return span > 366 * 86_400_000 ? 360 : 180;
    }
    default:
      return CATALOG[kind].height;
  }
}

// Un mes puede elegirse solo si `x` lo son.
export function monthsOnX(data: Dataset, name: string): boolean {
  const at = column(data, name);
  return at !== -1 && data.rows.length > 0 && data.rows.every((row) => row[at] === null || monthOf(row[at]) !== null);
}
