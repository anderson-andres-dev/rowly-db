// El bloque de dibujo: SVG del agente, para lo que las piezas no cubren. Se
// lee como XML y se vuelve a escribir solo con lo permitido; si algo no lo
// esta, se rechaza entero y se dice que. Lo que sale va ademas en un iframe
// con sandbox y su propia CSP (components/report/Drawing.svelte).
//
// Solo SVG, sin HTML: asi se puede comprobar sin montarlo que nada se corta,
// que los textos no se pisan y que los colores son los del tema.

export const DRAWING_COLORS = [
  "text-primary", "text-secondary", "accent", "success", "warning", "danger", "surface-content", "control-border",
  "syntax-key", "syntax-string", "syntax-number", "syntax-keyword",
] as const;
// Los que se leen como texto sobre el fondo (contraste comprobado en los temas).
const TEXT_COLORS = new Set(["text-primary", "text-secondary", "accent"]);

const ELEMENTS = new Set([
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "title", "desc",
  "defs", "linearGradient", "stop", "clipPath", "marker", "style",
]);
const ATTRIBUTES = new Set([
  "id", "class", "d", "x", "y", "x1", "y1", "x2", "y2", "dx", "dy", "cx", "cy", "r", "rx", "ry", "width", "height", "points",
  "transform", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset",
  "opacity", "fill-opacity", "stroke-opacity", "fill-rule", "font-size", "font-weight", "text-anchor", "dominant-baseline",
  "viewBox", "xmlns", "offset", "stop-color", "stop-opacity", "gradientUnits", "gradientTransform", "clip-path",
  "marker-end", "marker-start", "markerWidth", "markerHeight", "refX", "refY", "orient", "pathLength",
]);
const COLOR_ATTRIBUTES = new Set(["fill", "stroke", "stop-color"]);
const PROPERTIES = new Set([
  "animation", "animation-name", "animation-duration", "animation-delay", "animation-timing-function",
  "animation-iteration-count", "animation-fill-mode", "animation-direction", "opacity", "transform", "transform-origin",
  "transform-box", "stroke-dasharray", "stroke-dashoffset",
]);
const MAX_ELEMENTS = 300;
const MIN_FONT = 11;

const LOCAL_URL = /^url\(#[A-Za-z][\w-]*\)$/;
const VARIABLE = /^var\(--([a-z-]+)\)$/;

function colorProblem(name: string, value: string): string | null {
  if (value === "none" || (name !== "stop-color" && LOCAL_URL.test(value))) return null;
  const variable = VARIABLE.exec(value)?.[1];
  return variable && (DRAWING_COLORS as readonly string[]).includes(variable) ? null : `${name}="${value.slice(0, 40)}" must be var(--name) with a color of the guide.`;
}

function styleProblems(css: string): string[] {
  if (/[\\@<]/.test(css.replace(/@keyframes\s+[A-Za-z][\w-]*\s*\{/g, "{")) || /url|expression|import|\/\*/i.test(css)) {
    return ["<style> allows only .class rules and @keyframes, without comments, escapes or url."];
  }
  const problems: string[] = [];
  const body = css.replace(/@keyframes\s+[A-Za-z][\w-]*\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g, (_all, frames: string) => {
    for (const [, selector] of frames.matchAll(/([^{}]*)\{/g)) {
      if (!/^\s*(from|to|\d{1,3}%)(\s*,\s*(from|to|\d{1,3}%))*\s*$/.test(selector)) problems.push("a @keyframes step must be from, to or a percentage.");
    }
    return frames.replace(/[^{}]*\{/g, ".k{");
  });
  const rest = body.replace(/([^{}]*)\{([^{}]*)\}/g, (_all, selector: string, block: string) => {
    if (!/^\s*\.[A-Za-z][\w-]*(\s*,\s*\.[A-Za-z][\w-]*)*\s*$/.test(selector)) problems.push(`"${selector.trim().slice(0, 40)}": only .class selectors.`);
    for (const declaration of block.split(";")) {
      const [name, ...value] = declaration.split(":");
      if (name.trim() === "" && value.length === 0) continue;
      if (!PROPERTIES.has(name.trim())) problems.push(`"${name.trim().slice(0, 40)}" is not allowed in <style>.`);
      else if (!/^[\w\s.,%()+-]+$/.test(value.join(":"))) problems.push(`the value of "${name.trim()}" is not allowed.`);
    }
    return "";
  });
  if (rest.trim() !== "") problems.push("<style> could not be read.");
  return problems;
}

interface Box {
  text: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const number = (element: Element, name: string, fallback = 0) => {
  const value = Number.parseFloat(element.getAttribute(name) ?? "");
  return Number.isFinite(value) ? value : fallback;
};

function inherited(element: Element, name: string): string | null {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const value = at.getAttribute(name);
    if (value !== null) return value;
  }
  return null;
}

// Solo traslados: con giros o escalas no se estima, y el texto no se comprueba.
function shift(element: Element): [number, number] | null {
  let [x, y] = [0, 0];
  for (let at: Element | null = element; at; at = at.parentElement) {
    const transform = at.getAttribute("transform")?.trim();
    if (!transform) continue;
    const match = /^translate\(\s*(-?[\d.]+)(?:[\s,]+(-?[\d.]+))?\s*\)$/.exec(transform);
    if (!match) return null;
    x += Number(match[1]);
    y += Number(match[2] ?? 0);
  }
  return [x, y];
}

function parse(svg: string): Element | string {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = parsed.documentElement;
  if (!root || parsed.querySelector("parsererror") || root.localName !== "svg") return "it is not a well-formed <svg>.";
  // Un comentario de XML no termina donde uno de HTML: lo de dentro se
  // escaparia de la revision al montarlo.
  const hidden = NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_CDATA_SECTION | NodeFilter.SHOW_PROCESSING_INSTRUCTION;
  if (parsed.doctype || parsed.createTreeWalker(parsed, hidden).nextNode()) return "no doctype, comments, CDATA or processing instructions.";
  return root;
}

export function checkDrawing(svg: string): string[] {
  const root = parse(svg);
  if (typeof root === "string") return [root];
  const problems: string[] = [];
  const all = [root, ...root.querySelectorAll("*")];
  if (all.length > MAX_ELEMENTS) return [`over ${MAX_ELEMENTS} elements.`];
  const view = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (view.length !== 4 || view.some((value) => !Number.isFinite(value)) || view[0] !== 0 || view[1] !== 0) return ['it needs viewBox="0 0 width height".'];
  const [, , width, height] = view;
  if (width < 200 || width > 1200 || height < 60 || height > 800) problems.push("viewBox: 200 to 1200 wide and 60 to 800 high.");

  const boxes: Box[] = [];
  for (const element of all) {
    const name = element.localName;
    if (!ELEMENTS.has(name) || (element.namespaceURI !== "http://www.w3.org/2000/svg" && element.namespaceURI !== null && element.namespaceURI !== "")) {
      problems.push(`<${name}> is not allowed.`);
      continue;
    }
    for (const attribute of element.attributes) {
      const value = attribute.value.trim();
      if (!ATTRIBUTES.has(attribute.name)) problems.push(`${attribute.name} is not allowed in <${name}>.`);
      else if (COLOR_ATTRIBUTES.has(attribute.name)) {
        const problem = colorProblem(attribute.name, value);
        if (problem) problems.push(problem);
      } else if (/url\(/i.test(value) && !LOCAL_URL.test(value)) problems.push(`${attribute.name}: only url(#id).`);
    }
    if (name === "style") problems.push(...styleProblems(element.textContent ?? ""));
    if (name !== "text") continue;
    const text = (element.textContent ?? "").trim();
    const size = Number.parseFloat(inherited(element, "font-size") ?? "14");
    if (size < MIN_FONT) problems.push(`"${text.slice(0, 30)}": font-size under ${MIN_FONT}.`);
    const fill = VARIABLE.exec(inherited(element, "fill")?.trim() ?? "")?.[1];
    if (!fill || !TEXT_COLORS.has(fill)) problems.push(`"${text.slice(0, 30)}": text must use fill var(--text-primary), var(--text-secondary) or var(--accent).`);
    const moved = shift(element);
    if (!moved || element.querySelector("tspan")) continue;
    const wide = [...text].length * size * 0.56;
    const anchor = inherited(element, "text-anchor");
    const left = number(element, "x") + moved[0] - (anchor === "middle" ? wide / 2 : anchor === "end" ? wide : 0);
    const middle = ["middle", "central"].includes(inherited(element, "dominant-baseline") ?? "");
    const bottom = number(element, "y") + moved[1] + size * (middle ? 0.5 : 0.2);
    const box = { text, left, right: left + wide, top: bottom - size, bottom };
    if (box.left < -1 || box.right > width + 1 || box.top < -1 || box.bottom > height + 1) problems.push(`"${text.slice(0, 30)}" is cut by the edge.`);
    for (const other of boxes) {
      if (box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom) {
        problems.push(`"${text.slice(0, 30)}" overlaps "${other.text.slice(0, 30)}".`);
      }
    }
    boxes.push(box);
  }
  return [...new Set(problems)].slice(0, 8);
}

// El ancho y alto del dibujo y su texto, escrito de nuevo desde el arbol ya
// comprobado. null si no pasa.
export function drawingMarkup(svg: string): { width: number; height: number; markup: string } | null {
  if (checkDrawing(svg).length > 0) return null;
  const root = parse(svg) as Element;
  const [, , width, height] = root.getAttribute("viewBox")!.trim().split(/[\s,]+/).map(Number);
  return { width, height, markup: new XMLSerializer().serializeToString(root) };
}

export const DRAWING_GUIDE = {
  format: 'One <svg viewBox="0 0 width height"> of 200-1200 x 60-800 units. Rowly DB scales it to the width of the report. No comments or CDATA. For a full-width piece, 960 x 320 reads well.',
  elements: [...ELEMENTS].join(", "),
  colors: `Only var(--name), so it follows the theme: ${DRAWING_COLORS.join(", ")}. Text uses text-primary, text-secondary or accent. For a soft fill, use fill-opacity 0.18.`,
  text: `font-size ${MIN_FONT} or more (14 is body text, 20 a heading); the font is the one of Rowly DB. Leave room: a translation or another font is wider. Rowly DB rejects text that is cut or overlaps.`,
  motion: "Optional <style> with .class rules and @keyframes, only for opacity, transform and stroke-dash*. Short entrances; nothing that loops forever. It is off when the user prefers reduced motion.",
  notAllowed: "Scripts, events, links, images, foreignObject, external URLs, style attributes, fixed colors.",
  data: "Do not write row values in it: they would not change with the parameters. Use the other pieces for data.",
};
