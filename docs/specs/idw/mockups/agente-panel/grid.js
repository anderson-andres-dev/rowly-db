// La cuadricula: una sola vista para la persona y para el agente. Los dos
// filtran, ordenan y editan igual, y el estado se ve en la propia columna.
const PAGE_SIZES = [10, 100, 250, 500, 1000];
const HEADS = { clientes: ["id", "nombre", "email", "ciudad", "segmento", "creado_en"], pedidos: ["id", "cliente_id", "total", "estado"], productos: ["id", "sku", "nombre", "precio"] };
const others = {
  pedidos: Array.from({ length: 18 }, (_, i) => ({ id: i + 1, cliente_id: (i * 7) % 32 + 1, total: ((i * 37) % 400 + 24).toFixed(2), estado: ["pagado", "pendiente", "cancelado"][i % 3] })),
  productos: Array.from({ length: 14 }, (_, i) => ({ id: i + 1, sku: "MON-" + (20 + i), nombre: "Producto " + (i + 1), precio: (99 + i * 15).toFixed(2) })),
};
const emptyView = () => ({ filters: {}, sort: null, search: "" });
const view = () => (S.views[S.tab] ||= emptyView());
const dataRows = () => (S.tab === "clientes" ? S.rows : others[S.tab] || []);
const current = (r, col) => (S.tab === "clientes" ? S.d.edits[`${r.id}|${col}`]?.v ?? r[col] : r[col]);
const filtered = () => Object.keys(view().filters).length > 0 || !!view().search;

// El icono de cada columna dice su tipo; los numeros se alinean a la derecha
const typeOf = (col) => COLUMNS[S.tab]?.find((c) => c.startsWith(col + " "))?.split(" ")[1];
const isNumber = (col) => ["int", "numeric"].includes(typeOf(col));
const typeIcon = (col) => icon(col === "id" ? "key-round" : isNumber(col) ? "hash" : typeOf(col) === "datetime" ? "calendar" : "type");

// Las filas que cumplen la vista, en su orden
function visible() {
  const v = view(), needle = v.search.toLowerCase();
  let rows = dataRows().filter((r) => Object.entries(v.filters).every(([c, val]) => String(r[c]) === val));
  if (needle) rows = rows.filter((r) => HEADS[S.tab].some((c) => String(r[c] ?? "").toLowerCase().includes(needle)));
  if (v.sort) rows = [...rows].sort((a, b) => String(a[v.sort.col] ?? "").localeCompare(String(b[v.sort.col] ?? ""), "es", { numeric: true }) * v.sort.dir);
  return rows;
}
function pageRows() {
  const all = visible();
  if (S.offset >= all.length) S.offset = 0;
  const added = S.tab === "clientes" && S.offset === 0 ? S.d.added : [];
  return [...added, ...all.slice(S.offset, S.offset + S.size_)];
}

// Cada cambio de vista se puede deshacer, venga de quien venga
function look(fn) {
  const next = structuredClone(view());
  fn(next);
  (S.back[S.tab] ||= []).push(view());
  S.views[S.tab] = next;
  S.offset = 0; S.fresh = true; render(); S.fresh = false;
}
function goBack() {
  const last = S.back[S.tab]?.pop();
  if (!last) return;
  S.views[S.tab] = last; S.offset = 0; S.fresh = true; render(); S.fresh = false;
}
function sortBy(col, dir) { look((v) => { v.sort = dir ? { col, dir } : null; }); }
function flash(text) { S.flash = text; render(); setTimeout(() => { if (S.flash === text) { S.flash = ""; render(); } }, 1600); }

const SORTS = { int: ["Menor", "Mayor"], numeric: ["Menor", "Mayor"], datetime: ["Antiguas", "Recientes"] };
function columnMenu(anchor, col) {
  const v = view(), type = typeOf(col), [up, down] = SORTS[type] || ["A a Z", "Z a A"];
  const sorted = (dir) => v.sort?.col === col && v.sort.dir === dir;
  const sort = (dir, label, ic) => ({ icon: icon(ic), label, current: sorted(dir), run: () => sortBy(col, sorted(dir) ? 0 : dir) });
  const groups = [{ cls: "sorting", items: [sort(1, up, "arrow-up"), sort(-1, down, "arrow-down")] }];
  // Cuantas filas tiene cada valor, respetando los demas filtros
  const counts = new Map();
  for (const r of dataRows()) if (Object.entries(v.filters).every(([c, val]) => c === col || String(r[c]) === val) && r[col] !== null) counts.set(String(r[col]), (counts.get(String(r[col])) || 0) + 1);
  const values = [...counts].sort((a, b) => b[1] - a[1]);
  if (values.length && values.length <= 8) groups.push({ cls: "values", title: "Filtrar", items: values.map(([x, n]) => ({ label: x, hint: String(n), current: v.filters[col] === x, run: () => look((w) => { v.filters[col] === x ? delete w.filters[col] : (w.filters[col] = x); }) })) });
  if (v.filters[col] !== undefined) groups.push({ items: [{ icon: icon("x"), label: "Quitar filtro", run: () => look((w) => { delete w.filters[col]; }) }] });
  openMenu(anchor, { head: `${typeIcon(col)}${col}`, meta: col === "id" ? `${type}, clave` : type, groups }, "end");
  const most = values[0]?.[1];
  menu.querySelectorAll(".values button").forEach((b, i) => b.style.setProperty("--p", `${Math.round((values[i][1] / most) * 100)}%`));
}
function cellMenu(td, row, col, point) {
  const value = current(row, col), mine = S.tab === "clientes";
  openMenu(td, { head: `${typeIcon(col)}${col}`, meta: show(value), groups: [
    { items: [
      { icon: icon("copy"), label: "Copiar", keys: "Ctrl+C", run: () => flash("Copiado") },
      { icon: icon("funnel"), label: "Filtrar por este valor", run: () => look((v) => { v.filters[col] = String(value); }) },
    ] },
    ...(mine && col !== "id" ? [{ items: [
      { icon: icon("ellipsis"), label: "Dejar en NULL", keys: "Supr", run: () => setValue(row, col, null) },
      { icon: icon("trash"), label: "Eliminar fila", keys: "Ctrl+Supr", run: () => { if (!S.selected.size) S.selected = new Set([row.id]); deleteSelected(); } },
    ] }] : []),
    { items: [{ icon: icon("bot"), label: "Preguntar a la IA", run: () => { S.agent = true; S.log.push({ you: true, text: `Sobre ${col} = ${value ?? "NULL"}, ` }); render(); } }] },
  ] }, "start", point);
}

function setValue(row, col, v) {
  if (row.id === "nuevo") { const at = S.d.added.indexOf(row); return change((d) => { d.added[at][col] = v; }); }
  const key = `${row.id}|${col}`;
  if (v === (S.d.edits[key]?.v ?? row[col])) return render();
  change((d) => { if (v === row[col]) delete d.edits[key]; else d.edits[key] = { v, by: "Tú" }; });
}

// Escribir empieza a editar; Intro baja, Tab avanza, Esc cancela
function editCell(td, row, col, typed) {
  if (S.tab !== "clientes" || col === "id" || S.d.deleted[row.id]) return;
  const before = row.id === "nuevo" ? row[col] : current(row, col);
  const input = el('<input class="cell" aria-label="Nuevo valor">');
  input.value = typed ?? before ?? "";
  td.replaceChildren(input);
  input.focus();
  if (typed === undefined) input.select();
  let done = false;
  const end = (save, move) => {
    if (done) return;
    done = true;
    if (move) step(move[0], move[1]);
    S.cellFocus = true;
    const v = input.value === "" ? null : input.value;
    if (save && v !== before) setValue(row, col, v); else render();
  };
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter") end(true, [e.shiftKey ? -1 : 1, 0]);
    if (e.key === "Tab") { e.preventDefault(); end(true, [0, e.shiftKey ? -1 : 1]); }
    if (e.key === "Escape") end(false);
  };
  // Salir con el raton guarda, sin robar el foco a donde se fue
  input.onblur = () => { if (done) return; end(true); S.cellFocus = false; };
}

function step(dr, dc) {
  const rows = pageRows(), cols = HEADS[S.tab];
  const r = Math.max(0, Math.min(rows.length - 1, S.cell.r + dr)), c = Math.max(0, Math.min(cols.length - 1, S.cell.c + dc));
  S.cell = { r, c };
}
function paintCell(focus) {
  const table = document.querySelector(".data tbody");
  if (!table || !S.cell) return;
  const box = table.closest("table");
  box.querySelectorAll(".at, .cur").forEach((x) => x.classList.remove("at", "cur"));
  const td = table.rows[S.cell.r]?.cells[S.cell.c + 1];
  if (!td) return;
  td.classList.add("at");
  td.parentElement.classList.add("cur");
  box.tHead.rows[0].cells[S.cell.c + 1].classList.add("cur");
  if (focus) { td.focus({ preventScroll: true }); td.scrollIntoView({ block: "nearest", inline: "nearest" }); }
}

function pickRow(row, e) {
  if (S.tab !== "clientes" || row.id === "nuevo" || S.d.deleted[row.id]) return;
  const ids = pageRows().map((r) => r.id);
  if (e.shiftKey && S.anchor !== null) {
    const [a, b] = [ids.indexOf(S.anchor), ids.indexOf(row.id)].sort((x, y) => x - y);
    S.selected = new Set(ids.slice(a, b + 1).filter((id) => id !== "nuevo"));
  } else if (e.ctrlKey || e.metaKey) {
    S.selected.has(row.id) ? S.selected.delete(row.id) : S.selected.add(row.id);
    S.anchor = row.id;
  } else {
    S.selected = S.selected.size === 1 && S.selected.has(row.id) ? new Set() : new Set([row.id]);
    S.anchor = row.id;
  }
  render();
}

function grid() {
  const box = el('<div class="gridwrap"></div>');
  if (S.tab === "clientes" && S.review) return review();
  const head = HEADS[S.tab], rows = pageRows(), v = view(), mine = S.tab === "clientes";
  const g = el('<div class="grid" role="grid"><table class="data"><thead><tr><th></th></tr></thead><tbody></tbody></table></div>');
  for (const h of head) {
    const sorted = v.sort?.col === h, on = v.filters[h] !== undefined;
    const th = el(`<th class="${on ? "filtered" : ""} ${isNumber(h) ? "r" : ""} ${h === "id" ? "key" : ""}" aria-sort="${sorted ? (v.sort.dir === 1 ? "ascending" : "descending") : "none"}"><div><button class="col">${typeIcon(h)}<span>${h}</span>${sorted ? `<b>${icon(v.sort.dir === 1 ? "arrow-up" : "arrow-down")}</b>` : ""}</button><button class="filter-btn" aria-label="Ordenar y filtrar ${h}" aria-haspopup="true">${icon(on ? "funnel" : "chevron-down")}</button></div></th>`);
    th.querySelector(".col").onclick = () => sortBy(h, !sorted ? 1 : v.sort.dir === 1 ? -1 : 0);
    const more = th.querySelector(".filter-btn");
    more.onclick = (e) => { e.stopPropagation(); hideTip(); columnMenu(more, h); };
    more.dataset.tip = "Ordenar y filtrar";
    if (on) more.rich = `<div class="t-head">${icon("funnel")}<code>${h} = '${v.filters[h]}'</code></div>`;
    const name = th.querySelector(".col");
    name.dataset.tip = h;
    name.rich = `<div class="t-head">${typeIcon(h)}<strong>${h}</strong><span>${h === "id" ? "int, clave primaria" : typeOf(h)}</span></div>`;
    g.querySelector("thead tr").append(th);
  }
  g.querySelector("thead tr").append(Object.assign(document.createElement("th"), { className: "fill" }));
  const body = g.querySelector("tbody");
  rows.forEach((r, i) => {
    const added = r.id === "nuevo", gone = mine && !added && S.d.deleted[r.id];
    const n = added ? "+" : S.offset + i + 1 - (mine && S.offset === 0 ? S.d.added.length : 0);
    const tr = el(`<tr class="${mine && S.selected.has(r.id) ? "sel" : ""} ${gone ? "del" : ""} ${added ? "ins" : ""} ${mine && S.marked && !r.email && !added ? "mark" : ""} ${S.fresh ? "in" : ""}" style="animation-delay:${Math.min(i, 10) * 14}ms"></tr>`);
    const num = el(`<table><tbody><tr><td tabindex="-1">${n}</td></tr></tbody></table>`).querySelector("td");
    num.onclick = (e) => pickRow(r, e);
    tr.append(num);
    head.forEach((h, c) => {
      const edit = mine && !added && S.d.edits[`${r.id}|${h}`];
      const td = el(`<table><tbody><tr><td tabindex="-1" class="${edit ? "edit" : ""} ${isNumber(h) ? "r" : ""}">${hit(show(edit ? edit.v : added && h === "id" ? null : r[h]))}</td></tr></tbody></table>`).querySelector("td");
      if (edit) {
        td.dataset.tip = "Cambio pendiente";
        td.rich = `<div class="t-diff"><s>${show(r[h])}</s>${icon("arrow-right")}<b>${show(edit.v)}</b></div><div class="t-by">${edit.by === "Agente" ? logo(S.name) : icon("user")}${edit.by === "Agente" ? S.name : "Tú"}</div>`;
      }
      td.onmousedown = () => { S.cell = { r: i, c }; S.cellFocus = true; paintCell(true); if (!S.picked) { S.picked = true; setTimeout(() => document.querySelector('.acts [data-tool="del"]')?.removeAttribute("aria-disabled")); } };
      td.ondblclick = () => editCell(td, r, h);
      td.oncontextmenu = (e) => { e.preventDefault(); S.cell = { r: i, c }; paintCell(); cellMenu(td, r, h, { x: e.clientX, y: e.clientY }); };
      tr.append(td);
    });
    tr.append(document.createElement("td"));
    tr.lastChild.className = "fill";
    body.append(tr);
  });
  if (!rows.length) body.append(el(`<tr class="none"><td colspan="${head.length + 2}">Sin filas</td></tr>`));
  g.onfocusin = () => { S.cellFocus = true; };
  g.onkeydown = (e) => {
    if (e.target.matches("input") || !S.cell) return;
    const mod = e.ctrlKey || e.metaKey, far = 1e6;
    const row = pageRows()[S.cell.r], col = head[S.cell.c];
    const moves = { ArrowUp: [mod ? -far : -1, 0], ArrowDown: [mod ? far : 1, 0], ArrowLeft: [0, mod ? -far : -1], ArrowRight: [0, mod ? far : 1], Home: [mod ? -far : 0, -far], End: [mod ? far : 0, far], PageUp: [-10, 0], PageDown: [10, 0] };
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (moves[e.key] && !e.altKey) { stop(); step(...moves[e.key]); paintCell(true); }
    else if (e.key === "Enter" && !mod) { stop(); editCell(document.activeElement, row, col); }
    else if (e.key === "F2") { stop(); editCell(document.activeElement, row, col); }
    else if (e.key === "Delete" && mod) { stop(); if (!S.selected.size) S.selected = new Set([row.id]); deleteSelected(); }
    else if (e.key === "Delete" && mine && col !== "id") { stop(); setValue(row, col, null); }
    else if (mod && e.key.toLowerCase() === "c") { stop(); flash("Copiado"); }
    else if (e.key === "Escape") { stop(); S.selected = new Set(); render(); }
    else if (e.key.length === 1 && !mod && !e.altKey && e.key !== " ") { stop(); editCell(document.activeElement, row, col, e.key); }
  };
  g.onscroll = () => { S.scrollAt = [g.scrollLeft, g.scrollTop]; hideTip(); };
  box.append(g, footer(rows));
  return box;
}

// Coincidencias de la busqueda, marcadas en su celda
function hit(html) {
  const q = view().search;
  if (!q || html.startsWith("<")) return html;
  const i = html.toLowerCase().indexOf(q.toLowerCase());
  return i < 0 ? html : `${html.slice(0, i)}<mark>${html.slice(i, i + q.length)}</mark>${html.slice(i + q.length)}`;
}
// La busqueda se abre en la barra: no empuja los datos
function searchBox() {
  const v = view();
  const find = el(`<div class="find">${icon("search")}<input aria-label="Buscar en las filas" placeholder="Buscar"><span>${v.search ? visible().length : ""}</span></div>`);
  const input = find.querySelector("input");
  input.value = v.search;
  input.oninput = () => { v.search = input.value; S.offset = 0; S.findFocus = true; render(); };
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Escape") { v.search = ""; S.searching = false; render(); } };
  find.append(ib(icon("x"), "Cerrar", () => { v.search = ""; S.searching = false; render(); }, "", "", { keys: "Esc" }));
  return find;
}
// Volver a la consulta original; el agente se entera en el siguiente mensaje
function resetQuery() {
  look((v) => { v.filters = {}; v.sort = null; });
  S.news.push("Vi que restableciste la consulta.");
}

// Abajo, tres sitios fijos: lo seleccionado, navegar, los cambios.
function footer() {
  const f = el('<div class="foot"><div class="left"></div><div class="pager" role="group" aria-label="Páginas"></div><div class="right"></div></div>');
  const [left, pager, right] = f.children, mine = S.tab === "clientes";
  const total = visible().length, size = S.size_, last = Math.max(0, Math.floor((total - 1) / size) * size);
  const go = (offset) => { S.offset = offset; S.scrollAt = [0, 0]; if (S.cell) S.cell.r = 0; render(); };
  const nav = (ic, label, offset, off, keys) => ib(icon(ic), label, () => go(offset), off ? "disabled" : "", "", { keys });

  if (mine && S.selected.size) {
    const n = S.selected.size;
    left.append(el(`<strong>${plural(n, "fila", "filas")}</strong>`),
      ib(icon("bot"), "Preguntar a la IA", () => { S.agent = true; S.log.push({ you: true, text: `Sobre las ${plural(n, "fila", "filas")} seleccionadas, ` }); render(); }));
  } else if (S.tab !== "clientes" && (filtered() || view().sort)) left.append(ib(icon("rotate-ccw") + "<span>Restablecer</span>", "Restablecer consulta", resetQuery));

  const range = total ? `${S.offset + 1}-${Math.min(S.offset + size, total)}` : "0";
  pager.append(nav("chevron-first", "Primera página", 0, S.offset === 0), nav("chevron-left", "Página anterior", S.offset - size, S.offset === 0, "Alt+←"),
    ib(`<span>${range}</span>` + icon("chevron-down"), "Filas por página", (b) => openMenu(b, { groups: [{ title: "Filas por página", items: PAGE_SIZES.map((s) => ({ label: String(s), current: s === size, run: () => { S.size_ = s; go(0); } })) }] }, "center"), 'aria-haspopup="true"'),
    el(`<span class="of">de ${total}</span>`),
    nav("chevron-right", "Página siguiente", S.offset + size, S.offset >= last, "Alt+→"), nav("chevron-last", "Última página", last, S.offset >= last));

  if (S.flash) right.append(el(`<span class="ok">${icon("check")}${S.flash}</span>`));
  else if (mine && S.applied) right.append(el(`<span class="ok">${icon("check")}${plural(S.applied, "cambio aplicado", "cambios aplicados")}</span>`));
  else if (mine && (count() || S.future.length)) right.append(
    el(`<strong class="pending">${changes()}</strong>`),
    ib(icon("undo-2"), "Deshacer", undo, S.past.length ? "" : "disabled", "", { keys: "Ctrl+Z" }),
    ib(icon("redo-2"), "Rehacer", redo, S.future.length ? "" : "disabled", "", { keys: "Ctrl+Shift+Z" }),
    ib("Revisar", "Revisar y aplicar", () => set({ review: true, view: "list" }), count() ? "" : "disabled", "primary", { keys: "Ctrl+Enter" }));
  return f;
}

// Lo que el redibujado no debe perder: desplazamiento y celda activa
function fitGrid() {
  const g = document.querySelector(".grid");
  if (g && S.scrollAt) [g.scrollLeft, g.scrollTop] = S.scrollAt;
  if (S.findFocus) { S.findFocus = false; const i = document.querySelector(".find input"); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }
  else paintCell(S.cellFocus && !menu);
}
document.addEventListener("keydown", (e) => {
  if (e.target.matches("input") || menu) return;
  if (e.ctrlKey && e.key.toLowerCase() === "f" && isGrid()) { e.preventDefault(); S.searching = true; S.findFocus = true; render(); }
  if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); document.querySelector(`[aria-label="Página ${e.key === "ArrowLeft" ? "anterior" : "siguiente"}"]:not([aria-disabled])`)?.click(); }
});
