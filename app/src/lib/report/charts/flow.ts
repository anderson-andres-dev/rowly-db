// Jerarquias, flujos y redes.
import { amount, base, colorOf, cut, gap, gray, label, number, percent, soft, tip, tooltip, truncate } from "./base";
import { records } from "./shape";
import type { Builder, ChartView } from "./view";

interface Node {
  name: string;
  value: number | null;
  children: Node[];
  color?: string;
}

// category cuelga de parent. El mismo nombre bajo dos padres son dos hojas;
// un padre que ninguna otra fila nombra es un grupo de primer nivel, y un
// ciclo se corta donde se cierra.
export function forest(view: ChartView): Node[] {
  const rows = records(view).filter((record) => record.text("category") !== null);
  const nodes = new Map<string, Node>();
  const byName = new Map<string, Node[]>();
  const node = (parent: string, name: string) => {
    const key = JSON.stringify([parent, name]);
    let found = nodes.get(key);
    if (!found) {
      nodes.set(key, (found = { name, value: null, children: [] }));
      byName.set(name, [...(byName.get(name) ?? []), found]);
    }
    return found;
  };
  const wanted: [Node, string][] = [];
  for (const record of rows) {
    const parent = record.text("parent")?.trim() ?? "";
    const child = node(parent, record.name("category"));
    const value = record.number("value");
    if (value !== null) child.value = (child.value ?? 0) + value;
    if (parent) wanted.push([child, parent]);
  }
  const above = new Map<Node, Node>();
  for (const [child, name] of wanted) {
    if (above.has(child)) continue;
    const parent = byName.get(name)?.find((item) => item !== child) ?? node("", name);
    let up: Node | undefined = parent;
    while (up && up !== child) up = above.get(up);
    if (up === child) continue;
    above.set(child, parent);
    parent.children.push(child);
  }
  return [...nodes.values()].filter((item) => !above.has(item));
}

// El valor de un grupo es el de sus hojas.
function totals(node: Node): number {
  const own = node.children.length > 0 ? node.children.reduce((sum, child) => sum + totals(child), 0) : Math.max(0, node.value ?? 0);
  node.value = own;
  return own;
}

const depth = (node: Node): number => 1 + Math.max(0, ...node.children.map(depth));

// Se suman todas las filas; lo que no cabe se junta en «Otros», nunca se
// descarta: el dibujo y el total tienen que cuadrar.
function weighed(view: ChartView, limit: number): Node[] {
  const roots = forest(view);
  roots.forEach(totals);
  const cap = (items: Node[]): Node[] => {
    if (items.length <= limit) return items;
    const rest = items.slice(limit - 1).reduce((sum, item) => sum + item.value!, 0);
    return [...items.slice(0, limit - 1), { name: view.t("report.others"), value: rest, children: [] }];
  };
  const prune = (items: Node[], level: number): Node[] =>
    cap(items.filter((item) => item.value! > 0).sort((a, b) => b.value! - a.value!))
      .map((item) => ({ ...item, children: level < 3 ? prune(item.children, level + 1) : [] }));
  return prune(roots, 0);
}

// Cada rama mayor, un color; sus hijas, matices del mismo. Suavizado hacia el
// fondo hasta que el texto de encima cumpla AA.
function paint(view: ChartView, roots: Node[]) {
  const grouped = roots.some((root) => root.children.length > 0);
  const top = roots[0].value!;
  const spread = (node: Node, color: string, weight: number) => {
    node.color = soft(view, color, weight);
    node.children.forEach((child, index) => spread(child, color, weight * (0.92 - (index % 3) * 0.14)));
  };
  // Sin grupos, un solo tono: mas lleno cuanto mas pesa.
  roots.forEach((root, index) => spread(root, grouped ? colorOf(view, index, index >= 6) : view.colors[0], grouped ? 0.68 : 0.25 + 0.43 * (root.value! / top)));
}

const styled = (view: ChartView, node: Node): Record<string, unknown> => ({
  name: node.name,
  value: node.value,
  itemStyle: { color: node.color },
  children: node.children.length ? node.children.map((child) => styled(view, child)) : undefined,
});

const pathTip = (view: ChartView, total: number) =>
  tooltip(view, (item: { name: string; value: number; treePathInfo?: { name: string }[] }) =>
    tip(item.treePathInfo?.map((step) => step.name).filter(Boolean).join(" › ") || item.name, [{ label: "", value: `${amount(view, item.value)} (${percent(view, item.value / total, 1)})` }]),
  );

export const treemap: Builder = (view) => {
  const roots = weighed(view, 40);
  if (roots.length === 0) return { note: "negative" };
  const total = roots.reduce((sum, root) => sum + root.value!, 0);
  const grouped = roots.some((root) => root.children.length > 0);
  paint(view, roots);
  return {
    option: {
      ...base(view),
      tooltip: pathTip(view, total),
      series: [
        {
          type: "treemap",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          squareRatio: 1,
          visibleMin: 40,
          itemStyle: { gapWidth: 2, borderColor: view.palette.surfaceContent, borderWidth: 0, borderRadius: 4 },
          // El nombre de cada grupo, en su cabecera.
          upperLabel: label(view, { show: grouped, height: 18, color: view.palette.textSecondary, padding: [0, 4], overflow: "truncate", formatter: (item: { name: string }) => item.name }),
          emphasis: { disabled: true },
          label: label(view, {
            position: "insideTopLeft",
            padding: 4,
            formatter: (item: { name: string; value: number }) => `${truncate(item.name)}\n${number(view, item.value)}`,
            lineHeight: 15,
          }),
          // El rotulo que no cabe no se dibuja: queda en el tooltip.
          labelLayout: ({ rect, labelRect }: { rect: { width: number; height: number }; labelRect: { width: number; height: number } }) =>
            labelRect.width > rect.width || labelRect.height > rect.height ? { fontSize: 0 } : {},
          data: roots.map((root) => ({ ...styled(view, root), ...(grouped ? { itemStyle: { color: root.color, borderColor: view.palette.surfaceContent } } : {}) })),
          ...(grouped ? { levels: [{ itemStyle: { gapWidth: 6 }, upperLabel: { show: false } }, { itemStyle: { gapWidth: 2 }, upperLabel: { show: true } }] } : {}),
        },
      ],
    },
  };
};

export const sunburst: Builder = (view) => {
  const roots = weighed(view, 80);
  if (roots.length === 0) return { note: "negative" };
  const total = roots.reduce((sum, root) => sum + root.value!, 0);
  paint(view, roots);
  const radius = Math.min(view.width, view.height) / 2 - 4;
  return {
    option: {
      ...base(view),
      tooltip: pathTip(view, total),
      series: [
        {
          type: "sunburst",
          radius: [radius * 0.24, radius],
          center: ["50%", "50%"],
          sort: undefined,
          nodeClick: false,
          emphasis: { disabled: true },
          itemStyle: { ...gap(view), borderRadius: 3 },
          label: label(view, { rotate: "radial", minAngle: 12, fontSize: 10, width: (radius * 0.76) / Math.max(...roots.map(depth)) - 8, overflow: "truncate" }),
          data: roots.map((root) => styled(view, root)),
        },
      ],
    },
  };
};

export const tree: Builder = (view) => {
  const roots = forest(view);
  if (roots.length === 0) return { note: "empty" };
  // Varias raices cuelgan de una sin nombre.
  const root: Node = roots.length === 1 ? roots[0] : { name: view.node.label, value: null, children: roots };
  const side = Math.min(160, view.width * 0.2);
  const convert = (node: Node): Record<string, unknown> => ({
    name: node.name,
    value: node.value,
    children: node.children.map(convert),
    label: node.children.length === 0 ? { position: "right", align: "left" } : undefined,
  });
  return {
    option: {
      ...base(view),
      tooltip: tooltip(view, (item: { name: string; value?: number }) => tip(item.name, typeof item.value === "number" && !Number.isNaN(item.value) ? [{ label: "", value: amount(view, item.value) }] : [])),
      series: [
        {
          type: "tree",
          data: [convert(root)],
          orient: "LR",
          left: side,
          right: side,
          top: 8,
          bottom: 8,
          roam: false,
          expandAndCollapse: false,
          initialTreeDepth: -1,
          edgeShape: "curve",
          symbol: "circle",
          symbolSize: 8,
          itemStyle: { color: view.colors[0], borderColor: view.colors[0] },
          lineStyle: { color: view.palette.controlBorder, width: 1 },
          emphasis: { disabled: true },
          label: label(view, { position: "left", align: "right", verticalAlign: "middle", formatter: (item: { name: string }) => truncate(item.name, 20) }),
        },
      ],
    },
  };
};

interface Link {
  source: string;
  target: string;
  value: number;
}

// Las aristas, sumadas por par y de mayor a menor.
function links(view: ChartView, needsValue: boolean): Link[] {
  const found = new Map<string, Link>();
  for (const record of records(view)) {
    if (record.text("source") === null || record.text("target") === null) continue;
    const value = view.node.fields?.value ? record.number("value") : 1;
    if (value === null || (needsValue && value <= 0)) continue;
    const [source, target] = [record.name("source"), record.name("target")];
    const key = JSON.stringify([source, target]);
    const link = found.get(key) ?? { source, target, value: 0 };
    link.value += value;
    found.set(key, link);
  }
  return [...found.values()].sort((a, b) => b.value - a.value);
}

// Lo que entra o sale por cada nodo, lo que sea mayor.
function weights(all: Link[]) {
  const sides = new Map<string, [number, number]>();
  const side = (name: string) => sides.get(name) ?? sides.set(name, [0, 0]).get(name)!;
  for (const { source, target, value } of all) {
    side(source)[0] += value;
    side(target)[1] += value;
  }
  return [...sides].map(([name, [out, into]]) => ({ name, out, into, value: Math.max(out, into) })).sort((a, b) => b.value - a.value);
}

function cyclic(all: Link[]): boolean {
  const next = new Map<string, string[]>();
  for (const { source, target } of all) next.set(source, [...(next.get(source) ?? []), target]);
  const state = new Map<string, 1 | 2>();
  const visit = (name: string): boolean => {
    if (state.get(name)) return state.get(name) === 1;
    state.set(name, 1);
    const found = (next.get(name) ?? []).some(visit);
    state.set(name, 2);
    return found;
  };
  return [...next.keys()].some(visit);
}

const linkTip = (view: ChartView) =>
  tooltip(view, (item: { dataType: string; name: string; value: number; data: Link }) =>
    item.dataType === "edge"
      ? tip(`${item.data.source} → ${item.data.target}`, view.node.fields?.value ? [{ label: "", value: amount(view, item.data.value) }] : [])
      : tip(item.name, view.node.fields?.value && typeof item.value === "number" ? [{ label: "", value: amount(view, item.value) }] : []),
  );

export const sankey: Builder = (view) => {
  const found = links(view, true);
  const all = found.slice(0, 40);
  if (all.length === 0) return { note: "empty" };
  if (cyclic(all)) return { note: "cycle" };
  const nodes = weights(all);
  const right = Math.min(170, view.width * 0.24);
  return {
    ...cut(all.length, found.length),
    option: {
      ...base(view),
      tooltip: linkTip(view),
      series: [
        {
          type: "sankey",
          left: 2,
          right,
          top: 8,
          bottom: 8,
          nodeWidth: 10,
          nodeGap: 14,
          draggable: false,
          emphasis: { focus: "adjacency" },
          data: nodes.map((node, index) => ({
            name: node.name,
            itemStyle: { color: colorOf(view, index, index >= 6), borderWidth: 0, borderRadius: 3 },
          })),
          links: all,
          lineStyle: { color: "source", opacity: 0.28, curveness: 0.5 },
          label: label(view, { formatter: (item: { name: string }) => `${truncate(item.name, 18)}  ${number(view, nodes.find((node) => node.name === item.name)!.value)}` }),
        },
      ],
    },
  };
};

export const chord: Builder = (view) => {
  const found = links(view, true);
  const every = found.slice(0, 200);
  const everyone = weights(found);
  const members = new Set(weights(every).slice(0, 12).map((node) => node.name));
  const all = every.filter((link) => members.has(link.source) && members.has(link.target));
  if (all.length === 0) return { note: "empty" };
  const nodes = weights(all);
  const radius = Math.max(40, Math.min(view.width - 180, view.height - 56) / 2);
  return {
    ...cut(nodes.length, everyone.length),
    option: {
      ...base(view),
      tooltip: linkTip(view),
      series: [
        {
          type: "chord",
          radius: [radius - 8, radius],
          center: ["50%", "50%"],
          padAngle: 3,
          data: nodes.map((node, index) => ({ name: node.name, itemStyle: { color: colorOf(view, index, index >= 6), borderRadius: 3 } })),
          links: all,
          lineStyle: { color: "source", opacity: 0.3 },
          emphasis: { focus: "adjacency" },
          label: label(view, { position: "outside", formatter: (item: { name: string }) => truncate(item.name, 14) }),
        },
      ],
    },
  };
};

// Fuerzas sin azar (Fruchterman y Reingold): parte de un circulo, repele a
// todos, junta los enlazados. `ratio` estira hacia la forma de la caja.
function arrange(names: string[], all: Link[], ratio: number): [number, number][] {
  const places = names.map((_, i): [number, number] => [Math.cos((i / names.length) * 2 * Math.PI) * 100, Math.sin((i / names.length) * 2 * Math.PI) * 100]);
  const at = new Map(names.map((name, index) => [name, index]));
  const ideal = 220 / Math.sqrt(names.length);
  for (let step = 0; step < 250; step++) {
    const push = names.map((): [number, number] => [0, 0]);
    const move = (i: number, j: number, force: (distance: number) => number) => {
      const [dx, dy] = [places[i][0] - places[j][0], places[i][1] - places[j][1]];
      const distance = Math.hypot(dx, dy) || 0.01;
      const by = force(distance) / distance;
      push[i] = [push[i][0] + dx * by, push[i][1] + dy * by];
      push[j] = [push[j][0] - dx * by, push[j][1] - dy * by];
    };
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) move(i, j, (d) => (ideal * ideal) / d);
    for (const { source, target } of all) if (source !== target) move(at.get(source)!, at.get(target)!, (d) => -(d * d) / ideal);
    const limit = 12 * (1 - step / 250);
    places.forEach(([x, y], i) => {
      const [dx, dy] = [push[i][0] - x * 0.05, push[i][1] - y * 0.05];
      const length = Math.hypot(dx, dy) || 1;
      places[i] = [x + (dx / length) * Math.min(length, limit), y + (dy / length) * Math.min(length, limit)];
    });
  }
  return places.map(([x, y]) => [x * ratio, y]);
}

export const network: Builder = (view) => {
  const found = links(view, false);
  const all = found.slice(0, 160);
  if (all.length === 0) return { note: "empty" };
  const degree = new Map<string, number>();
  for (const { source, target } of all) for (const name of [source, target]) degree.set(name, (degree.get(name) ?? 0) + 1);
  const nodes = [...degree].sort((a, b) => b[1] - a[1]).slice(0, 80);
  const names = new Set(nodes.map(([name]) => name));
  const heaviest = Math.max(...all.map((link) => Math.abs(link.value)), 1e-9);
  const named = new Set(nodes.slice(0, 24).map(([name]) => name));
  const drawn = all.filter((link) => names.has(link.source) && names.has(link.target));
  const places = arrange(nodes.map(([name]) => name), drawn, Math.max(0.5, (view.width - 96) / (view.height - 48)));
  const span = (side: 0 | 1) => {
    const values = places.map((place) => place[side]);
    const [low, high] = [Math.min(...values), Math.max(...values)];
    return { type: "value", show: false, min: low === high ? low - 1 : low, max: low === high ? high + 1 : high };
  };
  return {
    ...cut(nodes.length, new Set(found.flatMap(({ source, target }) => [source, target])).size),
    option: {
      ...base(view),
      tooltip: linkTip(view),
      grid: { left: 48, right: 72, top: 20, bottom: 20 },
      xAxis: span(0),
      yAxis: { ...span(1), inverse: true },
      series: [
        {
          type: "graph",
          // Sobre ejes ocultos: asi los nodos no se estiran con la caja.
          coordinateSystem: "cartesian2d",
          layout: "none",
          emphasis: { focus: "adjacency" },
          data: nodes.map(([name, links], index) => ({
            name,
            value: places[index],
            symbolSize: Math.min(28, 8 + Math.sqrt(links) * 4),
            itemStyle: { color: view.colors[0], borderColor: view.palette.surfaceContent, borderWidth: 2 },
            label: named.has(name) ? label(view, { position: "right", color: view.palette.textSecondary, formatter: () => truncate(name, 16) }) : { show: false },
          })),
          links: drawn
            .map((link) => ({ ...link, lineStyle: { width: view.node.fields?.value ? 1 + (3 * Math.abs(link.value)) / heaviest : 1 } })),
          lineStyle: { color: gray(view), opacity: 0.55, curveness: 0.05 },
          labelLayout: { hideOverlap: true },
        },
      ],
    },
  };
};
