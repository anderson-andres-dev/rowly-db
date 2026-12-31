// Lo comun a todos: texto, rejilla, ejes, tooltip, leyenda y color. Los
// rotulos vienen de la base: en el tooltip van escapados y en el SVG, como
// texto.
import { exactNumber, formatNumber, labelUnit, valueUnit } from "../labels";
import type { ChartView } from "./view";

export const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export const truncate = (text: string, max = 22) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// Un nombre largo va en dos lineas, partido por palabras. Si ni asi cabe se
// corta al final, salvo que varios empiecen igual: entonces la segunda linea
// es su final, que es lo que los distingue.
export function shortNames(names: string[], max: number): string[] {
  const split = (name: string, tail: boolean) => {
    if (name.length <= max) return name;
    const words = name.split(/\s+/);
    let first = "";
    while (words.length > 1 && `${first} ${words[0]}`.trim().length <= max) first = `${first} ${words.shift()}`.trim();
    const rest = words.join(" ");
    if (!first) return truncate(name, max);
    if (rest.length <= max || !tail) return `${first}\n${truncate(rest, max)}`;
    let last = "";
    while (words.length > 0 && `${words.at(-1)} ${last}`.trim().length < max) last = `${words.pop()} ${last}`.trim();
    return `${first}\n…${last || rest.slice(1 - max)}`;
  };
  const plain = names.map((name) => split(name, false));
  return names.map((name, index) => (plain.filter((other) => other === plain[index]).length > 1 ? split(name, true) : plain[index]));
}

export const number = (view: ChartView, value: number | null) => (value === null || !Number.isFinite(value) ? "–" : formatNumber(value, view.locale));
// En el tooltip, exacto y con su unidad.
export function amount(view: ChartView, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "–";
  const { unit } = view.node;
  const text = valueUnit(exactNumber(value, view.locale), unit);
  return labelUnit("", unit) === "" ? text : `${text} ${unit}`;
}
export const signed = (view: ChartView, value: number) => `${value > 0 ? "+" : ""}${number(view, value)}`;

export const compact = (view: ChartView) => {
  const format = new Intl.NumberFormat(view.locale, { notation: "compact", maximumFractionDigits: 1 });
  return (value: number) => format.format(value);
};

export const percent = (view: ChartView, share: number, digits = 0) => new Intl.NumberFormat(view.locale, { style: "percent", maximumFractionDigits: digits }).format(share);

// --- Color -------------------------------------------------------------------
const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

// share = 0 es `from`; 1 es `to`. Solo colores #rrggbb.
export function mix(from: string, to: string, share: number): string {
  const [a, b] = [channels(from), channels(to)];
  return `#${a.map((value, index) => Math.round(value + (b[index] - value) * share).toString(16).padStart(2, "0")).join("")}`;
}

export const alpha = (hex: string, share: number) => `${hex}${Math.round(share * 255).toString(16).padStart(2, "0")}`;

const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((value) => (value / 255 <= 0.03928 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast(one: string, other: string): number {
  const [high, low] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

// El texto que se lee encima de un relleno: el del tema si llega a 4,5:1; en
// los tonos medios, negro o blanco, que uno de los dos siempre llega.
export function inkOn(view: ChartView, fill: string): string {
  const { textPrimary, surfaceContent } = view.palette;
  const own = contrast(fill, textPrimary) >= contrast(fill, surfaceContent) ? textPrimary : surfaceContent;
  if (contrast(fill, own) >= 4.5) return own;
  return contrast(fill, "#000000") >= contrast(fill, "#ffffff") ? "#000000" : "#ffffff";
}

export const gray = (view: ChartView) => mix(view.palette.surfaceContent, view.palette.textSecondary, 0.6);

// Un relleno con texto encima: el color mezclado con el fondo, y mas mezclado
// mientras el texto no llegue a 4,5:1.
export function soft(view: ChartView, color: string, weight: number): string {
  const { surfaceContent, textPrimary } = view.palette;
  let share = weight;
  while (share > 0.1 && contrast(textPrimary, mix(surfaceContent, color, share)) < 4.5) share -= 0.04;
  return mix(surfaceContent, color, share);
}

// El color de la serie `index`; «Otros» y lo que pase de seis, gris.
export const colorOf = (view: ChartView, index: number, rest = false) => (rest || index >= view.colors.length ? gray(view) : view.colors[index]);

// De casi el fondo al primer color; share de 0 a 1.
export const ramp = (view: ChartView, share: number) => mix(view.palette.surfaceContent, view.colors[0], 0.16 + 0.84 * Math.max(0, Math.min(1, share)));

// Lo que se deja fuera del dibujo, para decirlo debajo.
export const cut = (shown: number, total: number): { shown?: [number, number] } => (shown < total ? { shown: [shown, total] } : {});

// --- Piezas de la opcion ---------------------------------------------------
export interface TooltipRow {
  label: string;
  value: string;
  color?: string;
}

export function tip(title: string, rows: TooltipRow[]): string {
  const line = ({ label, value, color }: TooltipRow) =>
    `<div style="display:flex;gap:8px;align-items:center;justify-content:space-between">` +
    `<span style="display:flex;gap:6px;align-items:center">${color ? `<i style="width:8px;height:8px;border-radius:2px;background:${escape(color)}"></i>` : ""}${escape(label)}</span>` +
    `<b style="margin-left:8px">${escape(value)}</b></div>`;
  return `${title ? `<div style="margin-bottom:4px">${escape(title)}</div>` : ""}${rows.map(line).join("")}`;
}

export function tooltip(view: ChartView, formatter: (params: any) => string, trigger: "axis" | "item" = "item") {
  const { surfaceElevated, gridLine, textPrimary } = view.palette;
  return {
    trigger,
    confine: true,
    transitionDuration: 0,
    backgroundColor: surfaceElevated,
    borderColor: gridLine,
    padding: [8, 12],
    textStyle: { color: textPrimary, fontSize: 12, fontFamily: view.font },
    extraCssText: "max-width:280px;white-space:normal;box-shadow:none",
    ...(trigger === "axis" ? { axisPointer: { type: "line", lineStyle: { color: gridLine, width: 1 }, shadowStyle: { color: alpha(view.palette.textPrimary, 0.05) } } } : {}),
    formatter,
  };
}

export function legend(view: ChartView, names: string[]) {
  if (names.length < 2) return undefined;
  return {
    type: "scroll",
    top: 0,
    left: 0,
    right: 0,
    data: names,
    icon: "circle",
    itemStyle: { borderWidth: 0 },
    itemWidth: 8,
    itemHeight: 8,
    itemGap: 16,
    textStyle: { color: view.palette.textSecondary, fontSize: 11, padding: [0, 0, 0, 2] },
    pageIconColor: view.palette.textPrimary,
    pageIconInactiveColor: view.palette.textSecondary,
    pageTextStyle: { color: view.palette.textSecondary },
    pageIconSize: 9,
    formatter: (name: string) => truncate(name),
    tooltip: { show: true, formatter: (item: { name: string }) => escape(item.name) },
    selectedMode: false,
  };
}

export const grid = (extra: Record<string, unknown> = {}) => ({ left: 4, right: 12, top: 24, bottom: 4, outerBoundsMode: "same", outerBoundsContain: "axisLabel", ...extra });

const axisText = (view: ChartView) => ({ color: view.palette.textSecondary, fontSize: 11 });

export function categoryAxis(view: ChartView, data: string[], extra: Record<string, unknown> = {}, label: Record<string, unknown> = {}) {
  return {
    type: "category",
    data,
    axisLine: { show: true, lineStyle: { color: view.palette.gridLine } },
    axisTick: { show: false },
    axisLabel: { ...axisText(view), hideOverlap: true, width: 96, overflow: "truncate", margin: 8, ...label },
    ...extra,
  };
}

// Pocas columnas con nombre: en dos lineas, partidas por palabras, antes que
// cortado.
export function wrapped(room: number) {
  const fits = Math.max(4, Math.floor(room / 6));
  const format = (text: string) => {
    const lines: string[] = [];
    for (const word of text.split(/\s+/)) {
      const last = lines.at(-1);
      if (last !== undefined && last.length + word.length < fits) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    if (lines.length > 2) lines.splice(1, lines.length - 1, lines.slice(1).join(" "));
    return lines.map((line) => truncate(line, fits)).join("\n");
  };
  return { interval: 0, hideOverlap: false, overflow: "none", lineHeight: 13, width: undefined, formatter: format };
}

// Fechas y meses no se cortan: los que no caben, se saltan.
export const timeLabel = (time: boolean, room: number) => (time ? { width: undefined, overflow: "none" } : { width: Math.max(40, room) });

export function valueAxis(view: ChartView, extra: Record<string, unknown> = {}) {
  return {
    type: "value",
    splitNumber: 2,
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: view.palette.gridLine, width: 1 } },
    axisLabel: { ...axisText(view), hideOverlap: true, formatter: compact(view), margin: 8 },
    ...extra,
  };
}

// El nombre de un eje de numeros, encima y a la izquierda, discreto.
export const axisName = (view: ChartView, name: string, extra: Record<string, unknown> = {}) => ({
  name: truncate(name, 32),
  nameTextStyle: { ...axisText(view), align: "left" },
  nameGap: 8,
  ...extra,
});

export const label = (view: ChartView, extra: Record<string, unknown> = {}) => ({ show: true, color: view.palette.textPrimary, fontSize: 11, fontFamily: view.font, textBorderWidth: 0, ...extra });

// La separacion de 2 px entre rellenos: un borde del color del fondo.
export const gap = (view: ChartView) => ({ borderColor: view.palette.surfaceContent, borderWidth: 1 });

export function base(view: ChartView) {
  return {
    animation: !view.still,
    // Sin animacion de entrada: WebKitGTK no repinta bien sus recortes.
    animationDuration: 0,
    animationDurationUpdate: 400,
    animationEasingUpdate: "cubicOut",
    color: view.colors,
    textStyle: { fontFamily: view.font, color: view.palette.textSecondary },
  };
}
