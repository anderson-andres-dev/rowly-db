import { describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { chartData, datumKey } from "$lib/components/report/datumKeys";
import { translator } from "$lib/i18n";
import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import { chartPalettes, palettes } from "$lib/theming/palettes";
import schema from "../../../../src-tauri/src/services/report_schema.json";
import { bindingErrors, type Dataset } from "../data";
import { CHART_KINDS, type ChartKind, type ChartNode } from "../schema";
import { Invalid, readDefinition } from "../validate";
import { CATALOG, chartHeight } from "./catalog";
import { describeChart } from "./describe";
import { chartGuide, DOMAINS } from "./guide";
import { apart, dots, heatScale, scaleCap } from "./cartesian";
import { buildChart, drawChart, onLegend } from "./render";
import { contrast, inkOn } from "./base";
import { SAMPLES, sampleNode } from "./samples";
import { axisOf, capSeries, tableOf, tinted, tonesOf } from "./shape";
import type { ChartInput } from "./view";

const input = (node: ChartNode, data: Dataset): ChartInput => ({
  node,
  data,
  palette: palettes.rowly.dark.shell,
  colors: chartPalettes.rowly.dark,
  font: "sans-serif",
  locale: "es",
  t: translator("es"),
  month: null,
  pickable: false,
  still: true,
});

const draw = (kind: ChartKind, data = SAMPLES[kind][1], node = sampleNode(kind), width = 640) => drawChart(input(node, data), width, chartHeight(kind, data, node));

it("el catalogo, CHART_KINDS y el esquema nombran los mismos", () => {
  expect(Object.keys(CATALOG).sort()).toEqual([...CHART_KINDS].sort());
  expect(schema.node.properties.kind.enum).toEqual([...CHART_KINDS]);
});

describe("guia del agente", () => {
  it("indexa todos y no pasa de unos 9 KB", () => {
    for (const subject of ["", ...DOMAINS.map((domain) => domain.words[0])]) {
      const guide = chartGuide(subject);
      expect(Object.keys(guide.kinds)).toEqual([...CHART_KINDS]);
      expect(new TextEncoder().encode(JSON.stringify(guide)).length).toBeLessThan(9500);
    }
  });

  it("cada tema da un conjunto distinto, en cualquier idioma", () => {
    const pieces = (subject: string) => (chartGuide(subject).reports as { pieces?: string[] }).pieces?.map((piece) => piece.split(":")[0]);
    const domain = (subject: string) => (chartGuide(subject).reports as { domain?: string }).domain;
    expect(pieces("staff attendance")).not.toEqual(pieces("monthly sales"));
    expect(pieces("staff attendance")).toContain("calendar");
    expect(pieces("cash flow")).toContain("waterfall");
    for (const [subject, id] of [["Asistencia del personal", "attendance"], ["ventas", "sales"], ["Présence des employés", "attendance"], ["Lagerbestand", "inventory"], ["relatório de vendas", "sales"], ["estado financiero", "finance"], ["rendimiento de la base de datos", "database"]]) {
      expect(domain(subject), subject).toBe(id);
    }
    expect(chartGuide("zzz").reports).toHaveProperty("domains");
    const sets = DOMAINS.map((item) => item.pieces.map(([kind]) => kind).sort().join());
    expect(new Set(sets).size).toBe(sets.length);
  });
});

describe("validacion de un chart", () => {
  const report = (node: object) => {
    try {
      readDefinition("report", { title: "R", parameters: [{ id: "month", type: "month", label: "Mes", value: "2026-01", from: "2025-07", to: "2026-02" }], datasets: [{ id: "d", sql: "SELECT 1" }], nodes: [node] }, STANDARD_LEXICAL);
    } catch (error) {
      if (error instanceof Invalid) return error.errors.join("\n");
      throw error;
    }
    return "";
  };

  it("cada ejemplo es valido y sus columnas tambien", () => {
    for (const kind of CHART_KINDS) {
      const node = sampleNode(kind);
      expect(report(node), kind).toBe("");
      expect(bindingErrors(node, { d: SAMPLES[kind][1] }), kind).toEqual([]);
    }
  });

  it("dice lo que falta, sobra o no corresponde", () => {
    const chart = (extra: object) => report({ id: "c", type: "chart", label: "C", dataset: "d", ...extra });
    expect(chart({ kind: "line", fields: { x: "a" } })).toContain('needs "value"');
    expect(chart({ kind: "donut", fields: { category: "a", value: "b", size: "c" } })).toContain('does not use "size"');
    expect(chart({ kind: "donut", columns: ["a"] })).toContain('does not take "columns"');
    expect(chart({ kind: "parallel", columns: ["a", "b"] })).toContain("at least 3");
    expect(chart({ kind: "line", fields: { x: "a", value: "b" }, columns: ["c"] })).toContain("not both");
    expect(chart({ kind: "groupedBar", fields: { x: "a", value: "b" } })).toContain("series");
    expect(chart({ kind: "donut", fields: { category: "a", value: "b" }, parameter: "month" })).toContain("no months");
    expect(chart({ kind: "nope" })).toContain("must be one of");
    expect(chart({ kind: "line", fields: { x: "a", value: "b" }, width: "half", parameter: "month" })).toBe("");
    expect(chart({ kind: "line", fields: { x: "a", value: "b" }, parameter: "city" })).toContain("not a month parameter");
  });

  it("width solo en reportes", () => {
    const node = { id: "d", type: "drawing", label: "D", svg: "<svg/>", alt: "x", evidence: "simulated", width: "half" };
    expect(() => readDefinition("explanation", { title: "E", nodes: [node] }, STANDARD_LEXICAL)).toThrow(/width/);
  });

  it("las columnas se comprueban sin decir ningun valor", () => {
    const secret = "clave-secreta";
    const data = { d: { columns: ["a", "b"], rows: [[secret, secret]], truncated: false, total: null } };
    const errors = (node: object) => bindingErrors({ id: "c", type: "chart", label: "C", dataset: "d", ...node } as ChartNode, data).join("\n");
    for (const node of [
      { kind: "line", fields: { x: "a", value: "b" } },
      { kind: "calendar", fields: { x: "a", value: "b" } },
      { kind: "gantt", fields: { category: "a", start: "a", end: "b" } },
      { kind: "choropleth", fields: { category: "a", value: "b", geometry: "a" } },
      { kind: "routes", fields: { source: "a", target: "b" } },
      { kind: "scatter", fields: { x: "a", y: "zz" } },
    ]) {
      expect(errors(node)).not.toBe("");
      expect(errors(node)).not.toContain(secret);
    }
    expect(errors({ kind: "scatter", fields: { x: "a", y: "zz" } })).toContain('no column "zz"');
  });
});

describe("dibujo", () => {
  it.each(CHART_KINDS)("%s se dibuja", (kind) => {
    for (const width of [300, 440, 936]) {
      const drawn = draw(kind, SAMPLES[kind][1], sampleNode(kind), width);
      expect(drawn, `${kind} ${width}`).toHaveProperty("svg");
      expect((drawn as { svg: string }).svg).not.toContain("NaN");
    }
  });

  const EVIL = `</text><script>alert(1)</script>"&{a|x}`;
  const hostile = (kind: ChartKind, value: (row: number, column: string, original: string | null) => string | null, count?: number): Dataset => {
    const sample = SAMPLES[kind][1];
    const source = count === undefined ? sample.rows : Array.from({ length: count }, (_, i) => sample.rows[i % sample.rows.length]);
    return { ...sample, rows: source.map((row, at) => row.map((cell, index) => value(at, sample.columns[index], cell))) };
  };
  const numberLike = (text: string | null) => text !== null && text.trim() !== "" && !Number.isNaN(Number(text));

  it.each(CHART_KINDS)("%s aguanta datos hostiles", (kind) => {
    const cases: Dataset[] = [
      hostile(kind, (_, __, cell) => cell, 0),
      hostile(kind, () => null),
      hostile(kind, (at, __, cell) => (at % 2 ? null : cell)),
      hostile(kind, (_, __, cell) => (numberLike(cell) ? `-${Math.abs(Number(cell))}` : cell)),
      hostile(kind, (_, __, cell) => (numberLike(cell) ? "0" : cell)),
      hostile(kind, (at, _, cell) => (numberLike(cell) || cell === null || cell.startsWith("{") || /^\d{4}-|,/.test(cell) ? cell : `${EVIL}${at % 9}`)),
      hostile(kind, (at, _, cell) => (numberLike(cell) || cell === null ? cell : cell.startsWith("{") ? cell : `${cell}${at}`), 500),
      hostile(kind, (_, __, cell) => cell, 1),
    ];
    for (const data of cases) {
      const node = sampleNode(kind);
      const drawn = draw(kind, data, node);
      if ("note" in drawn) continue;
      expect(drawn.svg).not.toContain("<script");
      expect(drawn.svg).not.toContain("NaN");
      expect(chartHeight(kind, data, node)).toBeLessThanOrEqual(1200);
      describeChart(node, data, "x", "es");
    }
  });

  const built = (kind: ChartKind, data = SAMPLES[kind][1], width = 440) =>
    (buildChart({ ...input(sampleNode(kind), data), width, height: chartHeight(kind, data, sampleNode(kind)) }) as { option: Record<string, any> }).option;

  it("el mismo nombre bajo dos padres son dos hojas", () => {
    const data = { columns: ["producto", "categoria", "total"], rows: [["PG", "Accion", "5"], ["G", "Accion", "2"], ["PG", "Comedia", "3"]], truncated: false, total: null };
    for (const kind of ["treemap", "sunburst"] as const) {
      const node = { ...sampleNode("treemap"), kind };
      const groups = (buildChart({ ...input(node, data), width: 440, height: 300 }) as { option: Record<string, any> }).option.series[0].data as { name: string; value: number; children?: { name: string }[] }[];
      expect(groups.map((group) => [group.name, group.value, group.children?.map((child) => child.name).join()]), kind).toEqual([
        ["Accion", 7, "PG,G"],
        ["Comedia", 3, "PG"],
      ]);
    }
  });

  it("ninguna linea se recorta ni hay animacion de entrada", () => {
    for (const kind of CHART_KINDS) {
      const option = built(kind);
      expect(option.animationDuration, kind).toBe(0);
      for (const series of option.series as { type: string; clip?: boolean }[]) if (series.type === "line") expect(series.clip, kind).toBe(false);
    }
  });

  it("la leyenda se queda su clic", () => {
    const option = built("line");
    expect([onLegend(option, 8, 300), onLegend(option, 120, 300), onLegend(built("pulse"), 8, 240)]).toEqual([true, false, false]);
  });

  it("las piezas de una fila tienen pocas alturas", () => {
    for (const kind of CHART_KINDS) if (kind !== "calendar") expect([240, 300, 360, 420], kind).toContain(chartHeight(kind, SAMPLES[kind][1], sampleNode(kind)));
  });

  it("el tooltip escapa los rotulos de la base", () => {
    const data = { columns: ["canal", "pedidos"], rows: [[EVIL, "3"]], truncated: false, total: null };
    const built = buildChart({ ...input(sampleNode("donut"), data), width: 400, height: 240 }) as { option: { tooltip: { formatter: (item: object) => string } } };
    expect(built.option.tooltip.formatter({ dataIndex: 0 })).not.toContain("<script");
  });

  it("lo que las filas no permiten se dice", () => {
    const loop = { columns: ["origen", "destino", "monto"], rows: [["a", "b", "1"], ["b", "a", "2"]], truncated: false, total: null };
    expect(draw("sankey", loop)).toEqual({ note: "cycle" });
    const negative = { columns: ["mes", "tienda", "total"], rows: [["2026-01", "a", "-1"]], truncated: false, total: null };
    expect(draw("percentBars", negative)).toEqual({ note: "negative" });
    const orphan = { columns: ["item", "grupo", "total"], rows: [["a", "nadie", "3"], ["b", "b", "2"]], truncated: false, total: null };
    expect(draw("sunburst", orphan)).toHaveProperty("svg");
  });

  it("de la septima serie en adelante, Otros, sin mover a las demas", () => {
    const series = Array.from({ length: 9 }, (_, i) => ({ name: `s${i}`, values: [i === 1 ? 100 : i], rest: false }));
    const capped = capSeries(series, "Otros");
    expect(capped.map((item) => item.name)).toEqual(["s1", "s5", "s6", "s7", "s8", "Otros"]);
    expect(capped.at(-1)!.values).toEqual([0 + 2 + 3 + 4]);
  });
});

describe("lo que las filas no dicen no se inventa", () => {
  const node: ChartNode = { id: "n", type: "chart", kind: "line", label: "n", dataset: "d", fields: { x: "dia", value: "v" } };
  const data = (days: string[]): Dataset => ({ columns: ["dia", "v"], rows: days.map((day, at) => [day, String(at + 1)]), total: days.length, truncated: false });
  const table = (days: string[], options = {}) => tableOf(input(node, data(days)), { by: "x", limit: 62, proportional: true, ...options });

  it("un dia sin fila es un hueco, no un vecino", () => {
    const found = table(["2026-07-05", "2026-07-06", "2026-07-09"]);
    expect(found.keys).toEqual(["2026-07-05", "2026-07-06", "2026-07-07", "2026-07-08", "2026-07-09"]);
    expect(found.series[0].values).toEqual([1, 2, null, null, 3]);
  });

  it("filas semanales no se rellenan dia a dia", () => {
    expect(table(["2026-07-06", "2026-07-13", "2026-07-27"]).keys).toHaveLength(4);
  });

  it("con rango largo el eje es proporcional al tiempo y marca el salto", () => {
    const found = table(["2026-01-01", "2026-01-02", "2028-12-31"]);
    expect(found.time).toHaveLength(4);
    expect(found.series[0].values).toEqual([1, 2, null, 3]);
    const option = buildChart({ ...input(node, data(["2026-01-01", "2026-01-02", "2028-12-31"])), width: 640, height: 300 });
    expect((option as any).option.xAxis.type).toBe("time");
  });

  it("en apiladas, el dia sin filas corta y la serie que falta ese dia es cero", () => {
    const stacked: ChartNode = { ...node, kind: "stackedArea", fields: { x: "dia", series: "s", value: "v" } };
    const rows: Dataset = { columns: ["dia", "s", "v"], rows: [["2026-07-05", "a", "1"], ["2026-07-05", "b", "2"], ["2026-07-06", "a", "5"], ["2026-07-08", "a", "3"]], total: 4, truncated: false };
    const built = buildChart({ ...input(stacked, rows), width: 640, height: 300 }) as any;
    const values = built.option.series.map((series: any) => series.data.map((item: any) => (item && typeof item === "object" ? item.value : item)));
    expect(values).toEqual([[1, 5, null, 3], [2, 0, null, 0]]);
  });
});

describe("grupos y escalas", () => {
  it("cada grupo del treemap lleva su nombre, tambien pasado el sexto", () => {
    const names = Array.from({ length: 8 }, (_, at) => `Grupo${at}`);
    const node: ChartNode = { id: "t", type: "chart", kind: "treemap", label: "t", dataset: "d", fields: { category: "c", parent: "p", value: "v" } };
    const data: Dataset = { columns: ["c", "p", "v"], rows: names.flatMap((name) => [["PG", name, "100"], ["R", name, "90"]]), total: 16, truncated: false };
    const svg = (drawChart(input(node, data), 936, 360) as { svg: string }).svg;
    for (const name of names) expect(svg).toContain(`>${name}<`);
  });

  it("treemap y sunburst suman todas las filas, y lo que no cabe va en Otros", () => {
    const rows = Array.from({ length: 300 }, (_, at) => [`c${at % 100}`, `g${at % 3}`, "10"]);
    const fields = { category: "c", parent: "p", value: "v" };
    for (const kind of ["treemap", "sunburst"] as const) {
      const node: ChartNode = { id: "t", type: "chart", kind, label: "t", dataset: "d", fields };
      const built = buildChart({ ...input(node, { columns: ["c", "p", "v"], rows, total: 300, truncated: false }), width: 900, height: 400 }) as any;
      const [series] = [built.option.series].flat();
      const sum = (items: any[]): number => items.reduce((all, item) => all + (item.children?.length ? sum(item.children) : [item.value].flat()[0]), 0);
      expect(sum(series.data)).toBe(3000);
    }
  });

  it("la cascada suma todos los pasos, y los que no caben van en Otros", () => {
    const rows = Array.from({ length: 30 }, (_, at) => [`p${at}`, "10"]);
    const node: ChartNode = { id: "w", type: "chart", kind: "waterfall", label: "w", dataset: "d", fields: { x: "p", value: "v" } };
    const built = buildChart({ ...input(node, { columns: ["p", "v"], rows, total: 30, truncated: false }), width: 900, height: 300 }) as any;
    expect(built.option.xAxis.data.slice(-2)).toEqual(["Otros", "Total"]);
    expect(built.option.series[0].data.at(-1)).toEqual([16, 0, 300]);
    expect(built.shown).toBeUndefined();
  });

  it("lo que un grafico recorta se dice, y con todo a la vista no se dice nada", () => {
    const rows = Array.from({ length: 35 }, (_, at) => [`c${at}`, `${at + 1}`, "5"]);
    const data: Dataset = { columns: ["c", "v", "w"], rows, total: 35, truncated: false };
    const shown = (kind: ChartKind, fields: ChartNode["fields"], from = data) =>
      (buildChart({ ...input({ id: "k", type: "chart", kind, label: "k", dataset: "d", fields }, from), width: 900, height: 300 }) as { shown?: [number, number] }).shown;
    expect(shown("divergingBar", { category: "c", value: "v" })).toEqual([20, 35]);
    expect(shown("slope", { category: "c", value: "v", value2: "w" })).toEqual([10, 35]);
    expect(shown("funnel", { category: "c", value: "v" })).toEqual([8, 35]);
    expect(shown("histogram", { x: "c", value: "v" })).toBeUndefined();
    for (const kind of CHART_KINDS) {
      const built = buildChart({ ...input(sampleNode(kind), SAMPLES[kind][1]), width: 900, height: 400 });
      expect("shown" in built ? built.shown : undefined, kind).toBeUndefined();
    }
  });

  it("un extremo no aplasta la escala y la leyenda dice que hay mas", () => {
    expect(scaleCap([10, 11, 12, 13, 14, 15, 5000])).toBeLessThan(100);
    expect(scaleCap([10, 20, 30, 40, 50, 60])).toBe(60);
    const view = { ...input(sampleNode("choropleth"), SAMPLES.choropleth[1]), width: 640, height: 300 };
    const scale = heatScale(view, [10, 11, 12, 13, 14, 15, 5000]);
    expect(scale.capped).toBe(true);
    expect(scale.clamp(5000)).toBe(scale.max);
  });

  it("el tooltip de un mapa de calor dice el valor real", () => {
    const node: ChartNode = { id: "h", type: "chart", kind: "heatmap", label: "h", dataset: "d", fields: { x: "x", y: "y", value: "v" } };
    const data: Dataset = { columns: ["x", "y", "v"], rows: [...Array.from({ length: 6 }, (_, at) => [`x${at}`, "y", String(10 + at)]), ["x6", "y", "5000"]], total: 7, truncated: false };
    const built = buildChart({ ...input(node, data), width: 640, height: 300 }) as any;
    const item = built.option.series[0].data.at(-1);
    expect(item.value.slice(2)).toEqual([5000, expect.any(Number)]);
    expect(item.value[3]).toBeLessThan(100);
  });

  it("las cifras sobre cualquier tono se leen a 4,5:1", () => {
    for (const scheme of ["dark", "light"] as const) {
      const view = { ...input(sampleNode("heatmap"), SAMPLES.heatmap[1]), palette: palettes.rowly[scheme]!.shell, colors: chartPalettes.rowly[scheme]!, width: 640, height: 300 };
      const scale = heatScale(view, [0, 100]);
      for (let step = 0; step <= 20; step += 1) {
        const value = step * 5;
        const [from, to, share] = value <= 50 ? [scale.colors[0], scale.colors[1], value / 50] : [scale.colors[1], scale.colors[2], (value - 50) / 50];
        const channel = (color: string, at: number) => parseInt(color.slice(1 + at * 2, 3 + at * 2), 16);
        const fill = `#${[0, 1, 2].map((at) => Math.round(channel(from, at) + (channel(to, at) - channel(from, at)) * share).toString(16).padStart(2, "0")).join("")}`;
        expect(contrast(fill, inkOn(view, fill)), `${scheme} ${value}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("rotulos y carriles", () => {
  it("un mes con una aclaracion sigue siendo un mes, y la aclaracion va al tooltip", () => {
    const axis = axisOf(["2026-11", "2026-12 (al 24)"], "es");
    expect(axis.labels.map((label) => label.toLowerCase())).toEqual(["nov", "dic*"]);
    expect(axis.long[1]).toBe("Diciembre 2026 (al 24)");
    // No es un valor que un parametro de mes acepte.
    expect(axis.months).toEqual(["2026-11", null]);
    expect(axisOf(["2026-11", "Total"], "es").labels).toEqual(["2026-11", "Total"]);
  });

  it("con un solo valor por fila, las series comparten carril", () => {
    const stacks = (rows: string[][]) => {
      const node: ChartNode = { id: "c", type: "chart", label: "C", kind: "horizontalBar", dataset: "d", fields: { category: "plan" }, columns: ["Pagado", "Pendiente"] };
      const built = buildChart({ ...input(node, { columns: ["plan", "Pagado", "Pendiente"], rows, truncated: false, total: null }), width: 640, height: 300 }) as { option: { series: { stack?: string }[] } };
      return built.option.series.map((item) => item.stack);
    };
    expect(stacks([["Pyme", "80", "0"], ["Hogar", "0", "70"]])).toEqual(["row", "row"]);
    expect(stacks([["Pyme", "80", "5"], ["Hogar", "0", "70"]])).toEqual([undefined, undefined]);
  });
});

describe("un nombre, un color", () => {
  const of = (kind: ChartKind, columns: string[], rows: string[][], extra: Partial<ChartNode>) =>
    input({ id: "c", type: "chart", label: "C", kind, dataset: "d", ...extra }, { columns, rows, truncated: false, total: null });
  const months = of("stackedBars", ["mes", "Pagado", "Pendiente"], [["2026-01", "9", "2"]], { fields: { x: "mes" }, columns: ["Pagado", "Pendiente"] });
  const plans = of("donut", ["plan", "n"], [["Hogar", "9"], ["Pyme", "4"]], { fields: { category: "plan", value: "n" } });
  // Los mismos planes, con el orden de tamaño cambiado.
  const again = of("donut", ["plan", "n"], [["Hogar", "1"], ["Pyme", "4"]], { fields: { category: "plan", value: "n" } });
  const alone = of("bar", ["mes", "Pendiente"], [["2026-01", "2"]], { fields: { x: "mes", value: "Pendiente" } });

  it("se conserva aunque cambie de puesto o de grafico", () => {
    const tones = tonesOf([months, plans, again, alone]);
    const { colors } = months;
    expect(tinted(months, tones).slice(0, 2)).toEqual([colors[0], colors[1]]);
    expect(tinted(plans, tones).slice(0, 2)).toEqual([colors[2], colors[3]]);
    expect(tinted(again, tones).slice(0, 2)).toEqual([colors[3], colors[2]]);
    for (const chart of [months, plans, again]) expect(new Set(tinted(chart, tones)).size).toBe(colors.length);
  });

  it("un ranking pide 30 y dibuja 30; con mas de 40 dice cuantos hay", () => {
    const top = (count: number) => buildChart({ ...of("horizontalBar", ["cliente", "total"], Array.from({ length: count }, (_, i) => [`c${i}`, String(count - i)]), { fields: { category: "cliente", value: "total" } }), width: 640, height: 600 }) as unknown as { shown?: number[]; option: { yAxis: { data: string[] } } };
    expect(top(30).option.yAxis.data).toHaveLength(30);
    expect(top(30).shown).toBeUndefined();
    expect(top(60).shown).toEqual([40, 60]);
  });
});

describe("pictograma y pendiente", () => {
  it("dibuja exactamente los simbolos que dice la cifra", () => {
    expect(dots(14, 1)).toHaveLength(14);
    expect(dots(14, 2)).toHaveLength(7);
    expect(dots(2.5, 1)).toEqual([1, 1, 0.5]);
    const node = sampleNode("pictogram");
    const data: Dataset = { columns: ["c", "v"], rows: [["a", "14"]], total: 1, truncated: false };
    const built = buildChart({ ...input({ ...node, fields: { category: "c", value: "v" } }, data), width: 640, height: 240 }) as any;
    const api = { value: () => 0, coord: () => [100, 20] };
    const drawn = built.option.series[0].renderItem({}, api).children;
    expect(drawn.filter((child: { type: string }) => child.type !== "text")).toHaveLength(14);
  });

  it("separa las etiquetas sin cambiar su orden", () => {
    expect(apart([50, 52, 51], 14, 0, 100)).toEqual([50, 78, 64]);
    expect(apart([95, 98], 14, 0, 100)).toEqual([86, 100]);
  });
});

describe("datos del gráfico con el teclado", () => {
  it("lee lo dibujado y usa el mismo periodo que el clic", () => {
    const node = sampleNode("bar");
    const built = buildChart({ ...input(node, SAMPLES.bar[1]), width: 640, height: 300 });
    if ("note" in built) throw new Error(built.note);
    const data = chartData(built, true);
    expect(data.map(({ month }) => month)).toEqual(built.months?.filter(Boolean));
    expect(data[0]).toMatchObject({ month: "2025-07", value: 4200 });
    expect(chartData(built, false)[0]?.month).toBeUndefined();
  });

  it("conserva el nombre y valor de las categorías nombradas", () => {
    const node = sampleNode("horizontalBar");
    const built = buildChart({ ...input(node, SAMPLES.horizontalBar[1]), width: 640, height: 300 });
    if ("note" in built) throw new Error(built.note);
    expect(chartData(built, false)[0]).toEqual({ name: "Ana Lucía Paredes", value: 9800 });
  });

  it("recorre, elige y no propaga la acción a la pieza del informe", async () => {
    const window = new Window();
    const piece = window.document.createElement("section");
    const chart = window.document.createElement("div");
    chart.tabIndex = 0;
    piece.append(chart);
    window.document.body.append(piece);
    const outer = vi.fn();
    piece.addEventListener("keydown", outer);
    const pick = vi.fn();
    let active = 0;
    chart.addEventListener("keydown", (event) => {
      datumKey(event as unknown as KeyboardEvent, active, 3, (index) => (active = index), () => pick(active));
    });
    chart.focus();
    const press = (key: string, repeat = false) => {
      chart.dispatchEvent(new window.KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true }));
    };

    try {
      press("ArrowRight");
      press("Enter");
      press("End");
      press(" ");
      press("Home");
      press("Enter", true);
      expect(active).toBe(0);
      expect(pick.mock.calls).toEqual([[1], [2]]);
      expect(outer).not.toHaveBeenCalled();
      expect(window.document.activeElement).toBe(chart);
    } finally {
      await window.close();
    }
  });
});
