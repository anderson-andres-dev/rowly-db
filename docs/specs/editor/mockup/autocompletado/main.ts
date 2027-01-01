import "@fontsource-variable/inter/wght.css";
import { acceptCompletion, autocompletion, completionStatus, currentCompletions, selectedCompletion, selectedCompletionIndex, setSelectedCompletion, startCompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState, Prec, StateEffect, StateField } from "@codemirror/state";
import { drawSelection, EditorView, keymap, lineNumbers, showTooltip, tooltips, type Tooltip } from "@codemirror/view";
import { completionDisplay, type SqlCompletion } from "$lib/editor/completionDisplay";
import { buildTabCompletionKeymap } from "$lib/editor/indentation";
import { buildCmTheme } from "$lib/theming/codemirrorTheme";
import { palettes } from "$lib/theming/palettes";
import { initThemeEffects, themeChoice } from "$lib/theming/theme";
import { localePreference } from "$lib/i18n";
import "$lib/styles/tokens.css";
import "$lib/styles/syntax.css";
import "$lib/styles/native.css";
import "$lib/sqlEditorIcons.css";
import "./page.css";
import { groups, icons, keys, rules, type Case } from "./cases";
import { sqlLexical, statementIndex } from "$lib/editor/statementIndex";
import { engine, language } from "./catalog";
import { marks, offline, proposed, proposedOffline, today } from "./proposal";

const query = new URLSearchParams(location.search);
const scheme = query.get("tema") === "claro" ? "light" : "dark";
const showToday = query.get("ver") === "hoy";
try { localStorage.removeItem("khipu:completion-usage"); } catch { /* sin almacenamiento */ }
localePreference.set("es");
themeChoice.set({ family: "rowly", scheme });
initThemeEffects();

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const retry = StateEffect.define<null>();
const statusField = (kind: "loading" | "failed", pos: number) => StateField.define<Tooltip | null>({
  create: () => ({ pos, create: () => {
    const dom = el("div", "cm-tooltip-autocomplete status");
    dom.append(el("span", kind === "loading" ? "spinner" : "warn"), el("span", "", kind === "loading" ? "Leyendo las tablas…" : "No se pudieron leer las tablas."));
    if (kind === "failed") dom.append(el("kbd", "", "Ctrl+Espacio"), el("span", "", "reintenta"));
    return { dom };
  } }),
  update: (value, tr) => (tr.docChanged || tr.effects.some((e) => e.is(retry)) ? null : value),
  provide: (field) => showTooltip.from(field),
});

// Shift+Enter: marca la columna elegida y vuelve a pintar la misma lista.
function toggleMark(view: EditorView): boolean {
  const option = selectedCompletion(view.state);
  if (showToday || !option?.type?.startsWith("column") || completionStatus(view.state) !== "active") return false;
  const index = selectedCompletionIndex(view.state)!;
  const now = marks.get(view.state.doc) ?? [];
  marks.set(view.state.doc, now.includes(option.label) ? now.filter((name) => name !== option.label) : [...now, option.label]);
  reopen(view, index);
  return true;
}
function reopen(view: EditorView, index: number) {
  startCompletion(view);
  setTimeout(() => view.dispatch({ effects: setSelectedCompletion(index) }), 60);
}
function acceptMarked(view: EditorView): boolean {
  const marked = marks.get(view.state.doc);
  if (!marked?.length || currentCompletions(view.state).length === 0) return false;
  const pos = view.state.selection.main.head;
  const word = /(?:(\w+)\.)?\w*$/.exec(view.state.sliceDoc(0, pos))!;
  const insert = marked.map((name) => (word[1] ? `${word[1]}.${name}` : name)).join(", ");
  view.dispatch({ changes: { from: pos - word[0].length, to: pos, insert }, selection: { anchor: pos - word[0].length + insert.length }, userEvent: "input.complete" });
  return true;
}

const display = {
  ...completionDisplay,
  addToOptions: [...completionDisplay.addToOptions, {
    position: 10,
    render(option: SqlCompletion, state: EditorState) {
      const marked = marks.get(state.doc);
      if (!marked?.length || !option.type?.startsWith("column")) return null;
      const at = marked.indexOf(option.label);
      return el("span", "mark", at < 0 ? "" : String(at + 1));
    },
  }],
};

function mount(parent: HTMLElement, item: Pick<Case, "doc" | "row" | "marked" | "closed" | "status" | "explicit" | "offline">, tooltipParent: HTMLElement, space?: () => DOMRect): EditorView {
  const source = item.offline ? (showToday ? offline : proposedOffline) : showToday ? today : proposed;
  const at = item.doc.indexOf("|");
  // Salvo a pedido, la ultima letra se escribe: la lista sale (o no) sola.
  const live = !item.explicit && (!item.status || showToday);
  const full = item.doc.replace("|", "");
  const status = item.status && !showToday ? statusField(item.status, at) : undefined;
  const view = new EditorView({ parent, state: EditorState.create({
    doc: live ? full.slice(0, at - 1) + full.slice(at) : full,
    selection: { anchor: live ? at - 1 : at },
    extensions: [
      lineNumbers(), drawSelection(), history(), language, sqlLexical.of(engine.lexical),
      // Con el indice, hoy la sentencia pierde su espacio final y la lista no
      // sale tras "JOIN " ni "ON ": la propuesta se muestra sin ese fallo.
      showToday || item.doc.includes(";") ? statementIndex : [], buildCmTheme(palettes.rowly[scheme]!.editor, scheme),
      Prec.highest(keymap.of([{ key: "Enter", run: (v) => !showToday && acceptMarked(v), shift: toggleMark }])),
      buildTabCompletionKeymap(true), keymap.of([...defaultKeymap, ...historyKeymap]),
      autocompletion({ ...display, override: [status ? (context) => (context.state.field(status, false) ? null : source(context)) : source], closeOnBlur: false }),
      tooltips({ parent: tooltipParent, position: "absolute", tooltipSpace: space ?? (() => new DOMRect(tooltipParent.getBoundingClientRect().left, -1e5, tooltipParent.clientWidth, 2e5)) }),
      status ? [status, Prec.highest(keymap.of([{ key: "Ctrl-Space", run: (v) => { if (!v.state.field(status)) return false; v.dispatch({ effects: retry.of(null) }); return startCompletion(v); } }]))] : [],
    ],
  }) });
  if (live) view.dispatch({ changes: { from: at - 1, insert: full[at - 1] }, selection: { anchor: at }, userEvent: "input.type" });
  else if (item.explicit) startCompletion(view);
  if (!showToday && item.marked) marks.set(view.state.doc, item.marked);
  if (item.row) setTimeout(() => currentCompletions(view.state).length > item.row! && view.dispatch({ effects: setSelectedCompletion(item.row!) }), 450);
  return view;
}

const views: EditorView[] = [];
const app = document.getElementById("app")!;
const link = (text: string, change: Record<string, string>, current: boolean) => {
  const a = el("a", "", text);
  const next = new URLSearchParams(query);
  for (const [key, value] of Object.entries(change)) next.set(key, value);
  a.href = `?${next}${location.hash}`;
  if (current) a.setAttribute("aria-current", "true");
  return a;
};
const pair = (...links: HTMLElement[]) => { const box = el("div", "pair"); box.append(...links); return box; };
const header = el("header");
header.append(el("h1", "", "Autocompletado"), pair(link("Propuesta", { ver: "propuesta" }, !showToday), link("Hoy", { ver: "hoy" }, showToday)), pair(link("Oscuro", { tema: "oscuro" }, scheme === "dark"), link("Claro", { tema: "claro" }, scheme === "light")));
app.append(header, el("p", "lead", "Este es el editor de la app, con su lista y sus iconos. Puedes escribir en cada ejemplo. «Hoy» muestra el mismo caso como está ahora."));

app.append(el("h2", "", "Reglas"));
const ruleList = el("ol");
ruleList.append(...rules.map((rule) => el("li", "", rule)));
const legend = el("div", "sql-editor legend");
for (const [type, name] of icons) { const item = el("span"); item.append(el("span", `cm-completionIcon cm-completionIcon-${type}`), name); legend.append(item); }
app.append(ruleList, el("h2", "", "Iconos"), legend);

const STATE = { ya: "Ya funciona", cambia: "Mejora", nuevo: "Nuevo" };
let number = 0;
for (const group of groups) {
  app.append(el("h2", "", group.title));
  for (const item of group.cases) {
    number += 1;
    const row = el("section", "case");
    row.id = `caso-${number}`;
    const text = el("div");
    const title = el("h3", "", `${number}. ${item.title}`);
    title.append(el("span", `state ${item.state}`, STATE[item.state]));
    const facts = el("dl");
    for (const [name, value] of [["Cuándo", item.when], ["Qué ves", item.see], [item.closed ? "Enter" : "Al elegir", item.pick], ["Nunca", item.never]]) if (value) facts.append(el("dt", "", name), el("dd", "", value));
    text.append(title, facts);
    const box = el("div", "sql-editor console");
    const reset = el("button", "reset", "Repetir");
    reset.hidden = true;
    let view: EditorView;
    const open = () => {
      box.replaceChildren();
      view = mount(box, item, box);
      views.push(view);
      const first = view.state.doc;
      const watch = setInterval(() => { if (!view.dom.isConnected) return clearInterval(watch); reset.hidden = view.state.doc === first; if (reset.hidden) fit(); }, 200);
    };
    const fit = () => {
      box.style.setProperty("--pane", `${box.clientWidth}px`);
      const tip = box.querySelector(".cm-tooltip")?.getBoundingClientRect();
      const need = tip && tip.top > -5000 ? tip.bottom - box.getBoundingClientRect().top + 12 : 0;
      if (need > box.offsetHeight) box.style.minHeight = `${need}px`;
    };
    reset.onclick = () => { open(); view.focus(); };
    open();
    const side = el("div", "side");
    side.append(box, reset);
    row.append(text, side);
    app.append(row);
  }
}

// El tamaño: una ventana con dos consolas y su resultado debajo.
app.append(el("h2", "", "Consolas pequeñas"));
const sizeRules = el("ol");
sizeRules.append(...["Ancho: nunca más que la consola. Si no cabe todo, se quita primero lo de la derecha y después el origen. El nombre se ve siempre.", "Alto: ocho filas si caben en la consola. Si no, cuatro, encima de lo que haya debajo.", "Lugar: bajo el cursor. Si abajo no hay espacio en la ventana, arriba.", "El SQL entero sigue abajo y parte la línea antes del ON."].map((rule) => el("li", "", rule)));
const sizes = el("div", "pair");
const win = el("div", "sql-editor window");
const pane = el("div", "pane");
const grid = el("div", "result");
const heads = ["venta_id", "cliente_id", "estado", "total", "fecha", "vendedor_id"];
grid.append(...heads.map((h) => el("b", "", h)), ...Array.from({ length: 15 }, (_, i) => [`${1001 + i}`, `${40 + i * 3}`, ["pagada", "pendiente", "anulada"][i % 3], (i * 17.5 + 20).toFixed(2), `2026-12-${10 + i}`, `${1 + (i % 4)}`]).flat().map((v) => el("span", "", v)));
win.append(grid, pane);
app.append(sizeRules, sizes, win, el("p", "hint", "Arrastra la esquina de la consola. Mantén Ctrl para ver lo que queda detrás."));
const inner = mount(pane, { doc: "SELECT *\nFROM ventas v\njo|", row: 1 }, win, () => { const p = pane.getBoundingClientRect(), w = win.getBoundingClientRect(); return new DOMRect(p.left + 4, w.top, p.width - 8, w.height); });
const adapt = () => {
  const { offsetWidth: width, offsetHeight: height } = pane;
  if (!showToday) {
    win.style.setProperty("--pane", `${width - 8}px`);
    win.classList.toggle("narrow", width < 520);
    win.classList.toggle("short", height < 300);
  }
  inner.requestMeasure();
  inner.dispatch({});
};
const presets: [string, number, number][] = [["Grande", 820, 320], ["Mediana", 430, 150], ["Baja", 900, 84], ["Mínima", 240, 84]];
for (const [name, width, height] of presets) {
  const button = el("button", "", name);
  button.onclick = () => { pane.style.width = `${width}px`; pane.style.height = `${height}px`; for (const other of sizes.children) other.setAttribute("aria-pressed", String(other === button)); };
  sizes.append(button);
}
new ResizeObserver(adapt).observe(pane);
(sizes.children[Number(query.get("consola") ?? 1)] as HTMLElement).click();

app.append(el("h2", "", "Teclas"));
const table = el("dl", "keys");
for (const [key, what] of keys) { const dt = el("dt"); dt.append(el("kbd", "", key)); table.append(dt, el("dd", "", what)); }
app.append(table);

// Ctrl sostenido, no el de un atajo.
let hold: ReturnType<typeof setTimeout> | undefined;
const release = () => { clearTimeout(hold); document.body.classList.remove("peek"); };
addEventListener("keydown", (event) => { if (event.key !== "Control") release(); else if (!event.repeat) hold = setTimeout(() => document.body.classList.add("peek"), 250); });
addEventListener("keyup", release);
addEventListener("blur", release);
void acceptCompletion;
if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
// Para comprobar sin mirar la pantalla: lo que se ve y lo que escribe Enter.
Object.assign(window, { dump: () => [...document.querySelectorAll(".case")].map((c, i) => {
  const rows = [...c.querySelectorAll("li")].slice(0, 9).map((li) => (li.hasAttribute("aria-selected") ? "*" : "") + li.innerText.replace(/\s+/g, " ").trim()).join(" | ") || c.querySelector(".status")?.textContent || "(cerrada)";
  const info = (c.querySelector(".cm-completionInfo") as HTMLElement)?.innerText.replace(/\s+/g, " ") ?? "";
  if (currentCompletions(views[i].state).length && !(!showToday && acceptMarked(views[i]))) acceptCompletion(views[i]);
  const { doc, selection } = views[i].state;
  return `${c.querySelector("h3")!.textContent} => ${rows}${info && ` ## ${info}`}\n      ${`${doc.sliceString(0, selection.main.head)}|${doc.sliceString(selection.main.head)}`.replace(/\n/g, "⏎")}`;
}).join("\n") });
