const $ = (s, r = document) => r.querySelector(s);
const ic = (n, c = "") => `<svg class="i ${c}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const eng = (id, c = "") => `<span class="eng ${c}" style="--c:${CONNS[id].color};--l:url(${LOGOS[CONNS[id].driver]})"><i></i></span>`;
const env = (id) => `<span class="env ${CONNS[id].env}" title="${ENV[CONNS[id].env][1]}">${ic(ENV[CONNS[id].env][0])}</span>`;

const S = { screen: "full", bar: "auto", width: 1360, scheme: "dark" };
let W; // Lo abierto en la ventana.
function open(id) {
  const sp = SPACES.find((s) => s.id === id);
  const full = id === "tienda";
  W = {
    id, name: sp.name, folder: sp.folder, conns: [...sp.conns], live: new Set([sp.conns[0], ...(full ? ["prod"] : [])]), busy: null,
    openTree: new Set([sp.conns[0]]), dirs: new Set(["consultas"]), agent: full, split: false, focus: 0,
    tabs: full
      ? [{ t: "consola_1", c: "dev", q: "a" }, { t: "clientes.sql", c: "prod", q: "b", file: true, dirty: true }, { t: "consola_2", c: "fac", q: "c" }]
      : [{ t: "consola_1", c: sp.conns[0], q: sp.conns[0] === "rep" ? "v" : "c" }],
    on: 0, other: 1, result: null,
    perm: Object.fromEntries(Object.keys(CONNS).map((c) => [c, c === "fac" ? "no" : "sesion"])),
  };
  W.result = { c: W.tabs[0].c, t: W.tabs[0].t };
}

/* ---------- Menus de la barra: solo lo que ya existe o trae este cambio ---------- */
const inSpace = () => S.screen !== "home";
const MENUS = () => [
  ["Archivo", [
    ["Nueva consola", "Ctrl+N", "plus", "newtab", inSpace()], ["Nueva conexión…", "", "database", "newconn"], ["Nuevo espacio…", "", "layers", "newspace"], ["Nueva ventana"], 0,
    ["Abrir archivo…", "Ctrl+O", "file-code", "", inSpace()], ["Abrir carpeta…", "", "folder-open", "folder"], ["Abrir reciente", "", "clock", "recent"], 0,
    ["Guardar", "Ctrl+S", "", "", inSpace()], ["Guardar como…", "Ctrl+Shift+S", "", "", inSpace()], 0,
    ["Ajustes", "Ctrl+,", "settings"], ["Cerrar espacio", "", "", "home", inSpace()], ["Salir"],
  ]],
  ["Editar", [["Deshacer", "Ctrl+Z", "undo-2", "", inSpace()], ["Rehacer", "Ctrl+Shift+Z", "redo-2", "", inSpace()], 0, ["Buscar", "Ctrl+F", "search", "", inSpace()], ["Reemplazar", "Ctrl+R", "", "", inSpace()], 0, ["Dar formato", "Ctrl+L", "", "", inSpace()]]],
  ["Ver", [["Explorador", "Ctrl+B", "panel-left", "", inSpace()], ["Terminal", "Alt+F12", "terminal", "", inSpace()], ["Agente", "Ctrl+Shift+A", "bot", "agent", inSpace()], ["Historial", "Ctrl+Shift+H", "clock", "", inSpace()], 0, [W?.split ? "Unir editores" : "Dividir editor", W?.split ? "Ctrl+Shift+F10" : "Ctrl+Shift+M", "columns-2", "split", inSpace()]]],
  ["Ejecutar", [["Sentencia", "Ctrl+Enter", "play", "run", inSpace()], ["Todo el archivo", "Ctrl+Shift+Enter", "", "run", inSpace()], ["Cancelar", "Ctrl+F2", "", "", false], 0, ["Conexión de la consola…", "Ctrl+Shift+O", "plug", "target", inSpace()]]],
  ["Ayuda", [["Atajos de teclado", "F1"], ["Novedades"], ["Buscar actualizaciones"], 0, ["Informar de un problema"], ["Acerca de Rowly DB"]]],
];

/* ---------- Piezas ---------- */
const top_ = () => {
  const folded = S.bar === "folded";
  const menus = MENUS().map(([n], i) => `<button class="mb" data-menu="${i}" aria-haspopup="menu">${n}</button>`).join("");
  return `<div class="top"><span class="brand">${MARK}</span>
    ${folded ? `<button class="ib" data-do="unfold" aria-label="Menú">${ic("menu", "s16")}</button>` : `<div class="menubar" role="menubar">${menus}</div>`}
    ${inSpace() ? `<span class="rule"></span><button class="space" data-do="spaces" aria-haspopup="menu"><span class="cut">${W.name}</span>${ic("chevron-down", "s12")}</button>` : ""}
    <span class="grow"></span>
    ${inSpace() ? `<button class="ib" data-do="agent" aria-pressed="${W.agent}" aria-label="Agente">${ic("bot", "s16")}</button>` : ""}
    <button class="ib" aria-label="Ajustes">${ic("settings", "s16")}</button><span class="rule"></span>
    <button class="ib" aria-label="Minimizar">${ic("minus", "s16")}</button><button class="ib" aria-label="Maximizar">${ic("square", "s12")}</button><button class="ib" aria-label="Cerrar">${ic("x", "s16")}</button></div>`;
};

const tree = () => W.conns.map((c) => {
  const k = CONNS[c], live = W.live.has(c), o = live && W.openTree.has(c);
  const state = W.busy === c ? `<span class="spin" style="display:flex">${ic("loader-circle")}</span>` : live ? "" : `<small>Conectar</small>`;
  return `<button class="row conn ${live ? "" : "off"}" data-conn="${c}" aria-expanded="${o}" title="${k.db}@${k.host}">${ic("chevron-right", "s12 chev" + (o ? " open" : ""))}${eng(c)}<b class="cut">${k.name}</b>${k.env === "production" ? env(c) : ""}<span class="grow"></span>${state}</button>
  ${o ? `<div class="kids"><div class="row" style="--d:1">${ic("chevron-right", "s12 open")}${ic("folder-open")}Tablas <small>${k.tables.length}</small></div>${k.tables.map((t) => `<button class="row" style="--d:2" data-table="${c}:${t}">${ic("chevron-right", "s12")}${ic("table-2")}${t}</button>`).join("")}<div class="row" style="--d:1">${ic("chevron-right", "s12")}${ic("folder")}Vistas <small>2</small></div></div>` : ""}`;
}).join("");

const files = () => {
  if (!W.folder) return `<div class="card"><div class="head"><span class="grow">Archivos</span><button class="ib" data-do="folder" aria-label="Abrir carpeta" title="Abrir carpeta">${ic("folder-open")}</button></div></div>`;
  return `<div class="card" style="flex:0 0 262px"><div class="head"><span class="grow">Archivos <small class="cut">${W.folder.split("/").at(-1)}</small></span><button class="ib" aria-label="Nuevo archivo">${ic("plus")}</button><button class="ib" aria-label="Actualizar">${ic("refresh-cw")}</button></div><div class="scroll">
  ${FILES.map(([d, kids]) => kids ? `<button class="row" data-dir="${d}">${ic("chevron-right", "s12 chev" + (W.dirs.has(d) ? " open" : ""))}${ic(W.dirs.has(d) ? "folder-open" : "folder")}${d}</button>${W.dirs.has(d) ? `<div class="kids">${kids.map((f) => `<button class="row ${W.tabs[W.on].t === f ? "on" : ""}" style="--d:1" data-file="${f}"><span style="width:12px"></span>${ic("file-code")}${f}</button>`).join("")}</div>` : ""}` : `<button class="row"><span style="width:12px"></span>${ic("file-text")}${d}</button>`).join("")}</div></div>`;
};

// Con una sola conexion no hay nada que distinguir: ni marca en las pestañas
// ni selector. En produccion el selector se queda siempre.
const many = () => W.conns.length > 1;

const paint = (q) => SQL[q].split("\n").map((l, i) => `<div><b>${i + 1}</b>${l
  .replace(/('[^']*')/g, '<span class="str">$1</span>')
  .replace(/\b(SELECT|FROM|WHERE|ORDER|BY|UPDATE|SET|JOIN|ON|LIMIT|DESC)\b/g, '<span class="kw">$1</span>')
  .replace(/(?<![\w'-])(\d+|true|false)(?![\w'-])/g, '<span class="num">$1</span>')}</div>`).join("");

const editor = (at, side) => {
  const tab = W.tabs[at], k = CONNS[tab.c];
  return `<div class="card ${W.split && W.focus !== side ? "dim" : ""}" data-side="${side}"><div class="strip"><div class="tabs" role="tablist">${W.tabs.map((x, i) => (W.split && (side ? i !== W.other : i === W.other)) ? "" : `<button class="tab ${i === at ? "on" : ""}" role="tab" aria-selected="${i === at}" data-tab="${i}">${many() ? eng(x.c) : ""}${x.t}${x.dirty ? '<i class="dirty"></i>' : ""}</button>`).join("")}</div><button class="ib" data-do="newtab" aria-label="Nueva consola">${ic("plus")}</button><span class="grow"></span>
  ${many() || k.env === "production" ? `<button class="target ${k.env}" data-target="${at}" aria-haspopup="menu" aria-label="Conexión: ${k.name}, ${ENV[k.env][1]}">${eng(tab.c)}<span class="cut">${k.name}</span>${k.env === "production" ? env(tab.c) : ""}${ic("chevron-down", "s12")}</button>` : ""}
  <button class="ib run" data-run="${at}" aria-label="Ejecutar" title="Ejecutar (Ctrl+Enter)">${ic("play", "s16")}</button></div><div class="code">${paint(tab.q)}</div></div>`;
};

const pane = () => {
  const { c, t } = W.result, [head, rows] = ROWS[c];
  const num = (v) => /^\d+(\.\d+)?$/.test(v);
  return `<div class="card pane"><div class="strip"><div class="tabs"><button class="tab">${ic("list-checks")}Salida</button><button class="tab on">${ic("table-2")}${t.replace(".sql", "")}</button></div><button class="ib" aria-label="Nueva terminal">${ic("plus")}</button><span class="grow"></span>${many() ? `<span class="from" title="Conexión de este resultado">${eng(c)}<span class="cut">${CONNS[c].name}</span></span>` : ""}</div>
  <div class="grid"><table><thead><tr><th></th>${head.map((h, i) => `<th class="${num(rows[0][i]) ? "r" : ""}">${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td>${r.map((v) => `<td class="${num(v) ? "r" : ""}">${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
  <div class="foot"><span>${rows.length} filas, ${head.length} columnas, 3 ms</span><span class="grow"></span><span>UTF-8</span></div></div>`;
};

const agent = () => `<div class="card agent"><div class="head"><span class="grow">${ic("terminal")}Claude Code</span><small>38 %</small><button class="ib" data-do="perm" aria-haspopup="dialog" aria-label="Permisos del agente" title="Permisos">${ic("shield-check")}</button><button class="ib" data-do="agent" aria-label="Ocultar">${ic("x")}</button></div>
  <div class="term"><p class="you">${SAID.text}</p>${SAID.steps.map(([c, d]) => `<div class="use">${eng(c)}<span class="cut">${CONNS[c].name}</span><small>${d}</small></div>`).join("")}<p></p><p class="say">${SAID.end}</p><p class="you"><span class="caret"></span></p></div></div>`;

const home = () => {
  const byConn = S.homeTab === "conns";
  const list = byConn
    ? Object.keys(CONNS).map((c) => `<button class="sp" data-openconn="${c}">${eng(c, "big")}<span class="grow"><strong>${CONNS[c].name}</strong><small>${CONNS[c].db}@${CONNS[c].host}</small></span>${env(c)}</button>`)
    : SPACES.map((s) => `<button class="sp" data-open="${s.id}"><span class="av" style="--c:${s.color}">${s.name.slice(0, 2).toUpperCase()}</span><span class="grow"><strong class="cut">${s.name}</strong><small>${s.folder ?? CONNS[s.conns[0]].db + "@" + CONNS[s.conns[0]].host}</small></span><span class="stack">${s.conns.map((c) => eng(c)).join("")}</span><span class="when">${s.when}</span></button>`);
  return `<div class="main"><div class="card home"><nav class="start"><h1>Rowly DB</h1><button data-do="newconn">${ic("database", "s16")}Nueva conexión</button><button data-do="folder">${ic("folder-open", "s16")}Abrir carpeta</button><button data-do="newspace">${ic("layers", "s16")}Nuevo espacio</button></nav>
  <section class="recent"><div class="bar"><div class="seg" role="radiogroup" aria-label="Qué mostrar"><button role="radio" aria-checked="${!byConn}" data-hometab="spaces">Recientes</button><button role="radio" aria-checked="${byConn}" data-hometab="conns">Conexiones</button></div><span class="grow"></span><label class="field" style="width:220px">${ic("search")}<input placeholder="Buscar" aria-label="Buscar"></label></div><div class="list">${list.join("")}</div></section></div></div>`;
};

const space = () => `<div class="main"><div class="side"><div class="card" style="flex:1"><div class="head"><span class="grow">Conexiones</span><button class="ib" data-do="addconn" aria-haspopup="menu" aria-label="Añadir conexión" title="Añadir conexión">${ic("plus")}</button><button class="ib" aria-label="Contraer">${ic("chevrons-down-up")}</button><button class="ib" aria-label="Actualizar">${ic("refresh-cw")}</button></div><div style="padding:0 8px 8px"><label class="field">${ic("search")}<input placeholder="Filtrar objetos" aria-label="Filtrar objetos"></label></div><div class="scroll">${tree()}</div></div>${files()}</div>
  <div class="center"><div class="editors">${editor(W.on, 0)}${W.split ? editor(W.other, 1) : ""}</div>${pane()}</div>${W.agent ? agent() : ""}</div>`;

function draw() {
  document.documentElement.dataset.scheme = S.scheme;
  const app = $("#app");
  app.style.width = S.width + "px"; app.style.height = (S.width < 1000 ? 640 : 780) + "px"; app.className = S.width < 1100 ? "narrow" : "";
  const c = inSpace() ? CONNS[W.tabs[W.split && W.focus ? W.other : W.on].c].color : "var(--accent)";
  app.style.setProperty("--identity", c);
  app.innerHTML = top_() + (inSpace() ? space() : home());
  const set = (k, opts) => opts.map(([v, l]) => `<button aria-pressed="${String(S[k]) === String(v)}" data-set="${k}:${v}">${l}</button>`).join("");
  $("#demo").innerHTML = `<div><span>Pantalla</span>${set("screen", [["home", "Inicio"], ["one", "Una conexión"], ["full", "Varias conexiones"]])}</div><div><span>Menú</span>${set("bar", [["auto", "Visible"], ["folded", "Plegado"]])}</div><div><span>Ventana</span>${set("width", [[1360, "1360"], [900, "900"]])}</div><div><span>Tema</span>${set("scheme", [["dark", "Oscuro"], ["light", "Claro"]])}</div>`;
}

/* ---------- Flotantes ---------- */
let anchor = null;
const close = () => { document.querySelectorAll(".menu,.scrim").forEach((m) => m.remove()); anchor?.setAttribute("aria-expanded", "false"); };
function float(btn, html, right) {
  close(); anchor = btn; btn.setAttribute("aria-expanded", "true");
  const m = document.createElement("div"); m.className = "menu"; m.setAttribute("role", "menu"); m.innerHTML = html; $("#app").append(m);
  const a = $("#app").getBoundingClientRect(), b = btn.getBoundingClientRect();
  const x = right ? b.right - a.left - m.offsetWidth : b.left - a.left;
  m.style.left = Math.max(6, Math.min(x, a.width - m.offsetWidth - 6)) + "px"; m.style.top = b.bottom - a.top + 4 + "px";
  m.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
}
const mi = ([label, key = "", icon = "", act = "", ok = true]) => `<button class="mi" role="menuitem" ${ok ? "" : "disabled"} data-do="${act || "none"}">${icon ? ic(icon) : '<span style="width:14px"></span>'}<span class="grow">${label}</span><kbd>${key}</kbd></button>`;
const connItem = (c, attr, on) => `<button class="mi" role="menuitem" ${attr}>${eng(c)}<span class="grow cut">${CONNS[c].name}</span>${CONNS[c].env === "production" ? env(c) : ""}${on ? `<span class="tick" style="display:flex">${ic("check")}</span>` : ""}</button>`;
function dialog(title, body, foot) {
  close(); const d = document.createElement("div"); d.className = "scrim"; d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "true"); d.setAttribute("aria-label", title);
  d.innerHTML = `<div class="dlg"><header><span class="grow">${title}</span><button class="ib" data-do="none" aria-label="Cerrar">${ic("x", "s16")}</button></header><div class="body">${body}</div><footer>${foot}</footer></div>`;
  $("#app").append(d); (d.querySelector("[data-first]") ?? d.querySelector("footer button")).focus();
}
let chosen = new Set(["dev"]);
const newSpace = (folder = "") => dialog("Nuevo espacio", `<div class="two"><label for="n">Nombre</label><div class="field"><input id="n" data-first value="${folder ? "tienda" : ""}"></div><span>Carpeta</span><button class="field" data-do="pickfolder">${ic("folder-open")}<span class="grow" id="fold">${folder || "Ninguna"}</span></button><span class="up">Conexiones</span><div class="pick" id="picks">${picks()}</div></div>`, `<button class="btn" data-do="none">Cancelar</button><button class="btn pri" data-do="create">Crear</button>`);
const picks = () => Object.keys(CONNS).map((c) => `<button class="mi" role="checkbox" aria-checked="${chosen.has(c)}" data-pick="${c}"><span class="box ${chosen.has(c) ? "on" : ""}">${chosen.has(c) ? ic("check", "s12") : ""}</span>${eng(c)}<span class="grow">${CONNS[c].name}</span>${CONNS[c].env === "production" ? env(c) : ""}</button>`).join("") + `<button class="mi" data-do="newconn">${ic("plus")}<span class="grow">Nueva conexión…</span></button>`;
const newConn = () => dialog("Nueva conexión", `<div class="two"><span class="up">Motor</span><div class="pick">${[["postgres", "PostgreSQL"], ["mysql", "MySQL"], ["mariadb", "MariaDB"]].map(([d, n]) => `<button class="mi" data-do="none"><span class="eng" style="--c:#2EB8AA;--l:url(${LOGOS[d]})"><i></i></span>${n}</button>`).join("")}</div></div>`, `<button class="btn" data-do="none">Cancelar</button>`);
const perms = () => `<div class="mh" style="padding:8px 10px 0">Filas que puede leer</div><div class="perm">${W.conns.map((c) => `<span>${eng(c)}<span class="cut">${CONNS[c].name}</span>${CONNS[c].env === "production" ? env(c) : ""}</span><div class="seg" role="radiogroup" aria-label="${CONNS[c].name}">${[["no", "No"], ["sesion", "Sesión"], ["si", "Siempre"]].map(([v, l]) => `<button role="radio" aria-checked="${W.perm[c] === v}" data-perm="${c}:${v}">${l}</button>`).join("")}</div>`).join("")}</div><div class="ms"></div><div class="mh" style="padding:4px 10px 8px">Toda escritura pide tu confirmación.</div>`;

function run(at) {
  const tab = W.tabs[at], k = CONNS[tab.c];
  if (!SQL[tab.q].startsWith("UPDATE")) { connect(tab.c, () => { W.result = { c: tab.c, t: tab.t }; draw(); }); return; }
  const prod = k.env === "production";
  dialog(prod ? "Escribir en producción" : "Confirmar escritura", `<div class="two"><span>Conexión</span><span style="display:flex;align-items:center;gap:8px">${eng(tab.c)}<b>${k.name}</b></span><span>Entorno</span><span style="display:flex;align-items:center;gap:7px">${env(tab.c)}${ENV[k.env][1]}</span><span>Servidor</span><span>${k.db}@${k.host}</span></div><pre class="sql">${SQL[tab.q]}</pre>`, `<button class="btn" data-first data-do="none">Cancelar</button><button class="btn ${prod ? "bad" : "pri"}" data-do="none">Ejecutar</button>`);
}
function connect(c, then) {
  if (W.live.has(c)) return then();
  W.busy = c; draw(); setTimeout(() => { if (W.busy !== c) return; W.busy = null; W.live.add(c); W.openTree.add(c); then(); }, 650);
}
const goto = (id) => { open(id); S.screen = id === "tienda" ? "full" : "one"; close(); draw(); };

const DO = {
  none: close,
  home: () => { S.screen = "home"; close(); draw(); },
  agent: () => { W.agent = !W.agent; draw(); },
  split: () => { close(); W.split = !W.split; if (W.tabs.length < 2) W.tabs.push({ t: "consola_2", c: W.tabs[0].c, q: W.tabs[0].q }); W.on = 0; W.other = 1; W.focus = 0; draw(); },
  newtab: () => { close(); const cur = W.tabs[W.on]; W.tabs.push({ t: "consola_" + (W.tabs.length + 1), c: cur.c, q: cur.q }); W.on = W.tabs.length - 1; draw(); },
  run: () => { close(); run(W.split && W.focus ? W.other : W.on); },
  newspace: () => newSpace(), folder: () => newSpace("~/proyectos/tienda/sql"), pickfolder: () => ($("#fold").textContent = "~/proyectos/tienda/sql"), newconn: newConn,
  create: () => goto("tienda"),
  target: () => $("[data-target]").click(),
  recent: (b) => float(b.closest(".menu") ? anchor : b, SPACES.map((s) => `<button class="mi" role="menuitem" data-open="${s.id}"><span class="stack">${eng(s.conns[0])}</span><span class="grow">${s.name}</span><small>${s.when}</small></button>`).join("")),
  spaces: (b) => float(b, SPACES.map((s) => `<button class="mi" role="menuitem" data-open="${s.id}">${eng(s.conns[0])}<span class="grow">${s.name}</span>${s.id === W.id ? `<span class="tick" style="display:flex">${ic("check")}</span>` : ""}</button>`).join("") + `<div class="ms"></div>` + mi(["Nuevo espacio…", "", "plus", "newspace"]) + mi(["Cambiar nombre…", "", "pencil"]) + mi(["Cerrar espacio", "", "x", "home"])),
  addconn: (b) => { const rest = Object.keys(CONNS).filter((c) => !W.conns.includes(c)); float(b, (rest.length ? rest.map((c) => connItem(c, `data-add="${c}"`)).join("") + `<div class="ms"></div>` : "") + mi(["Nueva conexión…", "", "plus", "newconn"])); },
  perm: (b) => float(b, perms(), true),
  unfold: (b) => { const m = MENUS().map(([n], i) => `<button class="mb" data-menu="${i}" aria-haspopup="menu">${n}</button>`).join(""); b.outerHTML = `<div class="menubar" role="menubar">${m}</div>`; $("[data-menu]").click(); },
};
const openMenu = (b) => float(b, MENUS()[+b.dataset.menu][1].map((x) => (x ? mi(x) : '<div class="ms"></div>')).join(""));

document.addEventListener("click", (e) => {
  const b = e.target.closest("button"), d = b?.dataset ?? {};
  if (!b) { if (!e.target.closest(".menu,.dlg")) { close(); const s = e.target.closest("[data-side]"); if (s && W.split && W.focus !== +s.dataset.side) { W.focus = +s.dataset.side; draw(); } } return; }
  if (d.set) { const [k, v] = d.set.split(":"); S[k] = k === "width" ? +v : v; if (k === "width" && W) W.agent = +v > 1000 && S.screen === "full"; if (k === "screen" && v !== "home") open(v === "full" ? "tienda" : "rep"); draw(); return; }
  if (d.menu) { b.getAttribute("aria-expanded") === "true" ? close() : openMenu(b); return; }
  if (d.open) return goto(d.open);
  if (d.openconn) return goto(d.openconn === "rep" ? "rep" : "tienda");
  if (d.hometab) { S.homeTab = d.hometab; return draw(); }
  if (d.pick) { chosen.has(d.pick) ? chosen.delete(d.pick) : chosen.add(d.pick); $("#picks").innerHTML = picks(); return; }
  if (d.perm) { const [c, v] = d.perm.split(":"); W.perm[c] = v; $(".menu").innerHTML = perms(); return; }
  if (d.add) { close(); W.conns.push(d.add); return connect(d.add, draw); }
  if (d.conn) { const c = d.conn; if (!W.live.has(c)) return connect(c, draw); W.openTree.has(c) ? W.openTree.delete(c) : W.openTree.add(c); return draw(); }
  if (d.dir) { W.dirs.has(d.dir) ? W.dirs.delete(d.dir) : W.dirs.add(d.dir); return draw(); }
  if (d.file) { const i = W.tabs.findIndex((t) => t.t === d.file); if (i >= 0) W.on = i; else { W.tabs.push({ t: d.file, c: W.tabs[W.on].c, q: "a", file: true }); W.on = W.tabs.length - 1; } return draw(); }
  if (d.table) { const [c, t] = d.table.split(":"); W.result = { c, t }; return draw(); }
  if (d.tab) { const side = +b.closest("[data-side]").dataset.side; side ? (W.other = +d.tab) : (W.on = +d.tab); W.focus = side; return draw(); }
  if (d.target) { const at = +d.target; return b.getAttribute("aria-expanded") === "true" ? close() : float(b, W.conns.map((c) => connItem(c, `data-to="${at}:${c}"`, W.tabs[at].c === c)).join("") + `<div class="ms"></div>` + mi(["Nueva conexión…", "", "plus", "newconn"]), true); }
  if (d.to) { const [at, c] = d.to.split(":"); W.tabs[+at].c = c; close(); return connect(c, draw); }
  if (d.run) return run(+d.run);
  if (d.do) return DO[d.do]?.(b);
  if (b.closest(".menu")) close();
});
// Con un menu abierto, pasar por otro lo abre, como en cualquier barra.
document.addEventListener("mouseover", (e) => { const b = e.target.closest("[data-menu]"); if (b && $(".menu") && anchor?.dataset.menu && anchor !== b) openMenu(b); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { const a = anchor; close(); a?.isConnected && a.focus(); }
  const m = $(".menu"); if (!m) return;
  const items = [...m.querySelectorAll("button:not(:disabled)")], at = items.indexOf(document.activeElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus(); }
  if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && anchor?.dataset.menu) { const all = [...document.querySelectorAll("[data-menu]")]; openMenu(all[(all.indexOf(anchor) + (e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length]); }
});
open("tienda"); draw();
