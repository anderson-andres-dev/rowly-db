// La reticula de un reporte: 12 columnas, en el orden del agente y sin huecos.
// Rowly coloca; el agente, como mucho, pide un ancho.
import { defaultWidth } from "./charts/catalog";
import type { NodeWidth, ReportNode } from "./schema";

const COLUMNS = 12;
export const SPANS: Record<NodeWidth, number> = { third: 4, half: 6, twoThirds: 8, full: 12 };

// Hasta donde cede cada ancho para que dos vecinas compartan fila: un reporte
// de piezas todas a lo ancho es una lista, no una composicion.
const LEAST: Record<number, number> = { 4: 4, 6: 5, 8: 6, 12: 12 };

export interface Placed {
  id: string;
  // Sin el, la pieza que el agente aun no mando.
  node: ReportNode | null;
  span: number;
}

export function widthOf(node: ReportNode): NodeWidth {
  if (node.width) return node.width;
  if (node.type === "chart") return defaultWidth(node.kind);
  return node.type === "barList" || node.type === "stackedBar" ? "half" : "full";
}

// Lo que mide cada una para que la fila sume 12, en la misma proporcion.
function stretch(spans: number[]): number[] {
  const total = spans.reduce((sum, span) => sum + span, 0);
  const exact = spans.map((span) => (span * COLUMNS) / total);
  const result = exact.map(Math.floor);
  const order = exact.map((value, index) => [value - result[index], index] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const left = COLUMNS - result.reduce((sum, span) => sum + span, 0);
  for (const [, index] of order.slice(0, left)) result[index]++;
  return result;
}

function fill(items: Placed[]): Placed[] {
  const placed: Placed[] = [];
  let row: Placed[] = [];
  let used = 0;
  const close = () => {
    const spans = stretch(row.map((item) => item.span));
    placed.push(...row.map((item, index) => ({ ...item, span: spans[index] })));
    row = [];
    used = 0;
  };
  for (const item of items) {
    if (used + LEAST[item.span] > COLUMNS) close();
    row.push(item);
    used += LEAST[item.span];
  }
  if (row.length > 0) close();
  return placed;
}

// Las cifras van arriba, fuera de la reticula. Los huecos de piezas nuevas,
// en sus propias filas: lo que ya se ve no se mueve.
export function layout(nodes: ReportNode[], added: string[] = []): Placed[] {
  const known = new Set(nodes.map((node) => node.id));
  const body = nodes.filter((node) => node.type !== "metric" && node.type !== "figures");
  return [
    ...fill(body.map((node) => ({ id: node.id, node, span: SPANS[widthOf(node)] }))),
    ...fill(added.filter((id) => !known.has(id)).map((id) => ({ id, node: null, span: SPANS.half }))),
  ];
}
