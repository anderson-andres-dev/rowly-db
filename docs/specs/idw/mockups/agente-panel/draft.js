// Cambios pendientes: se acumulan (celdas, filas nuevas, filas eliminadas, del
// usuario o del agente), se revisan y solo entonces se aplican.
const emptyDraft = () => ({ edits: {}, added: [], deleted: {} });
const copyDraft = (d) => ({ edits: { ...d.edits }, added: d.added.map((r) => ({ ...r })), deleted: { ...d.deleted } });
const count = () => Object.keys(S.d.edits).length + S.d.added.length + Object.keys(S.d.deleted).length;
const changes = () => plural(count(), "cambio", "cambios");

function change(fn) {
  const next = copyDraft(S.d);
  fn(next);
  S.past.push(S.d); S.future = []; S.d = next;
  render();
}
function undo() { if (S.past.length) { S.future.push(S.d); S.d = S.past.pop(); if (!count()) S.review = false; render(); } }
function redo() { if (S.future.length) { S.past.push(S.d); S.d = S.future.pop(); render(); } }
function discard() { change((d) => Object.assign(d, emptyDraft())); S.review = false; render(); }
function apply() {
  if (!count()) return;
  const n = count();
  for (const [key, e] of Object.entries(S.d.edits)) { const [id, col] = key.split("|"); const row = S.rows.find((r) => String(r.id) === id); if (row) row[col] = e.v; }
  S.rows = S.rows.filter((r) => !S.d.deleted[r.id]);
  let next = Math.max(...S.rows.map((r) => r.id));
  for (const r of S.d.added) S.rows.push({ ...r, id: ++next });
  S.news.push(`Vi que aplicaste ${plural(n, "cambio", "cambios")}.`);
  Object.assign(S, { d: emptyDraft(), past: [], future: [], review: false, confirm: false, selected: new Set(), applied: n });
  render();
  setTimeout(() => { S.applied = 0; render(); }, 2200);
}
function addRow() {
  change((d) => d.added.unshift({ id: "nuevo", nombre: null, email: null, ciudad: null, segmento: "minorista", creado_en: null, by: "Tú" }));
}
function deleteSelected() {
  const ids = [...S.selected];
  S.selected = new Set();
  change((d) => { for (const id of ids) { d.deleted[id] = "Tú"; for (const key in d.edits) if (key.startsWith(id + "|")) delete d.edits[key]; } });
}

const show = (v) => (v === null || v === undefined || v === "" ? '<span class="null">NULL</span>' : String(v).replace(/</g, "&lt;"));
const quote = (v) => (v === null || v === "" ? "NULL" : typeof v === "number" ? v : `'${String(v).replace(/'/g, "''")}'`);
function statements() {
  const out = [], byRow = {};
  for (const [key, e] of Object.entries(S.d.edits)) { const [id, col] = key.split("|"); (byRow[id] ||= []).push(`    ${col} = ${quote(e.v)}`); }
  for (const id in byRow) out.push(`UPDATE public.clientes\nSET\n${byRow[id].join(",\n")}\nWHERE\n    id = ${id};`);
  for (const r of S.d.added) {
    const cols = Object.keys(r).filter((c) => c !== "id" && c !== "by" && r[c] !== null);
    out.push(`INSERT INTO public.clientes\n    (${cols.join(", ")})\nVALUES\n    (${cols.map((c) => quote(r[c])).join(", ")});`);
  }
  const gone = Object.keys(S.d.deleted);
  if (gone.length) out.push(`DELETE FROM public.clientes\nWHERE\n    id IN (${gone.join(", ")});`);
  return out.join("\n\n");
}
const paintSql = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/('(?:[^']|'')*')|\b(\d+(?:\.\d+)?)\b|\b(SELECT|FROM|WHERE|AND|ORDER BY|DESC|UPDATE|SET|INSERT INTO|VALUES|DELETE FROM|IN|NULL)\b/g,
    (all, str, num) => `<span class="${str ? "str" : num ? "num" : "kw"}">${all}</span>`);
const sqlBlock = () => `<pre class="rsql">${paintSql(statements()).split("\n").map((l) => `<span class="row">${l || " "}</span>`).join("")}</pre>`;

// La revision es la misma cuadricula con las filas que cambian: se reconocen
// por sus propias columnas, sin elegir cual las identifica.
function review() {
  const box = el('<div class="reviewing"></div>');
  if (S.view === "sql") box.append(el(sqlBlock()));
  else {
    const head = HEADS.clientes, grid = el('<div class="grid"><table class="data"><thead><tr><th></th></tr></thead><tbody></tbody></table></div>');
    for (const h of head) grid.querySelector("thead tr").append(el(`<table><thead><tr><th class="${isNumber(h) ? "r" : ""} ${h === "id" ? "key" : ""}"><div><span class="col">${typeIcon(h)}<span>${h}</span></span></div></th></tr></thead></table>`).querySelector("th"));
    grid.querySelector("thead tr").append(el('<table><thead><tr><th class="end" aria-label="Quitar"></th></tr></thead></table>').querySelector("th"), Object.assign(document.createElement("th"), { className: "fill" }));
    const line = (kind, ic, values, revert) => {
      const tr = el(`<tr class="${kind}"><td class="mark">${icon(ic)}</td>${values.map((v, i) => `<td class="${v.edit ? "edit" : ""} ${isNumber(head[i]) ? "r" : ""}" ${v.by ? `data-tip="${v.by === "Agente" ? S.name : "Tú"}"` : ""}>${v.html}</td>`).join("")}<td class="end"></td><td class="fill"></td></tr>`);
      tr.querySelector(".end").append(ib(icon("undo-2"), "Quitar", () => { change(revert); if (!count()) set({ review: false }); }));
      grid.querySelector("tbody").append(tr);
    };
    S.d.added.forEach((r, i) => line("ins", "plus", head.map((h) => ({ html: show(h === "id" ? null : r[h]) })), (d) => d.added.splice(i, 1)));
    for (const row of S.rows) {
      if (S.d.deleted[row.id]) line("del", "trash", head.map((h) => ({ html: show(row[h]) })), (d) => delete d.deleted[row.id]);
      else if (head.some((h) => S.d.edits[`${row.id}|${h}`])) line("upd", "pencil", head.map((h) => {
        const e = S.d.edits[`${row.id}|${h}`];
        return e ? { edit: true, by: e.by, html: `<s>${show(row[h])}</s> ${show(e.v)}` } : { html: show(row[h]) };
      }), (d) => head.forEach((h) => delete d.edits[`${row.id}|${h}`]));
    }
    box.append(grid);
  }
  box.append(reviewFooter());
  return box;
}
// Mismo pie que la cuadricula: volver a la izquierda, decidir a la derecha
function reviewFooter() {
  const f = el('<div class="foot"><div class="left"></div><div></div><div class="right"></div></div>');
  const [left, , right] = f.children;
  const views = el('<div class="seg" role="tablist"></div>');
  for (const [id, text] of [["list", "Filas"], ["sql", "SQL"]]) {
    const b = el(`<button role="tab" aria-selected="${S.view === id}">${text}</button>`);
    b.onclick = () => set({ view: id });
    views.append(b);
  }
  left.append(ib(icon("arrow-left"), "Volver", () => set({ review: false }), "", "", { keys: "Esc" }), views);
  right.append(el(`<strong class="pending">${changes()}</strong>`),
    ib(icon("undo-2"), "Deshacer", undo, S.past.length ? "" : "disabled", "", { keys: "Ctrl+Z" }),
    ib(icon("redo-2"), "Rehacer", redo, S.future.length ? "" : "disabled", "", { keys: "Ctrl+Shift+Z" }),
    ib("Descartar", "Descartar", discard),
    ib("Aplicar", "Aplicar", () => set({ confirm: true }), "", "primary", { keys: "Ctrl+Enter" }));
  return f;
}

// Confirmar: donde se escribe, cuanto y el SQL exacto
function confirmModal() {
  const gone = Object.keys(S.d.deleted).length, edited = new Set(Object.keys(S.d.edits).map((k) => k.split("|")[0])).size, added = S.d.added.length;
  const shade = el(`<div class="shade"><div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="mt">
    <h3 id="mt">Aplicar ${changes()}</h3>
    <div class="where"><span>${icon("database")}Tienda</span><span class="env">local</span><span>${icon("table")}public.clientes</span></div>
    <div class="effect">${added ? `<span class="ins">${icon("plus")}${plural(added, "fila nueva", "filas nuevas")}</span>` : ""}${edited ? `<span class="upd">${icon("pencil")}${plural(edited, "fila editada", "filas editadas")}</span>` : ""}${gone ? `<span class="del">${icon("trash")}${plural(gone, "fila eliminada", "filas eliminadas")}</span>` : ""}</div>
    ${sqlBlock()}<div class="buttons"></div></div></div>`);
  const no = ib("Cancelar", "Cancelar", () => set({ confirm: false }), "", "tonal", { keys: "Esc" });
  const yes = ib("Confirmar", "Confirmar", apply, "", gone ? "primary danger" : "primary");
  shade.querySelector(".buttons").append(no, yes);
  shade.onmousedown = (e) => { if (e.target === shade) set({ confirm: false }); };
  shade.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Escape") set({ confirm: false });
    if (e.key === "Tab") { e.preventDefault(); (document.activeElement === yes ? no : yes).focus(); }
  };
  setTimeout(() => (gone ? no : yes).focus());
  return shade;
}

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input") || menu || S.confirm) return;
  const key = e.key.toLowerCase();
  if (key === "escape" && S.review) return set({ review: false });
  if (!e.ctrlKey) return;
  if (key === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  if (key === "enter" && count()) { e.preventDefault(); S.review ? set({ confirm: true }) : set({ review: true, view: "list" }); }
});
