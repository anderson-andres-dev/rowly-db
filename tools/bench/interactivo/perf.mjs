// node perf.mjs --app <bin> --label <x> --only grid,type [--x11] [--trace]
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { connectInspector } from "./inspector.mjs";
const P = process.env.ROWLY_PERF ?? join(process.env.HOME, ".cache/rowly-perf");
const RUN = process.env.ROWLY_PERF_RUN ?? join(P, "run");
const arg = (n, d = null) => { const i = process.argv.indexOf(n); return i < 0 ? d : (process.argv[i + 1]?.startsWith("--") ? true : process.argv[i + 1] ?? true); };
const APP = arg("--app"), LABEL = arg("--label", "x"), ONLY = String(arg("--only", "grid")).split(","), X11 = process.argv.includes("--x11"), TRACE = process.argv.includes("--trace");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 9400 + Math.floor(Math.random() * 400);
const dir = mkdtempSync(join(tmpdir(), "rowlyperf-")); mkdirSync(join(dir, "home"));
if (process.env.FONDO) { mkdirSync(join(dir, "data/com.khipudb.app"), { recursive: true }); writeFileSync(join(dir, "data/com.khipudb.app/window-background"), process.env.FONDO); }
const env = { PATH: process.env.PATH, USER: process.env.USER, LANG: "es_EC.UTF-8", SHELL: "/bin/bash", HOME: join(dir, "home"),
  XDG_DATA_HOME: join(dir, "data"), XDG_CONFIG_HOME: join(dir, "config"), XDG_CACHE_HOME: join(dir, "cache"),
  ...(process.env.GPU ? { WEBKIT_DISABLE_DMABUF_RENDERER: "0" } : {}),
  WEBKIT_INSPECTOR_HTTP_SERVER: `127.0.0.1:${PORT}`,
  ...(X11 ? { DISPLAY: process.env.DISPLAY, GDK_BACKEND: "x11", XDG_RUNTIME_DIR: RUN } : { WAYLAND_DISPLAY: "wayland-1", GDK_BACKEND: "wayland", XDG_RUNTIME_DIR: RUN }) };
const PROTO = arg("--proto");
const SPAWNED = Date.now();
const app = spawn("dbus-run-session", PROTO ? ["--", "python3", P + "/proto/wk.py", PROTO] : ["--", APP], { detached: true, env, stdio: ["ignore", "pipe", "pipe"] });
const keyboard = spawn("wtype", ["-s", "100000", "-k", "Shift_L"], { env: { PATH: process.env.PATH, XDG_RUNTIME_DIR: RUN, WAYLAND_DISPLAY: "wayland-1" }, stdio: "ignore" });
let output = ""; for (const s of [app.stdout, app.stderr]) s.on("data", (c) => (output = (output + c).slice(-3000)));
const out = { label: LABEL, x11: X11 };
let page;
const pct = (v) => { const s = [...v].sort((a, b) => a - b), at = (q) => +s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(1); return { n: s.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: +s.at(-1).toFixed(1) }; };
async function waitFor(what, expr, timeout = 20000) { const t = Date.now(); let last; while (Date.now() - t < timeout) { try { if (await page.evaluate(expr)) return; } catch (e) { last = e.message; } await sleep(30); } throw new Error(`no: ${what} ${last ?? ""}`); }
async function run(what, body, timeout = 60000) {
  await page.evaluate(`(window.__m = null, (${body})().then((v) => (window.__m = { v }), (e) => (window.__m = { e: String(e) + (e?.stack ?? "") })), true)`);
  await waitFor(what, "window.__m !== null", timeout); const r = await page.evaluate("window.__m"); if (r.e) throw new Error(what + ": " + r.e); return r.v;
}
// CPU (ms) por hilo del proceso web de esta app, desde schedstat (ns).
let web = null;
function webPid() {
  if (web) return web;
  const parent = (p) => { const t = readFileSync(`/proc/${p}/stat`, "utf8"); return +t.slice(t.lastIndexOf(")") + 2).split(" ")[1]; };
  for (const p of readdirSync("/proc")) if (/^\d+$/.test(p)) try {
    if (!readFileSync(`/proc/${p}/comm`, "utf8").startsWith("WebKitWebProces")) continue;
    for (let q = +p; q > 1; q = parent(q)) if (q === app.pid) return (web = +p);
  } catch {}
}
function cpu() {
  const p = webPid(), out = {};
  for (const t of readdirSync(`/proc/${p}/task`)) try {
    const ms = +readFileSync(`/proc/${p}/task/${t}/schedstat`, "utf8").split(" ")[0] / 1e6;
    out[t == p ? "main" : readFileSync(`/proc/${p}/task/${t}/comm`, "utf8").trim()] = (out[t == p ? "main" : readFileSync(`/proc/${p}/task/${t}/comm`, "utf8").trim()] ?? 0) + ms;
  } catch {}
  return out;
}
async function cost(n, body) { const a = cpu(); const v = await body(); const b = cpu(); const d = Object.entries(b).map(([k, x]) => [k, +((x - (a[k] ?? 0)) / n).toFixed(2)]).filter(([, x]) => x > 0.15).sort((x, y) => y[1] - x[1]); return [v, Object.fromEntries(d)]; }
// Desglose del hilo principal con el Timeline del inspector.
async function trace(body) {
  const events = []; const off = page.on((m) => m.method === "Timeline.eventRecorded" && events.push(m.params.record));
  await page.send("Timeline.enable").catch(() => {}); await page.send("Timeline.start", {});
  const value = await body(); await page.send("Timeline.stop"); await sleep(300); off();
  const sum = {}; const walk = (r) => { const own = ((r.endTime ?? r.startTime) - r.startTime) * 1000; let kids = 0; for (const c of r.children ?? []) kids += walk(c); const e = (sum[r.type] ??= { n: 0, ms: 0, max: 0 }); e.n++; e.ms += own - kids; e.max = Math.max(e.max, own); return own; };
  events.forEach(walk); for (const e of Object.values(sum)) { e.ms = +e.ms.toFixed(1); e.max = +e.max.toFixed(1); }
  return { value, sum, events };
}
const profile = (id, name, database, extra = {}) => ({ id, name, driver: "mysql", host: "127.0.0.1", port: 43306, database, username: "root", passwordPolicy: "restart", tlsMode: "disabled", environment: "local", ...extra });
async function connect(database) {
  await page.evaluate(`localStorage.setItem("khipu:result-page-size:v1","${arg("--tam") || 5000}"),localStorage.setItem("khipu:connection-profiles",${JSON.stringify(JSON.stringify([profile("p1", "Perf uno", database)]))}),location.reload(),true`);
  await sleep(700);
  await waitFor("lista", `(document.querySelector(".card-main") || document.querySelectorAll(".landing-header .tabs button")[1]?.click(), !!document.querySelector(".card-main"))`);
  await page.evaluate(`document.querySelector(".card-main").click(),true`);
  await waitFor("clave", `!!document.querySelector("#password")`);
  await page.evaluate(`(()=>{const i=document.querySelector("#password");i.value="rowly";i.dispatchEvent(new Event("input",{bubbles:true}));window.__t0=performance.now();document.querySelector('form button[type="submit"]').click();return true})()`);
  await waitFor("editor", `!!document.querySelector(".cm-content") && /MySQL/.test(document.querySelector(".server-version")?.textContent ?? document.body.innerText)`, 30000);
}
const VIEW = `(()=>{const c=document.querySelector(".cm-content");return (c?.cmTile??c?.cmView)?.root?.view??c?.cmView?.rootView?.view})()`;
const setSql = (sql) => page.evaluate(`(()=>{const v=${VIEW};v.focus();v.dispatch({changes:{from:0,to:v.state.doc.length,insert:${JSON.stringify(sql)}},selection:{anchor:0}});return true})()`);
const setLines = (n) => page.evaluate(`(()=>{const v=${VIEW};v.focus();v.dispatch({changes:{from:0,to:v.state.doc.length,insert:Array.from({length:${n}},(_,i)=>"SELECT id, name FROM small WHERE id = "+i+";").join("\\n")},selection:{anchor:0}});return true})()`);
const runSql = async () => { await sleep(800); await page.evaluate(`(()=>{const c=document.querySelector(".cm-content");c.focus();window.__run=performance.now();c.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",ctrlKey:true,bubbles:true,cancelable:true}));return true})()`); };
const HOVER = `(()=>{const e=document.querySelector(".grid-viewport");const r=e.getBoundingClientRect();const o={bubbles:true,clientX:r.left+300,clientY:r.top+100,pointerType:"mouse"};(e.querySelector("td")??e).dispatchEvent(new PointerEvent("pointerover",o));return true})()`;
const scroll = (axis, step, frames) => `async()=>{const v=document.querySelector(".grid-viewport");const f=[];let last=null,i=0,cells=0;v.scrollTop=0;v.scrollLeft=0;await new Promise(r=>setTimeout(r,500));
 await new Promise(res=>{const s=(now)=>{if(last!==null)f.push(now-last);last=now;if(i++>=${frames})return res();v.${axis}+=${step};requestAnimationFrame(s)};requestAnimationFrame(s)});cells=v.querySelectorAll("td").length;return{f,cells,at:v.${axis}}}`;
const frames = (r) => ({ ...pct(r.f), over20: r.f.filter((x) => x > 20).length, over33: r.f.filter((x) => x > 33.4).length, cells: r.cells, at: r.at });
const frameOr = (ms) => run("cuadro", `async()=>{const s=performance.now();return Promise.race([new Promise(r=>requestAnimationFrame(()=>r("ok "+Math.round(performance.now()-s)))),new Promise(r=>setTimeout(()=>r("SIN CUADRO"),${ms}))])}`);
const S = {
  async proto() { await waitFor("proto", "typeof window.go==='function'"); await sleep(1200); out.proto = {}; if (process.argv.includes("--dbg")) { out.dbg = await page.evaluate(`(()=>{try{sync();return document.querySelectorAll("table").length+" "+mode+" "+q.get("p")+" "+v.clientHeight+" "+s.children.length}catch(e){return String(e)+e.stack}})()`); return; }
    for (const [name, axis, step, n] of [["lento", "scrollTop", 40, 120], ["rapido", "scrollTop", 400, 120], ["salto", "scrollTop", 1500, 80], ["lado", "scrollLeft", 160, 120]]) { const [r, c] = await cost(n, () => run(name, `()=>window.go("${axis}",${step},${n})`)); out.proto[name] = { ...frames(r), cpu: c }; } },
  async start() { out.start = await page.evaluate(`(()=>{const n=performance.getEntriesByType("navigation")[0]??{};const p=Object.fromEntries(performance.getEntriesByType("paint").map(e=>[e.name,Math.round(e.startTime)]));return{dcl:Math.round(n.domContentLoadedEventEnd),load:Math.round(n.loadEventEnd),...p,nodes:document.getElementsByTagName("*").length}})()`); },
  async arranque() { await sleep(600); const r = await page.evaluate(`(()=>{const o=performance.timeOrigin;const p=performance.getEntriesByType("paint").map(e=>[e.name,Math.round(o+e.startTime)]);const n=performance.getEntriesByType("navigation")[0];const rs=performance.getEntriesByType("resource");return{origen:Math.round(o),p,dcl:Math.round(o+n.domContentLoadedEventEnd),load:Math.round(o+n.loadEventEnd),n:rs.length,js:Math.round(o+Math.max(...rs.map(e=>e.responseEnd)))}})()`); const d=(x)=>x-SPAWNED; out.arranque={ webview:d(r.origen), pintado:r.p.map(([k,v])=>k.slice(6,14)+" "+d(v)).join(", "), ultimoRecurso:d(r.js), load:d(r.load), recursos:r.n }; console.log("ARRANQUE "+LABEL+" "+JSON.stringify(out.arranque)); },
  async grid() {
    await connect("perf"); await setSql("SELECT * FROM wide ORDER BY id"); await runSql();
    await waitFor("cuadricula", `(document.querySelector(".grid-viewport")?.scrollHeight??0)>100000`, 30000);
    out.queryToRows = await page.evaluate("Math.round(performance.now()-window.__run)"); await sleep(1500);
    if (!process.argv.includes("--nohover")) await page.evaluate(HOVER); await sleep(300);
    out.grid = {};
    for (const [name, axis, step, n] of [["lento", "scrollTop", 40, 200], ["rapido", "scrollTop", 400, 200], ["salto", "scrollTop", 1500, 80], ["lado", "scrollLeft", 160, 160]]) {
      const [r, c] = await cost(n, () => run(name, scroll(axis, step, n))); out.grid[name] = { ...frames(r), cpu: c };
      if (TRACE) { const t = await trace(() => run(name, scroll(axis, step, n))); out.grid[name].trace = t.sum; writeFileSync(`${P}/out/trace-${LABEL}-${name}.json`, JSON.stringify(t.events)); }
    }
  },
  async envs() { const e = (p) => readFileSync(`/proc/${p}/environ`, "utf8").split("\0").filter((x) => /WEBKIT|GDK|GSK|WAYLAND|DISPLAY|EGL|LIBGL|NVID/.test(x)); out.web = e(webPid()); const t = readFileSync(`/proc/${webPid()}/stat`, "utf8"); let q = +t.slice(t.lastIndexOf(")") + 2).split(" ")[1]; out.padre = [readFileSync(`/proc/${q}/comm`, "utf8").trim(), ...e(q)]; out.gl = readFileSync(`/proc/${webPid()}/maps`, "utf8").match(/lib(EGL|GLES|gbm|gallium|drm_intel|vulkan)[^\s]*/g)?.filter((x, i, a) => a.indexOf(x) === i); },
  async threads() { const list = () => { const p = webPid(); const o = {}; for (const t of readdirSync(`/proc/${p}/task`)) { const n = readFileSync(`/proc/${p}/task/${t}/comm`, "utf8").trim(); o[n] = (o[n] ?? 0) + 1; } return o; };
    out.antes = list(); await page.evaluate(`(()=>{const d=document.createElement("div");d.style.cssText="position:fixed;width:10px;height:10px;will-change:transform;transform:translateZ(0);background:red;z-index:99";document.body.append(d);return true})()`); await sleep(800); out.despues = list(); },
  async ablate() {
    await connect("perf"); await setSql("SELECT * FROM wide ORDER BY id"); await runSql();
    await waitFor("cuadricula", `(document.querySelector(".grid-viewport")?.scrollHeight??0)>100000`, 30000); await sleep(1500); await page.evaluate(HOVER); await sleep(400);
    const css = (t) => [`(()=>{const s=document.createElement("style");s.id="abl";s.textContent=${JSON.stringify(t)};document.head.append(s);return true})()`, `(document.getElementById("abl").remove(),true)`];
    const A = { nada: ["true", "true"], "nada2": ["true", "true"],
      "sin velos": css(".edge-fade{display:none!important}"), "sin barra": css(".scroll-layer{display:none!important}"),
      "sin columna #": css(".row-gutter{visibility:hidden}"), "sin cabecera": css(".grid-header table{visibility:hidden}"),
      "sin cursor/seleccion": css(".cursor-row,.selection-overlay{display:none!important}"),
      "sin resto de la app": css(".sql-editor,.cm-editor,aside,.sidebar{display:none!important}"),
      "sin bordes ni franjas": css(".data-grid td{border-color:transparent!important}.data-grid tr{background:none!important}"),
      "sin esquinas redondas": css("*{border-radius:0!important}"), "sin sombras": css("*{box-shadow:none!important}"), "sin mascaras": css("*{mask-image:none!important;-webkit-mask-image:none!important}"),
      "sin oyentes de scroll": [`(window.__stop=(e)=>e.stopImmediatePropagation(),window.addEventListener("scroll",window.__stop,true),true)`, `(window.removeEventListener("scroll",window.__stop,true),true)`],
      ...(arg("--css") ? { css: css(arg("--css")) } : {}) };
    const pick = arg("--pick") ? String(arg("--pick")).split(",") : Object.keys(A); out.ablate = {};
    for (const k of pick) { await page.evaluate(A[k][0]); await sleep(150); const [r, c] = await cost(90, () => run(k, scroll("scrollTop", 40, 90))); out.ablate[k] = { p95: pct(r.f).p95, over20: r.f.filter((x) => x > 20).length, main: c.main, skia: c.SkiaCPUWorker }; await page.evaluate(A[k][1]); }
  },
  async debug() { await connect("perf"); await setSql("SELECT * FROM wide ORDER BY id"); await runSql(); await sleep(1500);
    out.dbg = await page.evaluate(`JSON.stringify({a:document.activeElement?.className,focus:document.hasFocus(),n:document.querySelectorAll(".cm-content").length,vis:document.visibilityState,err:[...document.querySelectorAll("[role=alert],[role=status],.toast")].map(e=>e.textContent).slice(0,5),rows:document.querySelectorAll(".grid-viewport td").length,sh:document.querySelector(".grid-viewport")?.scrollHeight})`);
    const { execFileSync } = await import("node:child_process"); execFileSync("grim", ["-o", "HEADLESS-1", P + "/out/shot.png"], { env: { ...process.env, XDG_RUNTIME_DIR: RUN, WAYLAND_DISPLAY: "wayland-1" } }); },
  async prof() {
    await connect("perf"); const n = +arg("--lines"); await setLines(n); await sleep(n > 50000 ? 4000 : 1500);
    const body = `async()=>{const v=${VIEW};v.focus();v.dispatch({selection:{anchor:v.state.doc.length},scrollIntoView:true});await new Promise(r=>setTimeout(r,500));for(let i=0;i<80;i++){await new Promise(r=>setTimeout(r,70));document.execCommand("insertText",false,i%8===7?" ":"x")}await new Promise(r=>setTimeout(r,300));return 1}`;
    let samples = null; const seen = {}; page.on((m) => { seen[m.method] = (seen[m.method] ?? 0) + 1; if (m.method === "ScriptProfiler.trackingComplete") samples = m.params.samples; });
    await page.send("ScriptProfiler.startTracking", { includeSamples: true }); await run("perfil", body); await page.send("ScriptProfiler.stopTracking"); for (let i = 0; i < 60 && !samples; i++) await sleep(100);
    if (!samples) { console.log("sin muestras", seen); return; }
    const st = samples.stackTraces; const self = {}, total = {}; for (const { stackFrames: f } of st) { if (!f.length) continue; const k = (x) => (x.name || "(anonima)") + " " + (x.url ?? "").split("/").pop() + ":" + x.line; self[k(f[0])] = (self[k(f[0])] ?? 0) + 1; for (const x of new Set(f.map(k))) total[x] = (total[x] ?? 0) + 1; }
    const top = (o, c) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, c).map(([k, v]) => `${v} ${k}`).join("\n"); console.log("muestras", st.length, "\nTOTAL\n" + top(total, 60), "\nPROPIO\n" + top(self, 25));
  },
  async stuck() {
    await connect("perf"); await setLines(+arg("--lines")); await sleep(1500);
    await page.evaluate(`(()=>{const v=${VIEW};v.focus();v.dispatch({selection:{anchor:v.state.doc.length},scrollIntoView:true});return true})()`); await sleep(+arg("--settle"));
    let samples = null; const chunks = []; page.on((m) => { if (m.method === "ScriptProfiler.trackingComplete") samples = m.params.samples; });
    if (arg("--perfil")) await page.send("ScriptProfiler.startTracking", { includeSamples: true });
    for (let i = 0; i < 60; i++) { const a = Date.now(); const s = await page.evaluate(`(()=>{const s=performance.now();document.execCommand("insertText",false,${JSON.stringify(i % 8 === 7 ? " " : "x")});return performance.now()-s})()`); const b = Date.now(); const fr = await frameOr(1500); if (!fr.startsWith("ok")) { spawnSync("grim", ["-o", "HEADLESS-1", P + "/out/stuck.png"], { env: { ...process.env, XDG_RUNTIME_DIR: RUN, WAYLAND_DISPLAY: "wayland-1" } }); console.log(fr, "en", i, await page.evaluate("JSON.stringify({foco:document.hasFocus(),act:document.activeElement?.className,tip:[...document.querySelectorAll('.cm-tooltip,[role=dialog]')].map(e=>e.className)})")); await sleep(1500); console.log("luego", await frameOr(1500)); break; } console.log("tecla", i, "sinc", Math.round(s), "cuadro", fr); await sleep(70); }
    if (arg("--perfil")) { await page.send("ScriptProfiler.stopTracking"); for (let i = 0; i < 100 && !samples; i++) await sleep(100); const total = {}, self = {}; const k = (x) => (x.name || "(anonima)") + " " + (x.url ?? "").split("/").pop() + ":" + x.line; for (const { stackFrames: f } of samples?.stackTraces ?? []) { if (!f.length) continue; self[k(f[0])] = (self[k(f[0])] ?? 0) + 1; for (const x of new Set(f.map(k))) total[x] = (total[x] ?? 0) + 1; }
      for (const [t, o] of [["TOTAL", total], ["PROPIO", self]]) console.log(t + "\n" + Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 32).map(([n, v]) => v + " " + n).join("\n")); }
  },
  async block() {
    await connect("perf"); await setLines(+arg("--lines")); await sleep(1500);
    await page.evaluate(`(()=>{const L=window.__log=[];const T=performance.now.bind(performance);const w=(o,k,n)=>{const f=o[k];o[k]=function(...a){const s=T();try{return f.apply(this,a)}finally{const d=T()-s;if(d>12)L.push(Math.round(s)+" "+n+" "+Math.round(d)+"ms "+(typeof a[1]==="string"?a[0]+" "+a[1].length:""))}}};
      w(JSON,"stringify","stringify");w(JSON,"parse","parse");w(Storage.prototype,"setItem","setItem");w(window,"fetch","fetch");w(Worker.prototype,"postMessage","worker.post");w(window,"structuredClone","clone");
      const wt=(k)=>{const f=window[k];window[k]=function(cb,...a){const at=new Error().stack.split("\\n").slice(1,4).join("<").replace(/http[^ ]*\\//g,"");return f.call(window,typeof cb==="function"?function(...x){const s=T();try{return cb.apply(this,x)}finally{const d=T()-s;if(d>25)L.push(Math.round(s)+" "+k+" "+Math.round(d)+"ms "+at)}}:cb,...a)}};["setTimeout","requestAnimationFrame","requestIdleCallback"].forEach(k=>window[k]&&wt(k));
      let last=T();setInterval(()=>{const n=T();if(n-last>80)L.push(Math.round(last)+" PAUSA "+Math.round(n-last)+"ms");last=n},10);
      const v=${VIEW};v.focus();v.dispatch({selection:{anchor:v.state.doc.length},scrollIntoView:true});return true})()`); await sleep(5000);
    page.evaluate(`(()=>{window.__log.push(Math.round(performance.now())+" EMPIEZA");let i=0;const t=setInterval(()=>{if(i>=40){clearInterval(t);window.__log.push(Math.round(performance.now())+" ACABA");return}document.execCommand("insertText",false,i++%8===7?" ":"x")},75);return true})()`);
    for (let i = 0; i < 26; i++) { await sleep(1000); const l = await Promise.race([page.evaluate("window.__log.splice(0)"), sleep(900).then(() => null)]); if (l === null) console.log("  ocupada", i); else for (const x of l) console.log("  " + x); }
  },
  async pausas() {
    await connect("perf"); await setLines(+arg("--lines")); await sleep(1500); const keys = +(arg("--teclas") || 8);
    await page.evaluate(`(()=>{const v=${VIEW};v.focus();v.dispatch({selection:{anchor:v.state.doc.length},scrollIntoView:true});return true})()`); await sleep(+(arg("--settle") || 5000));
    let samples = null; page.on((m) => { if (m.method === "ScriptProfiler.trackingComplete") samples = m.params.samples; });
    if (arg("--perfil")) await page.send("ScriptProfiler.startTracking", { includeSamples: true });
    const r = await run("pausas", `async()=>{const g=[];for(let i=0;i<${keys};i++){const s=performance.now();document.execCommand("insertText",false,i%8===7?" ":"x");const a=performance.now();await new Promise(r=>setTimeout(r,0));const b=performance.now();await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));g.push([a-s,b-a,performance.now()-b].map(Math.round).join("/"));await new Promise(r=>setTimeout(r,75))}return g}`, 40000);
    console.log("PAUSAS " + (arg("--lines")) + " (tecla/tarea/cuadro) " + r.join(" "));
    if (arg("--perfil")) { await page.send("ScriptProfiler.stopTracking"); for (let i = 0; i < 100 && !samples; i++) await sleep(100); const total = {}, self = {}; const k = (x) => (x.name || "(anonima)") + " " + (x.url ?? "").split("/").pop() + ":" + x.line; const st = samples?.stackTraces ?? []; for (const { stackFrames: f } of st) { if (!f.length) continue; self[k(f[0])] = (self[k(f[0])] ?? 0) + 1; for (const x of new Set(f.map(k))) total[x] = (total[x] ?? 0) + 1; }
      console.log("MUESTRAS", st.length); for (const [t, o] of [["TOTAL", total], ["PROPIO", self]]) console.log(t + "\n" + Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 36).map(([n, v]) => v + " " + n).join("\n")); }
  },
  async ui() {
    const db = arg("--db") || "perf_big"; const t = Date.now(); await connect(db);
    out.conectar = await page.evaluate("Math.round(performance.now()-window.__t0)"); await sleep(1500);
    // Accion → [manejador, hasta el siguiente cuadro, hasta que nada se anima, pausa mas larga]
    const act = async (name, js) => { const r = await run(name, `async()=>{const anim=()=>document.getAnimations().filter(a=>a.playState==="running"&&a.effect?.getComputedTiming().iterations!==Infinity).length;let worst=0,last=performance.now(),on=true;const beat=()=>{const n=performance.now();worst=Math.max(worst,n-last);last=n;if(on)setTimeout(beat,0)};beat();const s=performance.now();const ok=await(${js})();const h=performance.now()-s;await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));const f=performance.now()-s;await new Promise(r=>setTimeout(r,20));let quiet=performance.now(),g=0;while(performance.now()-s<1500){await new Promise(r=>requestAnimationFrame(r));if(anim()){quiet=performance.now();g++}else if(performance.now()-quiet>120)break}on=false;return{ok,h:Math.round(h),f:Math.round(f),anim:g?Math.round(quiet-s):0,pausa:Math.round(worst)}}`, 15000).catch((e) => ({ error: String(e).slice(0, 160) })); (out.ui ??= {})[name] = r; await sleep(350); };
    const click = (sel) => `()=>{const e=${sel};if(!e)return "NO ESTA";e.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0}));e.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,button:0}));e.click();return true}`;
    const key = (k, o = "") => `()=>{(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:"${k}",bubbles:true,cancelable:true${o}}));return true}`;
    const by = (t) => `[...document.querySelectorAll("button,[role=tab],[role=menuitem],[role=treeitem] *")].find(e=>(e.getAttribute("aria-label")??e.textContent??"").trim()===${JSON.stringify(t)})`;
    const fold = (t) => `[...document.querySelectorAll(".tree-scroll *")].filter(e=>e.children.length===0&&e.textContent.trim()===${JSON.stringify(t)}).at(-1)`;
    await act("menu Archivo", click(by("Archivo"))); await act("cerrar menu", key("Escape"));
    await act("ajustes abrir", click(by("Abrir ajustes"))); await sleep(400); await act("ajustes cerrar", key("Escape")); await act("ajustes otra vez", click(by("Abrir ajustes"))); await act("ajustes cerrar 2", key("Escape"));
    await act("consola nueva", click(`document.querySelector('[aria-label*="onsola"][class*="new"],[aria-label="Nueva consola"]') ?? ${by("+")}`));
    await act("plegar tablas", click(fold("Tablas"))); await act("desplegar tablas", click(fold("Tablas")));
    const filter = (v) => `()=>{const i=[...document.querySelectorAll("input")].find(e=>/iltrar/.test(e.placeholder));if(!i)return "NO ESTA";i.focus();i.value=${JSON.stringify("")}+${JSON.stringify("__V__")};i.dispatchEvent(new Event("input",{bubbles:true}));return true}`.replace("__V__", v);
    for (const v of ["t", "ta", "tab", "tabl", ""]) await act("filtrar '" + v + "'", filter(v));
    out.nodos = await page.evaluate("[document.getElementsByTagName('*').length,document.querySelectorAll('.tree-scroll *').length]");
    out.botones = arg("--lista") ? await page.evaluate("[...document.querySelectorAll('button,[role=tab]')].slice(0,60).map(e=>(e.getAttribute('aria-label')??e.textContent.trim()).slice(0,40))") : undefined;
  },
  async arbol() {
    await connect("perf_big"); await sleep(1500);
    const r = await run("arbol", `async()=>{const L=[];const w=(n=2)=>new Promise(r=>{const f=()=>n--?requestAnimationFrame(f):r();f()});const sc=document.querySelector(".tree-scroll");
      const lab=()=>document.activeElement?.querySelector?.(".label")?.textContent;const k=async(key,n=1)=>{for(let i=0;i<n;i++){document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true}));await w(1)}};
      const items=()=>[...sc.querySelectorAll('[aria-setsize="5000"]')];const row=(e)=>e.querySelector(".row");
      L.push("alto "+sc.scrollHeight+" pintadas "+items().length);
      const first=items()[0];const base=row(first).getBoundingClientRect().top;row(first).focus();
      const bad=[];for(const e of items()){const want=base+(+e.getAttribute("aria-posinset")-1)*24;if(Math.abs(row(e).getBoundingClientRect().top-want)>1)bad.push(e.getAttribute("aria-posinset"))}L.push("fuera de sitio "+bad.length);
      const names=[lab()];for(let i=0;i<130;i++){await k("ArrowDown");names.push(lab())}L.push("bajar 130: "+names[0]+" → "+names.at(-1)+" distintas "+new Set(names).size);
      const pos=()=>+document.activeElement.closest("[aria-posinset]").getAttribute("aria-posinset");L.push("posicion "+pos());
      sc.scrollTop=60000;await w(3);await k("ArrowDown");L.push("foco lejos y bajar: "+pos());
      await k("End");await w(3);L.push("Fin "+pos()+" "+lab());await k("ArrowUp",60);L.push("subir 60 desde el final: "+pos());
      const before=sc.scrollHeight;await k("ArrowRight");await w(20);L.push("desplegar una: alto +"+(sc.scrollHeight-before));await k("ArrowDown");L.push("dentro: "+lab());await k("ArrowLeft");L.push("al padre: "+pos());await k("ArrowLeft");await w(20);L.push("plegar: alto +"+(sc.scrollHeight-before));
      let blank=0,fr=[],last=0;for(let i=0;i<150;i++){sc.scrollTop=i%2?(i*1500)%118000:sc.scrollTop+300;await new Promise(r=>requestAnimationFrame((t)=>{if(last)fr.push(t-last);last=t;r()}));const b=sc.getBoundingClientRect();for(const y of [20,b.height/2,b.height-20]){const e=document.elementFromPoint(b.left+60,b.top+y);if(!e?.closest(".row"))blank++}}
      L.push("logo "+(document.querySelector(".tab-strip svg,[role=tab] svg,[role=tab] img")?.outerHTML??"nada").slice(0,160));let sm=[],l2=0;sc.scrollTop=40000;await w(5);for(let i=0;i<120;i++){sc.scrollTop+=60;await new Promise(r=>requestAnimationFrame((t)=>{if(l2)sm.push(t-l2);l2=t;r()}))}L.push("rueda >20ms "+sm.filter(x=>x>20).length+"/"+sm.length);L.push("huecos vistos "+blank+" cuadros>20ms "+fr.filter(x=>x>20).length+"/"+fr.length);return L}`, 30000);
    for (const l of r) console.log("ARBOL " + l);
    spawnSync("grim", ["-o", "HEADLESS-1", P + "/out/arbol.png"], { env: { ...process.env, XDG_RUNTIME_DIR: RUN, WAYLAND_DISPLAY: "wayland-1" } });
  },
  // Perfil de una accion repetida: --accion <expresion JS>
  async perfil() {
    await connect(arg("--db") || "perf_big"); await sleep(+(arg("--settle") || 1500)); let samples = null; page.on((m) => { if (m.method === "ScriptProfiler.trackingComplete") samples = m.params.samples; });
    await page.send("ScriptProfiler.startTracking", { includeSamples: true });
    const r = await run("accion", `async()=>{const t=[];for(let i=0;i<${+(arg("--veces") || 5)};i++){const s=performance.now();${arg("--accion")};const h=performance.now()-s;await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));t.push(Math.round(h)+"/"+Math.round(performance.now()-s));await new Promise(r=>setTimeout(r,500))}return t}`);
    await page.send("ScriptProfiler.stopTracking"); for (let i = 0; i < 100 && !samples; i++) await sleep(100);
    const total = {}, self = {}; const k = (x) => (x.name || "(anonima)") + " " + (x.url ?? "").split("/").pop() + ":" + x.line; const st = samples?.stackTraces ?? []; for (const { stackFrames: f } of st) { if (!f.length) continue; self[k(f[0])] = (self[k(f[0])] ?? 0) + 1; for (const x of new Set(f.map(k))) total[x] = (total[x] ?? 0) + 1; }
    console.log("PERFIL manejador/cuadro " + r.join(" ")); for (const [t, o] of [["TOTAL", total], ["PROPIO", self]]) console.log(t + "\n" + Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 45).map(([n, v]) => "  " + v + " " + n).join("\n"));
  },
  // Escribe una consulta como una persona; por letra: manejador + microtareas / hasta el cuadro.
  async escribir() {
    await connect(arg("--db") || "perf_big"); await sleep(2000); const text = arg("--texto") || "SELECT * FROM tabla_0042 t WHERE t.id = 1";
    const r = await run("escribir", `async()=>{const v=${VIEW};v.focus();const o=[];for(const c of ${JSON.stringify(text)}){const s=performance.now();document.execCommand("insertText",false,c);await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));const f=performance.now()-s;let w=0,l=performance.now();const e=l+110;while(performance.now()<e){await new Promise(r=>setTimeout(r,0));const n=performance.now();w=Math.max(w,n-l);l=n}o.push([c,Math.round(f),Math.round(w)])}return{o,pop:document.querySelectorAll(".cm-tooltip-autocomplete li").length,texto:v.state.doc.toString()}}`, 40000);
    console.log("ESCRIBIR letra:cuadro/pausa " + r.o.map(([c, f, w]) => `${c}:${f}/${w}`).join(" ")); const t = r.o.map((x) => Math.max(x[1], x[2])); console.log("RESUMEN", JSON.stringify(pct(t)), r.texto);
  },
  // Salida continua en la terminal: cuanto tarda y cuanto para el hilo.
  async chorro() {
    await connect("perf"); await sleep(+(arg("--settle") || 4000));
    const cmd = arg("--cmd") || "seq 1 1400000; echo FIN_$((1+1))";
    const r = await run("chorro", `async()=>{const w=(ms)=>new Promise(r=>setTimeout(r,ms));(document.querySelector(".cm-content")??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:"t",code:"KeyT",ctrlKey:true,bubbles:true,cancelable:true}));for(let i=0;i<80&&!document.querySelector(".xterm-helper-textarea");i++)await w(50);await w(2500);const ta=document.querySelector(".xterm-helper-textarea");ta.focus();const texto=()=>[...document.querySelectorAll(".xterm-rows > div")].map(d=>d.textContent).join("|");const o=[];for(let v=0;v<2;v++){document.execCommand("insertText",false,${JSON.stringify(cmd)});await w(300);const antes=texto().split("FIN_2").length;ta.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",keyCode:13,bubbles:true,cancelable:true}));const s=performance.now();const g=[];let l=s;await w(60);while(performance.now()-s<30000){await new Promise(r=>requestAnimationFrame(r));const n=performance.now();g.push(n-l);l=n;if(/FIN_2/.test(texto().slice(-400)) && n-s>300)break}g.sort((a,b)=>a-b);o.push({ms:Math.round(performance.now()-s),cuadros:g.length,p50:Math.round(g[g.length>>1]),p95:Math.round(g[Math.floor(g.length*.95)]),max:Math.round(g.at(-1)),mas32:g.filter(x=>x>32).length});document.execCommand("insertText",false,"clear");ta.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",keyCode:13,bubbles:true,cancelable:true}));await w(800)}return{o,fin:texto().slice(-200)}}`, 75000);
    console.log("CHORRO " + JSON.stringify(r));
  },
  async resalte() {
    await connect("perf"); await setSql("SELECT * FROM small ORDER BY id LIMIT 50"); await sleep(800);
    const r = await run("resalte", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const inv=window.__TAURI_INTERNALS__.invoke;const key=(k,o={})=>(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,bubbles:true,cancelable:true}));document.querySelector(".cm-content").focus();key("Enter",{c:1});await w(2500);const vp=document.querySelector(".grid-viewport");const c=vp.querySelector(".grid-body-rows td:nth-child(2)");const b=c.getBoundingClientRect();for(const t of ["pointerdown","pointerup","click"])c.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,clientX:b.left+5,clientY:b.top+5,button:0,buttons:1,pointerId:1,pointerType:"mouse"}));await w(200);
      await inv("plugin:clipboard-manager|write_text",{text:Array.from({length:500},(_,i)=>["nombre "+i,"2024-01-01 00:00:00","12.50"].join("\\t")).join("\\n")});await w(200);key("v",{c:1});await w(2000);vp.scrollTop=0;await w(300);key("f",{c:1});await w(400);document.execCommand("insertText",false,"nombre 4");await w(1500);
      L.push("contador "+(document.querySelector(".find-bar, [class*=find]")?.textContent.trim().replace(/\\s+/g," ").slice(0,60)));L.push("total marcadas "+document.querySelectorAll(".find-match").length+" cuerpos "+vp.querySelectorAll("tbody").length+" primera "+[...vp.querySelectorAll("tbody")].map(t=>t.dataset.firstRow+":"+t.rows.length).slice(-3).join(","));const ob=new MutationObserver(ms=>L.push("mut "+ms.filter(m=>m.type==="attributes").slice(0,3).map(m=>m.target.tagName+"<"+m.oldValue+">"+m.target.className).join(";")+" altas "+ms.filter(m=>m.type==="childList"&&m.addedNodes.length).length));ob.observe(vp.querySelector(".row-inserted").closest("table"),{subtree:true,childList:true,attributes:true,attributeOldValue:true,attributeFilter:["class"]});for(const top of [0,1e7,6000,9000,1e7]){vp.scrollTop=top;await w(300);const f=[...vp.querySelectorAll(".row-inserted")];const debe=f.filter(x=>/nombre 4/.test(x.textContent)).length;L.push("fila "+f.find(x=>/nombre 4/.test(x.textContent))?.outerHTML.slice(0,220));L.push("en "+top+": nuevas "+f.length+" con texto "+debe+" resaltadas "+vp.querySelectorAll(".row-inserted .find-match").length)}return L}`, 40000);
    for (const l of r) console.log("RESALTE " + l);
  },
  async foco() {
    await connect("perf_big"); await sleep(2500);
    const r = await run("foco", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const inv=window.__TAURI_INTERNALS__.invoke;const key=(k,o={})=>(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,bubbles:true,cancelable:true}));const c=(await inv("connect",${JSON.stringify({ kind: "mysql", config: { host: "127.0.0.1", tlsMode: "disabled", port: 43306, database: "perf_big", username: "root", password: "rowly" }, production: false, profileId: "medir", fresh: false })})).connection;const q=(sql)=>inv("execute_query",{connection:c,console:"medir",sql,confirmedStatement:null,page:{offset:0,pageSize:500},executionId:"m"+Math.random()});const sc=document.querySelector(".tree-scroll");try{
      const filas=()=>[...sc.querySelectorAll('[aria-posinset] > .row-wrap > .row')];for(let i=0;i<4&&!filas().length;i++){const cerrada=[...sc.querySelectorAll('li[aria-expanded="false"] > .row, li[aria-expanded="false"] > .row-wrap > .row')][0];cerrada?.click();await w(400)}
      sc.scrollTop=400;await w(300);const t=filas()[19];const nombre=t.textContent.trim();const li=t.closest("li");t.focus();key("ArrowRight");await w(400);key("ArrowDown");await w(100);key("ArrowRight");await w(300);key("ArrowDown");await w(200);key("ArrowDown");await w(200);const a=document.activeElement.textContent.trim().slice(0,30);L.push("tabla "+nombre+" foco en "+a);
      for(let i=0;i<30;i++)await q("CREATE TABLE aaa_"+i+" (id int)");document.querySelector('.tree-scroll')?.parentElement.querySelectorAll("button");const b=[...document.querySelectorAll("button")].find(x=>/recargar|actualizar|refresh|reload/i.test(x.getAttribute("aria-label")??""));L.push("boton "+b?.getAttribute("aria-label"));b.click();await w(4000);const f=document.activeElement;L.push("tras recargar foco en "+f.tagName+" "+f.textContent.trim().slice(0,30)+" de "+f.closest("[aria-posinset]")?.querySelector(".row")?.textContent.trim()+" pos "+f.closest("[aria-posinset]")?.getAttribute("aria-posinset"));
      }finally{for(let i=0;i<30;i++){const x=await inv("execute_query",{connection:c,console:"medir",sql:"DROP TABLE IF EXISTS aaa_"+i,confirmedStatement:"dropTable",page:{offset:0,pageSize:500},executionId:"m"+Math.random()});if(!i)L.push("limpia "+JSON.stringify(x).slice(0,120))}await inv("disconnect",{connection:c})}return L}`, 60000);
    for (const l of r) console.log("FOCO " + l);
  },
  // Ctrl+T: hasta que el panel aparece y hasta que la terminal pinta algo.
  async terminal() {
    await connect("perf"); await sleep(+(arg("--settle") || 6000));
    const r = await run("terminal", `async()=>{const o=[];const press=()=>(document.querySelector(".cm-content")??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:"t",code:"KeyT",ctrlKey:true,bubbles:true,cancelable:true}));for(let i=0;i<4;i++){document.querySelector(".cm-content").focus();const s=performance.now();press();const f=()=>document.querySelector(".xterm, .terminal-view:not(.hidden)");while(!f()&&performance.now()-s<4000)await new Promise(r=>requestAnimationFrame(r));const a=performance.now()-s;let w=0,l=performance.now();const e=l+700;while(performance.now()<e){await new Promise(r=>setTimeout(r,0));const n=performance.now();w=Math.max(w,n-l);l=n}o.push(Math.round(a)+"/"+Math.round(w));(document.activeElement).dispatchEvent(new KeyboardEvent("keydown",{key:"t",code:"KeyT",ctrlKey:true,bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,900))}return o}`, 30000);
    console.log("TERMINAL aparece/pausa " + r.join(" "));
  },
  async perfilConsulta() {
    await connect("perf"); await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1","${arg("--tam") || 5000}"),true)`); await setSql(arg("--sql") || "SELECT * FROM wide ORDER BY id"); await sleep(1500);
    let samples = null; page.on((m) => { if (m.method === "ScriptProfiler.trackingComplete") samples = m.params.samples; });
    const key = `(()=>{const c=document.querySelector(".cm-content");c.focus();c.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",ctrlKey:true,bubbles:true,cancelable:true}));return true})()`;
    await page.send("ScriptProfiler.startTracking", { includeSamples: true }); for (let i = 0; i < +(arg("--veces") || 3); i++) { await page.evaluate(key); await sleep(2200); }
    await page.send("ScriptProfiler.stopTracking"); for (let i = 0; i < 150 && !samples; i++) await sleep(100);
    const total = {}, self = {}; const k = (x) => (x.name || "(anonima)") + " " + (x.url ?? "").split("/").pop() + ":" + x.line; const st = samples?.stackTraces ?? []; for (const { stackFrames: f } of st) { if (!f.length) continue; self[k(f[0])] = (self[k(f[0])] ?? 0) + 1; for (const x of new Set(f.map(k))) total[x] = (total[x] ?? 0) + 1; }
    for (const [t, o] of [["TOTAL", total], ["PROPIO", self]]) console.log(t + "\n" + Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([n, v]) => "  " + v + " " + n).join("\n"));
  },
  // De la tecla a las filas: ida al backend, llegada, y pintar. --sql, --tam
  async consulta() {
    await connect("perf"); await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1","${arg("--tam") || 5000}"),true)`); await setSql(arg("--sql") || "SELECT * FROM wide ORDER BY id"); await sleep(1200);
    await page.evaluate(`(()=>{const L=window.__net=[];const f=window.fetch;window.fetch=async function(u,o){const s=performance.now();const r=await f.apply(this,arguments);const h=performance.now();const wrap=(k)=>{const g=r[k].bind(r);r[k]=async()=>{const a=performance.now();const v=await g();L.push([String(u).split("/").pop(),Math.round(s-window.__run),Math.round(h-window.__run),Math.round(performance.now()-window.__run),typeof v==="string"?v.length:v?.byteLength??0]);return v}};["text","json","arrayBuffer"].forEach(wrap);return r};return true})()`);
    const n = +(arg("--veces") || 4); for (let i = 0; i < n; i++) {
      await page.evaluate(`(()=>{window.__net.length=0;window.__old=document.querySelector(".grid-viewport td")??null;window.__seen=null;window.__pausa=0;const c=document.querySelector(".cm-content");c.focus();window.__run=performance.now();let l=performance.now();const w=()=>{const t=performance.now();window.__pausa=Math.max(window.__pausa,t-l);l=t;if(window.__seen===null||t-window.__run<window.__seen+300)setTimeout(w,0)};w();const chk=()=>{const td=document.querySelector(".grid-viewport td");if(td&&td!==window.__old)requestAnimationFrame(()=>setTimeout(()=>window.__seen=performance.now()-window.__run,0));else requestAnimationFrame(chk)};requestAnimationFrame(chk);c.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",ctrlKey:true,bubbles:true,cancelable:true}));return true})()`);
      await waitFor("filas", "window.__seen!==null", 20000); await sleep(500); const r = await page.evaluate("[Math.round(window.__seen),Math.round(window.__pausa),window.__net]"); const ww = await page.evaluate("(window.__w??[]).splice(0)"); if (ww.length) console.log("ANCHOS filas,primera,total,llamadas,midiendo,peor", JSON.stringify(ww));
      console.log("CONSULTA filas", r[0], "pausa", r[1], r[2].filter((x) => x[4] > 200 || /execute/.test(x[0])).map((x) => `${x[0]}: sale ${x[1]} responde ${x[2]} leida ${x[3]} (${Math.round(x[4] / 1024)} KB)`).join(" | ")); }
  },
  // El comando connect entero, contra los proxies de 40 ms.
  async conectar() {
    await connect("perf"); await sleep(800);
    const base = { host: "127.0.0.1", tlsMode: "disabled" };
    const targets = { mysql: ["mysql", { ...base, port: 43406, database: "perf", username: "root", password: "rowly" }], pg: ["postgres", { ...base, port: 45532, database: "postgres", username: "postgres", password: "rowly" }], "mysql local": ["mysql", { ...base, port: 43306, database: "perf", username: "root", password: "rowly" }] };
    for (const [name, [kind, config]] of Object.entries(targets)) {
      const r = await run("conectar", `async()=>{const o=[];for(let i=0;i<4;i++){const s=performance.now();try{const c=await window.__TAURI_INTERNALS__.invoke("connect",${JSON.stringify({ kind, config, production: false, profileId: "medir", fresh: false })});o.push(Math.round(performance.now()-s));await window.__TAURI_INTERNALS__.invoke("disconnect",{connection:c.connection})}catch(e){o.push(JSON.stringify(e))}await new Promise(r=>setTimeout(r,200))}return o}`, 30000);
      console.log("CONECTAR " + name + " " + r.join(" "));
    }
  },
  // Acciones sobre resultado y editor: manejador / hasta el cuadro / peor pausa en 900 ms.
  async acciones() {
    await connect("perf"); await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1","${arg("--tam") || 5000}"),true)`); await setSql(arg("--sql") || "SELECT * FROM wide ORDER BY id"); await sleep(1000);
    const r = await run("acciones", `async()=>{const L=[];const key=(t,k,o={})=>t.dispatchEvent(new KeyboardEvent("keydown",{key:k,code:o.code??(k.length===1?"Key"+k.toUpperCase():k),ctrlKey:!!o.c,shiftKey:!!o.s,altKey:!!o.a,bubbles:true,cancelable:true}));const ed=()=>document.querySelector(".cm-content"),ac=()=>document.activeElement??document.body;
      const act=async(n,f,ms=900)=>{try{const s=performance.now();const x=f();const h=performance.now()-s;await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));const fr=performance.now()-s;let w=0,wa=0,l=performance.now();const e=l+ms;while(performance.now()<e){await new Promise(r=>setTimeout(r,0));const n2=performance.now();if(n2-l>w){w=n2-l;wa=l-s}l=n2}L.push(n+": "+Math.round(h)+" / "+Math.round(fr)+" / "+Math.round(w)+" (a los "+Math.round(wa)+")"+(x===undefined?" NO ESTA":""))}catch(e){L.push(n+": ERROR "+e.message)}};
      ed().focus();key(ed(),"Enter",{c:1});const t0=performance.now();while((document.querySelector(".grid-viewport td")?0:1)&&performance.now()-t0<9000)await new Promise(r=>setTimeout(r,50));await new Promise(r=>setTimeout(r,1500));
      const vp=document.querySelector(".grid-viewport");const cell=(i)=>vp.querySelectorAll("td:not(.row-number)")[i];const click=(e,o={})=>{if(!e)return;const b=e.getBoundingClientRect();const p={bubbles:true,cancelable:true,clientX:b.left+5,clientY:b.top+5,button:0,buttons:1,pointerId:1,pointerType:"mouse",...o};for(const t of ["pointerdown","mousedown","pointerup","mouseup","click"])e.dispatchEvent(new (t.startsWith("pointer")?PointerEvent:MouseEvent)(t,p));return 1};
      await act("clic en celda",()=>click(cell(5)));await act("clic en otra",()=>click(cell(9)));
      await act("flecha abajo",()=>key(ac(),"ArrowDown"));await act("flecha derecha",()=>key(ac(),"ArrowRight"));await act("pagina abajo",()=>key(ac(),"PageDown"));await act("Ctrl+Fin",()=>key(ac(),"End",{c:1}));await act("Ctrl+Inicio",()=>key(ac(),"Home",{c:1}));
      await act("seleccionar todo",()=>key(ac(),"a",{c:1}));await act("copiar todo",()=>key(ac(),"c",{c:1}),2500);await act("clic suelto",()=>click(cell(5)));
      await act("doble clic editar",()=>{const c=cell(6);click(c);const b=c.getBoundingClientRect();c.dispatchEvent(new MouseEvent("dblclick",{bubbles:true,cancelable:true,clientX:b.left+5,clientY:b.top+5}));return 1});await act("cancelar edicion",()=>key(ac(),"Escape"));
      await act("buscar en resultado",()=>{key(vp,"f",{c:1});return 1});await act("escribir busqueda",()=>{if(!ac().matches("input"))return;document.execCommand("insertText",false,"9");return 1});await act("cerrar busqueda",()=>key(ac(),"Escape"));
      await act("ordenar por columna",()=>click(vp.querySelectorAll(".column-header-label.sorts")[1]),2500);await act("menu de columna",()=>click(vp.querySelector("th button[aria-haspopup]")),1200);await act("cerrar menu",()=>key(ac(),"Escape"));
      ed().focus();await act("formatear",()=>{ed().focus();return key(ed(),"l",{c:1})},1500);await act("formatear otra vez",()=>key(ed(),"l",{c:1}),900);await act("buscar en editor",()=>key(ed(),"f",{c:1}));await act("cerrar",()=>key(ac(),"Escape"));
      await act("historial",()=>{ed().focus();return key(ed(),"h",{c:1})});await act("cerrar",()=>key(ac(),"Escape"));await act("hoja de atajos",()=>key(document.body,"F1"));await act("cerrar",()=>key(ac(),"Escape"));
      await act("barra lateral",()=>key(document.body,"e",{c:1}));await act("barra lateral vuelve",()=>key(document.body,"e",{c:1}));await act("consola nueva",()=>key(ed(),"n",{c:1}));await act("pestaña anterior",()=>key(ed(),"Tab",{c:1,s:1}));await act("pestaña siguiente",()=>key(ed(),"Tab",{c:1}));return L}`, 80000);
    for (const l of r) console.log("ACCION " + l);
    spawnSync("grim", ["-o", "HEADLESS-1", P + "/out/acciones.png"], { env: { ...process.env, XDG_RUNTIME_DIR: RUN, WAYLAND_DISPLAY: "wayland-1" } });
  },
  // Perfil de --accion con un resultado grande a la vista. --antes: preparacion
  async perfilAccion() {
    await connect("perf"); await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1","${arg("--tam") || 5000}"),true)`); await setSql(arg("--sql") || "SELECT * FROM wide ORDER BY id"); await sleep(1000);
    await page.evaluate(`(()=>{window.key=(t,k,o={})=>t.dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,shiftKey:!!o.s,bubbles:true,cancelable:true}));window.clic=(e)=>{const b=e.getBoundingClientRect();const p={bubbles:true,cancelable:true,clientX:b.left+5,clientY:b.top+5,button:0,buttons:1,pointerId:1,pointerType:"mouse"};for(const t of ["pointerdown","mousedown","pointerup","mouseup","click"])e.dispatchEvent(new (t.startsWith("pointer")?PointerEvent:MouseEvent)(t,p))};window.ed=()=>document.querySelector(".cm-content");ed().focus();key(ed(),"Enter",{c:1});return true})()`); await sleep(3000);
    if (arg("--antes")) { await page.evaluate(`(()=>{${arg("--antes")};return true})()`); await sleep(2500); }
    let samples = null; page.on((m) => { if (m.method === "ScriptProfiler.trackingComplete") samples = m.params.samples; });
    const perf = !process.argv.includes("--sinperfil"); if (perf) await page.send("ScriptProfiler.startTracking", { includeSamples: true });
    const r = await run("accion", `async()=>{const t=[];for(let i=0;i<${+(arg("--veces") || 4)};i++){const s=performance.now();${arg("--accion")};const h=performance.now()-s;await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));const f=performance.now()-s;let w=0,l=performance.now();const e=l+1200;while(performance.now()<e){await new Promise(r=>setTimeout(r,0));const n=performance.now();w=Math.max(w,n-l);l=n}t.push(Math.round(h)+"/"+Math.round(f)+"/"+Math.round(w))}return t}`, 40000);
    console.log("PERFIL manejador/cuadro/pausa " + r.join(" ")); if (!perf) return;
    await page.send("ScriptProfiler.stopTracking"); for (let i = 0; i < 150 && !samples; i++) await sleep(100);
    const total = {}, self = {}; const k = (x) => (x.name || "(anonima)") + " " + (x.url ?? "").split("/").pop() + ":" + x.line; const st = samples?.stackTraces ?? []; for (const { stackFrames: f } of st) { if (!f.length || /user-script/.test(f[0].url ?? "")) continue; self[k(f[0])] = (self[k(f[0])] ?? 0) + 1; for (const x of new Set(f.map(k))) if (!/D_PlwsXY/.test(x)) total[x] = (total[x] ?? 0) + 1; }
    for (const [t, o] of [["TOTAL", total], ["PROPIO", self]]) console.log(t + "\n" + Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 26).map(([n, v]) => "  " + v + " " + n).join("\n"));
  },
  // Cuanto cuesta recalcular tras un cambio minimo, con un resultado ancho a la vista.
  async invalida() {
    await connect("perf"); await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1","5000"),true)`); await setSql("SELECT * FROM wide ORDER BY id"); await sleep(800);
    const r = await run("invalida", `async()=>{const L=[];const c=document.querySelector(".cm-content");c.focus();c.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",ctrlKey:true,bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,3500));
      L.push("nodos "+document.querySelectorAll("*").length+" cabecera "+document.querySelectorAll(".grid-viewport th *").length+" cuerpo "+document.querySelectorAll(".grid-viewport td").length);
      const vp=document.querySelector(".grid-viewport"),grid=vp.parentElement;
      const t=async(n,f,u)=>{const o=[];for(let i=0;i<4;i++){await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,30)));document.body.offsetHeight;const s=performance.now();const x=f();getComputedStyle(document.body).color;getComputedStyle(vp.querySelector("td")).color;const a=performance.now()-s;document.body.offsetHeight;vp.scrollWidth;const b=performance.now()-s;u(x);o.push(a.toFixed(1)+"→"+b.toFixed(1))}L.push(n+": "+o.join("  "))};
      const add=(p,tag="div",st="position:fixed;top:0;left:0;width:10px;height:10px")=>()=>{const e=document.createElement(tag);e.style.cssText=st;p.append(e);return e};
      await t("div fijo en body",add(document.body),(e)=>e.remove());await t("div fijo junto a la cuadricula",add(grid),(e)=>e.remove());await t("div fijo dentro del th",add(vp.querySelector("th")),(e)=>e.remove());await t("boton en body",add(document.body,"button"),(e)=>e.remove());await t("input en body",add(document.body,"input"),(e)=>e.remove());
      await t("dialog abierto en body",()=>{const d=document.createElement("dialog");document.body.append(d);d.showModal();return d},(d)=>{d.close();d.remove()});await t("popover manual",()=>{const d=document.createElement("div");d.popover="manual";document.body.append(d);d.showPopover?.();return d},(d)=>d.remove());
      await t("clase en html",()=>document.documentElement.classList.add("x-y"),()=>document.documentElement.classList.remove("x-y"));await t("clase en la cuadricula",()=>grid.classList.add("x-y"),()=>grid.classList.remove("x-y"));await t("aria-expanded en boton del th",()=>{const b=vp.querySelector("th button[aria-haspopup]");b.setAttribute("aria-expanded","true");return b},(b)=>b.setAttribute("aria-expanded","false"));await t("clase en th",()=>{const b=vp.querySelector("th");b.classList.add("x-y");return b},(b)=>b.classList.remove("x-y"));await t("foco a un boton del th",()=>vp.querySelector("th button").focus({preventScroll:true}),()=>c.focus());await t("nada",()=>1,()=>{});return L}`, 60000);
    for (const l of r) console.log("INVALIDA " + l);
  },
  async filtro() {
    await connect("perf"); await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1","5000"),true)`); await setSql("SELECT * FROM wide ORDER BY id"); await sleep(800);
    const r = await run("filtro", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const key=(k,o={})=>(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k,ctrlKey:!!o.c,bubbles:true,cancelable:true}));document.querySelector(".cm-content").focus();key("Enter",{c:1});await w(3500);
      document.querySelector(".grid-viewport th button[aria-haspopup]").click();await w(600);const n=()=>document.querySelectorAll(".column-filter .row").length,list=document.querySelector(".column-filter .list");const val=()=>document.activeElement.closest(".row")?.querySelector(".value")?.textContent??document.activeElement.tagName+" "+(document.activeElement.getAttribute("aria-label")??"");
      L.push("filas al abrir "+n()+" foco "+val()+" mas: "+(list.querySelector(".more")?.textContent??"no"));for(let i=0;i<60;i++){key("ArrowDown");await w(16)}L.push("60 abajo: "+val()+" pintadas "+n());
      list.scrollTop=1e6;await w(100);L.push("al fondo "+n());for(let i=0;i<20;i++){list.scrollTop=1e6;await w(50)}L.push("fondo del todo "+n()+" ultima "+[...list.querySelectorAll(".value")].at(-1).textContent);
      key("Escape");await w(400);document.querySelector(".grid-viewport th button[aria-haspopup]").click();await w(500);const inp=document.querySelector(".column-filter input");const first=document.querySelector(".column-filter button:not(:disabled)");first.focus();key("ArrowUp");await w(200);L.push("arriba desde el primero: "+val()+" pintadas "+n());
      inp?.focus();document.execCommand("insertText",false,"49");await w(300);L.push("buscar 49: pintadas "+n()+" cuenta "+document.querySelector(".column-filter .count")?.textContent);return L}`, 40000);
    for (const l of r) console.log("FILTRO " + l);
  },
  async cabecera() {
    await connect("perf"); await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1","5000"),true)`); await setSql(arg("--sql") || "SELECT * FROM wide ORDER BY id"); await sleep(800);
    const r = await run("cabecera", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const raf=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));const key=(k,o={})=>(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k,ctrlKey:!!o.c,altKey:!!o.a,bubbles:true,cancelable:true}));document.querySelector(".cm-content").focus();key("Enter",{c:1});await w(3500);
      const vp=document.querySelector(".grid-viewport"),ths=[...vp.querySelectorAll(".grid-header th")];const full=()=>ths.filter(t=>t.querySelector(".filter-button")).length;const bad=()=>{const v=vp.getBoundingClientRect();return ths.filter(t=>{const b=t.getBoundingClientRect();return b.right>v.left+60&&b.left<v.right&&!t.querySelector(".filter-button")}).length};
      L.push("columnas "+ths.length+" completas "+full()+" a medias a la vista "+bad());
      const hs=new Set(ths.map(t=>t.offsetHeight));L.push("altos de th distintos "+[...hs].join(","));
      let peor=0,fr=[],last=0;for(let i=0;i<200;i++){vp.scrollLeft=i%10===9?(i*3571)%(vp.scrollWidth-vp.clientWidth):vp.scrollLeft+90;await new Promise(r=>requestAnimationFrame((t)=>{if(last)fr.push(t-last);last=t;r()}));peor=Math.max(peor,bad())}L.push("lateral: peor a medias "+peor+" cuadros >20ms "+fr.filter(x=>x>20).length+"/"+fr.length+" completas "+full());
      vp.scrollLeft=0;await w(200);const b=ths[3].querySelector(".filter-button");b.focus();vp.scrollLeft=9000;await w(300);L.push("foco tras irse lejos: "+(document.activeElement===b)+" conectado "+b.isConnected);document.activeElement.blur();vp.scrollLeft=0;await w(200);
      ths[1].querySelector(".filter-button").focus();vp.querySelectorAll("td")[3];const c=vp.querySelector(".grid-body-rows td");const r0=c.getBoundingClientRect();const p={bubbles:true,cancelable:true,clientX:r0.left+5,clientY:r0.top+5,button:0,buttons:1,pointerId:1,pointerType:"mouse"};for(const t of ["pointerdown","pointerup","click"])c.dispatchEvent(new PointerEvent(t,p));await w(100);
      for(let i=0;i<150;i++){key("ArrowRight");await raf()}await w(200);L.push("150 a la derecha: a medias "+bad()+" izq "+Math.round(vp.scrollLeft));key("ArrowDown",{a:1});await w(400);const pop=document.querySelector(".column-filter");L.push("Alt+abajo abre: "+!!pop+" "+(pop?.getAttribute("aria-label")??"")+" en x "+Math.round(pop?.getBoundingClientRect().left??-1));key("Escape");await w(300);return L}`, 60000);
    for (const l of r) console.log("CABECERA " + l);
    spawnSync("grim", ["-o", "HEADLESS-1", P + "/out/cabecera.png"], { env: { ...process.env, XDG_RUNTIME_DIR: RUN, WAYLAND_DISPLAY: "wayland-1" } });
  },
  // Buscar un valor raro y «Filtrar filas»: solo quedan dos filas muy separadas.
  async disperso() {
    await connect("perf"); await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1","5000"),true)`); await setSql("SELECT * FROM wide ORDER BY id"); await sleep(800);
    const r = await run("disperso", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const key=(k,o={})=>(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,bubbles:true,cancelable:true}));document.querySelector(".cm-content").focus();key("Enter",{c:1});await w(3500);
      const vp=document.querySelector(".grid-viewport"),c=vp.querySelector(".grid-body-rows td"),b=c.getBoundingClientRect();for(const t of ["pointerdown","pointerup","click"])c.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,clientX:b.left+5,clientY:b.top+5,button:0,buttons:1,pointerId:1,pointerType:"mouse"}));await w(200);key("f",{c:1});await w(400);
      const input=document.activeElement;document.execCommand("insertText",false,"${arg("--busca") || "^(1|5000)$"}");await w(200);const btn=[...document.querySelectorAll("button")].filter(x=>/regular|Filtrar filas/i.test(x.getAttribute("aria-label")??x.textContent));L.push("botones "+btn.map(x=>x.getAttribute("aria-label")??x.textContent.trim()).join("|"));
      const medir=async(n,f)=>{const s=performance.now();f();let p=0,l=performance.now();const e=l+1500;while(performance.now()<e){await w(0);const t=performance.now();p=Math.max(p,t-l);l=t}L.push(n+": peor pausa "+Math.round(p)+" celdas "+vp.querySelectorAll("td").length+" filas a la vista "+[...vp.querySelectorAll(".row-number:not(.find-hidden)")].map(x=>x.textContent.trim()).slice(0,6).join(","))};
      for(const x of btn)await medir(x.getAttribute("aria-label")??x.textContent.trim(),()=>x.click());return L}`, 40000);
    for (const l of r) console.log("DISPERSO " + l);
  },
  // Seleccionarlo todo, extender, y pegar muchas filas nuevas.
  async seleccion() {
    await connect("perf"); await setSql(arg("--sql") || "SELECT * FROM wide ORDER BY id"); await sleep(800);
    const r = await run("seleccion", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const key=(k,o={})=>(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,shiftKey:!!o.s,bubbles:true,cancelable:true}));document.querySelector(".cm-content").focus();key("Enter",{c:1});await w(3500);
      const vp=document.querySelector(".grid-viewport"),c=vp.querySelector(".grid-body-rows td"),b=c.getBoundingClientRect();for(const t of ["pointerdown","pointerup","click"])c.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,clientX:b.left+5,clientY:b.top+5,button:0,buttons:1,pointerId:1,pointerType:"mouse"}));await w(300);
      const medir=async(n,f,ms=1500)=>{const s=performance.now();f();const sync=performance.now()-s;let p=0,l=performance.now();const e=l+ms;while(performance.now()<e){await w(0);const t=performance.now();p=Math.max(p,t-l);l=t}L.push(n+": en la tecla "+Math.round(sync)+" peor pausa "+Math.round(p)+" celdas "+vp.querySelectorAll("td").length)};
      await medir("nada",()=>{});await medir("todo",()=>vp.querySelector("[aria-label='Seleccionar todo'],[aria-label^='Seleccionar tod'],[aria-label^='Select all']").click(),3000);await medir("extender",()=>key("ArrowUp",{s:1}),3000);await medir("quitar",()=>key("Escape"),1500);await medir("una",()=>key("ArrowDown"),800);return L}`, 40000);
    for (const l of r) console.log("SELECCION " + l);
  },
  async pegar() {
    await connect("perf"); await setSql("SELECT * FROM small ORDER BY id LIMIT 50"); await sleep(800);
    const r = await run("pegar", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const inv=window.__TAURI_INTERNALS__.invoke;const key=(k,o={})=>(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,shiftKey:!!o.s,bubbles:true,cancelable:true}));const medir=async(n,f,ms=1500,fin)=>{const s=performance.now();await f();const sync=performance.now()-s;let p=sync,l=performance.now(),hecho=0;const e=l+ms;while(performance.now()<e){await w(0);const t=performance.now();p=Math.max(p,t-l);l=t;if(fin&&!hecho&&fin()){hecho=t-s;break}}L.push(n+": en la accion "+Math.round(sync)+" peor pausa "+Math.round(p)+(fin?" listo en "+Math.round(hecho):""))};document.querySelector(".cm-content").focus();key("Enter",{c:1});await w(2500);
      const vp=document.querySelector(".grid-viewport");const sel=async(c)=>{const b=c.getBoundingClientRect();for(const t of ["pointerdown","pointerup","click"])c.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,clientX:b.left+5,clientY:b.top+5,button:0,buttons:1,pointerId:1,pointerType:"mouse"}));await w(200)};
      for(const n of [200,2000,5000]){await sel(vp.querySelector(".grid-body-rows td:nth-child(2)"));await inv("plugin:clipboard-manager|write_text",{text:Array.from({length:n},(_,i)=>["nombre "+i,"2024-01-01 00:00:00","12.50"].join("\\t")).join("\\n")});await w(200);await medir("pegar "+n,()=>key("v",{c:1}),6000);L.push("nuevas "+vp.querySelectorAll(".row-inserted").length+" nodos "+document.getElementsByTagName("*").length+" dialogo "+(document.querySelector("dialog[open]")?.textContent.slice(0,90)??"no"));vp.scrollTop=1e7;await w(300);await medir("flecha",()=>key("ArrowDown"),600)}vp.scrollTop=1e7;await w(300);const ult=[...vp.querySelectorAll(".row-inserted")].at(-1);const vr=vp.getBoundingClientRect(),ur=ult.getBoundingClientRect();L.push("ultima "+ult.textContent.slice(0,30)+" fin "+Math.round(ur.bottom-vr.bottom)+" alto "+Math.round(ur.height));const nums=[...vp.querySelectorAll(".row-number.inserted")].at(-1).getBoundingClientRect();L.push("numero alineado "+Math.round(nums.top-ur.top)+" alto total "+vp.scrollHeight);await sel(ult.cells[1]);for(let i=0;i<60;i++){key("ArrowUp");await w(16)}const a=document.activeElement;L.push("60 arriba: "+a.tagName+" "+a.textContent.slice(0,14)+" dentro "+(a.getBoundingClientRect().top>=vr.top));let f=[],last=0;for(let i=0;i<200;i++){vp.scrollTop-=300;await new Promise(r=>requestAnimationFrame(t=>{if(last)f.push(t-last);last=t;r()}))}L.push("subir: >20ms "+f.filter(x=>x>20).length+"/"+f.length+" foco "+document.activeElement.className.slice(0,20));key("ArrowDown");await w(200);L.push("flecha tras alejarse: "+document.activeElement.textContent.slice(0,14));key("F2");await w(300);const ed=document.querySelector(".cell-editor input");L.push("editor "+ed?.value+" desfase "+Math.round((ed?.getBoundingClientRect().top??0)-0));return L}`, 60000);
    for (const l of r) console.log("PEGAR " + l);
  },
  async crudo() {
    await connect("perf"); await sleep(2500);
    const r = await run("crudo", `async()=>{const inv=window.__TAURI_INTERNALS__.invoke;const L=[];const med=(v)=>v.sort((a,b)=>a-b)[v.length>>1].toFixed(2);const c=await inv("connect",${JSON.stringify({ kind: "mysql", config: { host: "127.0.0.1", tlsMode: "disabled", port: 43306, database: "perf", username: "root", password: "rowly" }, production: false, profileId: "medir", fresh: false })});for(const q of ["SET @a=1","SELECT 1","DO 1","UPDATE small SET id=id WHERE id=1"]){const t=[];for(let i=0;i<60;i++){const s=performance.now();const x=await inv("execute_query",{connection:c.connection,console:"medir",sql:q,confirmedStatement:null,page:{offset:0,pageSize:500},executionId:"m"+Math.random()});t.push(performance.now()-s);if(!i)L.push(q+" "+JSON.stringify(x).slice(0,120))}L.push(q+" "+med(t))}const t=[];for(let i=0;i<60;i++){const s=performance.now();await inv("console_in_transaction",{connection:c.connection,console:"nada"});t.push(performance.now()-s)}L.push("vacio "+med(t));await inv("disconnect",{connection:c.connection});return L}`, 30000);
    for (const l of r) console.log("CRUDO " + l);
  },
  // Quien obliga a calcular estilos durante una accion: cada lectura de layout cara, con su pila.
  async forzados() {
    await connect("perf"); await setSql(arg("--sql") || "SELECT * FROM small ORDER BY id"); await sleep(1500);
    const r = await run("forzados", `async()=>{const L=[];const T0=performance.now();const wrap=(o,k)=>{const d=Object.getOwnPropertyDescriptor(o,k);if(!d)return;const time=(f)=>function(...a){const s=performance.now();const v=f.apply(this,a);const e=performance.now()-s;if(e>=2)L.push(Math.round(s-window.__s)+" "+k+" "+Math.round(e)+"ms "+new Error().stack.split("\\n").slice(1,6).map(x=>x.replace(/@.*\\//," ").replace(/:\\d+$/,"")).join(" < "));return v};if(d.get)Object.defineProperty(o,k,{...d,get:time(d.get)});else o[k]=time(d.value)};
      for(const k of ["getBoundingClientRect","scrollWidth","scrollHeight","clientWidth","clientHeight","scrollTop","scrollLeft","getClientRects","checkVisibility"])wrap(Element.prototype,k);for(const k of ["offsetWidth","offsetHeight","offsetTop","offsetLeft","focus","offsetParent"])wrap(HTMLElement.prototype,k);const g=window.getComputedStyle;window.getComputedStyle=(...a)=>{const c=g(...a);return new Proxy(c,{get:(t,k)=>{const s=performance.now();const v=t[k];const e=performance.now()-s;if(e>=2)L.push(Math.round(s-window.__s)+" estilo."+String(k)+" "+Math.round(e)+"ms "+new Error().stack.split("\\n").slice(1,5).map(x=>x.replace(/@.*\\//," ")).join(" < "));return typeof v==="function"?v.bind(t):v}})};
      const c=document.querySelector(".cm-content");c.focus();window.__s=performance.now();c.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",ctrlKey:true,bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,1200));return L}`, 20000);
    for (const l of r) console.log("FORZADO " + l);
  },
  // Primera consulta de cada consola: la primera de la sesion y las siguientes.
  async primeras() {
    await connect("perf"); await sleep(+(arg("--espera") || 2500)); const t = [];
    for (let i = 0; i < 4; i++) {
      if (i) { await page.evaluate(`(()=>{const c=document.querySelector(".cm-content")??document.body;c.focus();c.dispatchEvent(new KeyboardEvent("keydown",{key:"n",code:"KeyN",ctrlKey:true,bubbles:true,cancelable:true}));return true})()`); await sleep(1200); }
      const r = await run("primeras", `async()=>{const c=[...document.querySelectorAll(".cm-content")].find(x=>x.offsetParent&&x.getBoundingClientRect().width>0);c.focus();document.execCommand("insertText",false,"SELECT * FROM small ORDER BY id");await new Promise(r=>setTimeout(r,900));const vis=()=>[...document.querySelectorAll(".grid-viewport td")].find(x=>x.checkVisibility());const s=performance.now();const old=vis();c.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",ctrlKey:true,bubbles:true,cancelable:true}));let p=0,l=performance.now(),seen=0;while(performance.now()-s<1500){await new Promise(r=>setTimeout(r,0));const n=performance.now();p=Math.max(p,n-l);l=n;const v=vis();if(!seen&&v&&v!==old)seen=n-s}return [Math.round(seen),Math.round(p),document.querySelectorAll(".cm-content").length]}`, 20000); t.push(r.join("/"));
    }
    console.log("PRIMERAS filas/pausa/editores " + t.join("  "));
  },
  // Guardar altas de la cuadricula: --n filas, por el proxy de 40 ms y en local.
  async altas() {
    await connect("perf"); await sleep(800); const n = +(arg("--n") || 500);
    const base = { host: "127.0.0.1", tlsMode: "disabled" };
    const targets = { mysql: ["mysql", "perf", { ...base, port: 43406, database: "perf", username: "root", password: "rowly" }], pg: ["postgres", "public", { ...base, port: 45532, database: "postgres", username: "postgres", password: "rowly" }], "mysql local": ["mysql", "perf", { ...base, port: 43306, database: "perf", username: "root", password: "rowly" }], "pg local": ["postgres", "public", { ...base, port: 45432, database: "postgres", username: "postgres", password: "rowly" }] };
    for (const [name, [kind, schema, config]] of Object.entries(targets)) {
      if (arg("--solo") && !name.endsWith(arg("--solo"))) continue; if (!arg("--solo") && name.endsWith("local")) continue;
      const r = await run("altas", `async()=>{const inv=window.__TAURI_INTERNALS__.invoke;try{const c=(await inv("connect",${JSON.stringify({ kind, config, production: false, profileId: "medir", fresh: false })})).connection;await inv("set_visible_schemas",{connection:c,names:[${JSON.stringify(schema)}],refresh:true});
        const inserts=Array.from({length:${n}},(_,i)=>[{column:"id",dataType:"int",value:{kind:"text",value:String(i)}},{column:"n",dataType:"varchar",value:{kind:"text",value:"fila "+i}}]);const s=performance.now();const done=await inv("apply_result_changes",{connection:c,target:{schema:${JSON.stringify(schema)},table:"altas_perf"},changes:{deletes:[],updates:[],inserts},confirmed:true});const t=Math.round(performance.now()-s);await inv("disconnect",{connection:c});return done+" filas "+t+" ms"}catch(e){return JSON.stringify(e)}}`, 60000);
      console.log("ALTAS " + name + " " + r);
    }
  },
  // Script con 20 CREATE seguidos y un SELECT, en la base de --db.
  async ddl() {
    await connect(arg("--db") || "perf"); await sleep(1500);
    await setSql(Array.from({ length: 20 }, (_, i) => `CREATE TABLE IF NOT EXISTS ddl_perf_${i} (id INT PRIMARY KEY);`).join("\n") + "\nSELECT 4242 AS fin;"); await sleep(2000);
    for (let v = 0; v < 3; v++) {
      const r = await run("ddl", `async()=>{const c=document.querySelector(".cm-content");c.focus();const key=(k)=>document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:true,bubbles:true,cancelable:true}));key("a");await new Promise(r=>setTimeout(r,300));const old=[...document.querySelectorAll(".grid-viewport td")].find(x=>x.textContent.includes("4242"));const s=performance.now();key("Enter");while(performance.now()-s<55000){const n=[...document.querySelectorAll(".grid-viewport td")].find(x=>x.textContent.includes("4242"));if(n&&n!==old)return Math.round(performance.now()-s);await new Promise(r=>setTimeout(r,2))}return -1}`, 60000);
      console.log("DDL 20 tablas y un SELECT: " + r + " ms"); await sleep(2500);
      if (arg("--ver")) console.log("DDL en el explorador: " + await run("ver", `async()=>{const t=await window.__TAURI_INTERNALS__.invoke("list_tables",{connection:await (async()=>{for(let i=1;i<9;i++){try{await window.__TAURI_INTERNALS__.invoke("list_tables",{connection:i});return i}catch{}}})()});return t.filter(x=>x.name.startsWith("ddl_perf_")).length+" conocidas, "+[...document.querySelectorAll("[role=treeitem]")].filter(x=>x.textContent.includes("ddl_perf_")).length+" en el arbol (si esta desplegado)"}`));
    }
  },
  // Exportar 300.000 filas de 6 columnas a cada formato.
  async exportar() {
    await connect("perf"); await sleep(1000);
    const sql = "SELECT a.id, b.id AS otro, 'texto de prueba' AS nombre, 12.50 AS precio, NOW() AS fecha, NULL AS nada FROM wide a JOIN (SELECT id FROM wide ORDER BY id LIMIT 60) b";
    for (const format of ["csv", "json", "sql", "tsv"]) {
      const r = await run("exportar", `async()=>{const inv=window.__TAURI_INTERNALS__.invoke;let c=null;for(let i=1;i<9&&c===null;i++){try{await inv("list_tables",{connection:i});c=i}catch{}}const s=performance.now();try{const x=await inv("export_query_to_file",{request:{connection:c,sql:${JSON.stringify(sql)},console:"m",format:${JSON.stringify(format)},headers:true,tableName:"t",path:${JSON.stringify((process.env.XDG_RUNTIME_DIR ?? "/tmp") + "/exp." + format)}}});return x.rows+" filas "+Math.round(performance.now()-s)+" ms"}catch(e){return JSON.stringify(e)}}`, 60000);
      console.log("EXPORTAR " + format + " " + r);
    }
  },
  // Abrir --lines lineas y saltar al final: cuanto tarda el subrayado del error que hay ahi, y la peor pausa.
  async salto() {
    await connect("perf"); const n = +(arg("--lines") || 100000);
    for (let v = 0; v < 3; v++) {
      const r = await run("salto", `async()=>{const c=document.querySelector(".cm-content");c.focus();const key=(k,o={})=>c.dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,bubbles:true,cancelable:true}));key("a",{c:1});const text=Array.from({length:${n}},(_,i)=>"SELECT id, "+(i+${v}*1e6)+" AS n FROM small WHERE id = "+i+";").join("\\n")+"\\nSELECT FROM WHERE no_"+${v}+" ((;";const d=new DataTransfer();d.setData("text/plain",text);const s0=performance.now();c.dispatchEvent(new ClipboardEvent("paste",{clipboardData:d,bubbles:true,cancelable:true}));const pegar=Math.round(performance.now()-s0);
        const s=performance.now();key("End",{c:1});const v=document.querySelector(".cm-scroller");v.scrollTop=v.scrollHeight;let p=0,l=performance.now(),P=[];const marca=()=>[...document.querySelectorAll(".cm-content [class*=cm-lintRange],.cm-content [class*=cm-sql],.cm-content [class*=diagnostic],.cm-content [class*=error]")].length;while(performance.now()-s<15000){await new Promise(r=>setTimeout(r,0));const t=performance.now();if(t-l>50)P.push(Math.round(t-l));p=Math.max(p,t-l);l=t;if(t-s>100&&marca())break}return "pegar "+pegar+" ms, marcado a los "+Math.round(performance.now()-s)+" ms, peor pausa "+Math.round(p)+", pausas >50: "+P.join(" ")+" | "+[...document.querySelectorAll(".cm-line")].slice(-1)[0]?.innerHTML.slice(0,160)}`, 30000);
      console.log("SALTO " + r); await sleep(1000);
    }
  },
  // Un espacio con cinco conexiones de 5.000 tablas: filtrar el explorador, escribir y cambiar de consola.
  async cinco() {
    const n = +(arg("--conexiones") || 5), db = arg("--db") || "perf_big"; const all = Array.from({ length: n }, (_, i) => profile("p" + (i + 1), "Perf " + (i + 1), db));
    await page.evaluate(`window.__TAURI_INTERNALS__.invoke("save_space",{space:{version:1,id:"p1",name:"Perf 1",connections:${JSON.stringify(all.map((x) => x.id))},lastOpenedAt:1}}).catch(e=>console.log(e)),localStorage.setItem("khipu:connection-profiles",${JSON.stringify(JSON.stringify(all))}),true`); await sleep(500); await page.evaluate("location.reload(),true");
    await sleep(900); await waitFor("lista", `(document.querySelectorAll(".landing-header .tabs button")[1]?.click(), !!document.querySelector(".card-main"))`);
    await page.evaluate(`[...document.querySelectorAll(".card-main")].find(x=>x.textContent.includes("Perf 1")).click(),true`);
    const clave = `(()=>{const i=document.querySelector("#password");if(!i)return false;i.value="rowly";i.dispatchEvent(new Event("input",{bubbles:true}));document.querySelector('form button[type="submit"]').click();return true})()`;
    await waitFor("clave", clave); await waitFor("editor", `!!document.querySelector(".cm-content")`, 30000); await sleep(2500);
    for (let i = 2; i <= n; i++) {
await page.evaluate(`document.querySelector('.connection-row[data-profile="p${i}"] .row').click(),true`);
      await sleep(600); await page.evaluate(clave); await sleep(1800);
    }
    console.log("CINCO arbol " + await page.evaluate(`(()=>{const f=[...document.querySelectorAll("*")].filter(x=>x.childElementCount===0&&/^Perf \\d/.test(x.textContent.trim()));return f.map(x=>{const r=x.closest("[aria-expanded]");return x.textContent.trim()+"<"+x.className+" en "+(x.parentElement?.tagName+"."+x.parentElement?.className)+" exp="+r?.getAttribute("aria-expanded")}).join(" | ")})()`));
    console.log("CINCO tablas por conexion " + await run("cuantas", `async()=>{const o=[];for(let i=1;i<14;i++){try{o.push(i+":"+(await window.__TAURI_INTERNALS__.invoke("list_tables",{connection:i})).length)}catch{}}return o.join(" ")}`));
    console.log("CINCO raices " + await page.evaluate(`[...document.querySelectorAll("[role=treeitem]")].filter(x=>x.getAttribute("aria-level")==="1").map(x=>x.textContent.trim().slice(0,30)+"/"+x.getAttribute("aria-expanded")).join(" | ")`));
    const r = await run("cinco", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const raf=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));const medir=async(n,f)=>{const s=performance.now();f();const a=performance.now()-s;await raf();let p=0,l=performance.now();const t=l-s;while(performance.now()-s<500){await w(0);const q=performance.now();p=Math.max(p,q-l);l=q}L.push(n+": accion "+Math.round(a)+" pintado "+Math.round(t)+" peor pausa despues "+Math.round(p))};
      const inp=document.querySelector(".explorer input, aside input, input[type=search]");L.push("buscador "+(inp?.placeholder??inp?.getAttribute("aria-label")??"NO"));if(inp){inp.focus();for(const ch of "tab_0"){await medir("filtrar '"+ch+"'",()=>document.execCommand("insertText",false,ch))}await medir("vaciar",()=>{inp.select();document.execCommand("delete")});for(let v=0;v<3;v++){inp.focus();document.execCommand("insertText",false,"tab_0");await w(500);await medir("vaciar otra vez",()=>{inp.select();document.execCommand("delete")});L.push("nodos del arbol "+document.querySelectorAll(".tree-scroll *").length+", tramos pintados "+[...document.querySelectorAll(".tree-scroll ul")].map(u=>u.querySelectorAll(":scope > [role=treeitem]").length).join(" "))}}
      const ed=document.querySelector(".cm-content");ed.focus();for(const ch of "SELECT * FROM t")await medir("tecla "+ch,()=>document.execCommand("insertText",false,ch));
      const k=(k)=>document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:k,code:"Key"+k.toUpperCase(),ctrlKey:true,bubbles:true,cancelable:true}));await medir("consola nueva",()=>k("n"));await w(600);L.push("nodos "+document.querySelectorAll("*").length);return L}`, 60000);
    for (const l of r) console.log("CINCO " + l);
  },
  // En cada cuadro tras vaciar el filtro, desplegar o saltar: hay fila pintada en cada punto de la vista.
  async huecos() {
    await connect("perf_big"); await sleep(2500);
    const r = await run("huecos", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const sc=document.querySelector(".tree-scroll");const vacios=()=>{const b=sc.getBoundingClientRect();let n=0;const fin=Math.min(b.bottom,b.top+sc.scrollHeight-sc.scrollTop);for(let y=b.top+14;y<fin-14;y+=24){const e=document.elementFromPoint(b.left+60,y);if(!e?.closest(".row,.connection-row,[role=treeitem]"))n++}return n};
      const vigilar=async(n,f,ms=500)=>{const o=[];let vivo=true;const c=()=>{o.push(vacios());if(vivo)requestAnimationFrame(c)};f();requestAnimationFrame(c);await w(ms);vivo=false;L.push(n+": cuadros "+o.length+", con huecos "+o.filter(Boolean).length+" (max "+Math.max(...o)+")")};
      const key=(k)=>document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k,bubbles:true,cancelable:true}));const donde=()=>document.activeElement.textContent.trim().slice(0,24);
      const inp=document.querySelector(".explorer input, aside input, input[type=search]");for(let v=0;v<2;v++){inp.focus();document.execCommand("insertText",false,"tab_00");await w(500);await vigilar("vaciar",()=>{inp.select();document.execCommand("delete")})}
      document.querySelector(".connection-row .row").focus();await vigilar("Fin",()=>key("End"));L.push("Fin llega a "+donde());key("ArrowUp");await w(60);L.push("arriba: "+donde());await vigilar("Inicio",()=>key("Home"));L.push("Inicio llega a "+donde());
      for(let v=0;v<2;v++){inp.focus();document.execCommand("insertText",false,"tab_00");await w(500);inp.select();document.execCommand("delete");for(let i=0;i<200&&!document.querySelector('[aria-setsize="5000"]');i++)await w(1);const n=()=>document.querySelectorAll('[aria-setsize="5000"]').length;const antes=n();document.querySelector('[aria-setsize="5000"] .row').focus();key("End");L.push("Fin al instante (pintadas "+antes+"): "+document.activeElement.closest("[aria-posinset]")?.getAttribute("aria-posinset"));await vigilar("tras Fin",()=>{});key("Home");await w(100)}
      await vigilar("salto con la barra",()=>{sc.scrollTop=sc.scrollHeight/2});return L}`, 40000);
    for (const l of r) console.log("HUECOS " + l);
  },
  async guion() {
    await connect("perf"); const n = +(arg("--n") || 100);
    await setSql(Array.from({ length: n }, (_, i) => `SET @a${i} = ${i};`).join("\n") + "\nSELECT 99 AS fin;"); await sleep(1500);
    const r = await run("guion", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const inv=window.__TAURI_INTERNALS__.invoke;const key=(k,o={})=>(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,shiftKey:!!o.s,bubbles:true,cancelable:true}));const medir=async(n,f,ms=1500,fin)=>{const s=performance.now();await f();const sync=performance.now()-s;let p=sync,l=performance.now(),hecho=0;const e=l+ms;while(performance.now()<e){await w(0);const t=performance.now();p=Math.max(p,t-l);l=t;if(fin&&!hecho&&fin()){hecho=t-s;break}}L.push(n+": en la accion "+Math.round(sync)+" peor pausa "+Math.round(p)+(fin?" listo en "+Math.round(hecho):""))};document.querySelector(".cm-content").focus();key("a",{c:1});await w(300);{const c=[],o=window.fetch;window.fetch=async(...x)=>{const t=performance.now();const y=await o(...x);const u=String(x[0]?.url??x[0]);if(/execute_query/.test(u))c.push([t,performance.now()]);(window.__all??=[]).push(u.split("/").pop()+" "+Math.round(t-window.__s)+"-"+Math.round(performance.now()-window.__s));return y};window.__c=c;window.__s=performance.now()}await medir("guion ${n}",()=>key("Enter",{c:1}),20000,()=>/99/.test(document.querySelector(".grid-viewport td")?.textContent??""));const c=window.__c;const al=window.__all;L.push(al.slice(0,4).join(" | ")+" ... "+al.slice(-6).join(" | "));const med=(v)=>v.sort((a,b)=>a-b)[v.length>>1]?.toFixed(1);L.push("ipc "+c.length+" mediana "+med(c.map(x=>x[1]-x[0]))+" hueco entre "+med(c.slice(1).map((x,i)=>x[0]-c[i][1])));return L}`, 40000);
    for (const l of r) console.log("GUION " + l);
  },
  async salida() {
    await connect("perf"); await sleep(3000);
    const r = await run("salida", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const inv=window.__TAURI_INTERNALS__.invoke;const key=(k,o={})=>(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,shiftKey:!!o.s,bubbles:true,cancelable:true}));const medir=async(n,f,ms=1500,fin)=>{const s=performance.now();await f();const sync=performance.now()-s;let p=sync,l=performance.now(),hecho=0;const e=l+ms;while(performance.now()<e){await w(0);const t=performance.now();p=Math.max(p,t-l);l=t;if(fin&&!hecho&&fin()){hecho=t-s;break}}L.push(n+": en la accion "+Math.round(sync)+" peor pausa "+Math.round(p)+(fin?" listo en "+Math.round(hecho):""))};document.querySelector(".cm-content").focus();key("t",{c:1});await w(2500);const ta=document.querySelector(".xterm-helper-textarea");ta.focus();const txt=()=>document.querySelector(".xterm-rows")?.textContent??"";
      const teclear=(x)=>{document.execCommand("insertText",false,x);ta.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",keyCode:13,bubbles:true,cancelable:true}))};let f=[],last=0,on=true;const tick=(t)=>{if(last)f.push(t-last);last=t;if(on)requestAnimationFrame(tick)};
      requestAnimationFrame(tick);await medir("seq 300000",()=>teclear("seq 1 300000; echo LISTO$((1+1))"),25000,()=>/LISTO2/.test(txt()));on=false;L.push("cuadros "+f.length+" >20ms "+f.filter(x=>x>20).length+" >50ms "+f.filter(x=>x>50).length+" ultimo "+txt().slice(-40));return L}`, 60000);
    for (const l of r) console.log("SALIDA " + l);
  },
  // Con las primeras filas ocultas: flecha y F2 desde el foco del grid. Y lo guardado.
  async ocultas() {
    await connect("perf"); await setSql("SELECT * FROM small ORDER BY id LIMIT 200"); await sleep(800);
    const r = await run("ocultas", `async()=>{const L=[];const w=(ms)=>new Promise(r=>setTimeout(r,ms));const key=(k,o={})=>(document.activeElement??document.body).dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,bubbles:true,cancelable:true}));document.querySelector(".cm-content").focus();key("Enter",{c:1});await w(2500);
      const vp=document.querySelector(".grid-viewport");const grid=vp.closest('[tabindex]')??vp;grid.focus();key("f",{c:1});await w(400);document.execCommand("insertText",false,"^(40|41)$");await w(200);
      for(const x of [...document.querySelectorAll("button")].filter(x=>/regular|Filtrar filas/i.test(x.getAttribute("aria-label")??"")))x.click();await w(500);
      const seen=()=>[...vp.querySelectorAll(".grid-body-rows tr:not(.find-hidden)")].map(x=>x.cells[0].textContent.trim()).filter(Boolean).slice(0,5).join(",");L.push("a la vista "+seen());
      grid.focus();L.push("foco "+document.activeElement.tagName+"."+document.activeElement.className);key("ArrowDown");await w(300);const a=document.activeElement;L.push("tras flecha: "+a.tagName+" fila oculta "+!!a.closest("tr.find-hidden")+" texto "+a.textContent.trim().slice(0,20)+" fila "+(a.closest("tr")?.querySelector(".row-number")?.textContent.trim()??a.closest("tr")?.rowIndex));
      key("ArrowDown");await w(300);L.push("otra: "+document.activeElement.textContent.trim().slice(0,20));
      const ks=[...Array(localStorage.length).keys()].map(i=>localStorage.key(i)).filter(k=>k.includes("query-consoles"));L.push("claves "+ks.join(" | "));return L}`, 40000);
    for (const l of r) console.log("OCULTAS " + l);
  },
  // Tiempo de execute_query por tipo de sentencia a 40 ms de distancia (÷40 ≈ viajes).
  async viajes() {
    await connect("perf"); await sleep(800); const base = { host: "127.0.0.1", tlsMode: "disabled" };
    const T = { mysql: ["mysql", { ...base, port: 43406, database: "perf", username: "root", password: "rowly" }, ["SELECT * FROM small", "SELECT * FROM small LIMIT 5", "SHOW TABLES", "UPDATE small SET id=id WHERE id=1", "SELECT 1", "SET @a=1", "BEGIN", "COMMIT", "CREATE TEMPORARY TABLE IF NOT EXISTS zz(a int)", "ANALYZE TABLE small"]], pg: ["postgres", { ...base, port: 45532, database: "postgres", username: "postgres", password: "rowly" }, ["SELECT * FROM pg_class", "SELECT * FROM pg_class LIMIT 5", "SHOW timezone", "CREATE TEMP TABLE IF NOT EXISTS zz(a int)", "UPDATE zz SET a=1 WHERE a=2", "SELECT 1", "SET search_path=public", "BEGIN", "COMMIT"]] };
    for (const [name, [kind, config, sqls]] of Object.entries(T)) {
      const r = await run("viajes", `async()=>{const inv=window.__TAURI_INTERNALS__.invoke;const o=[];const c=await inv("connect",${JSON.stringify({ kind, config, production: false, profileId: "medir", fresh: false })});for(const q of ${JSON.stringify(sqls)}){const t=[];for(let i=0;i<3;i++){const s=performance.now();const page={offset:0,pageSize:500};let x=await inv("execute_query",{connection:c.connection,console:"medir",sql:q,confirmedStatement:null,page,executionId:"m"+Math.random()});if(x.type!=="completed"&&x.statement){x=await inv("execute_query",{connection:c.connection,console:"medir",sql:q,confirmedStatement:x.statement,page,executionId:"m"+Math.random()})}t.push(Math.round(performance.now()-s)+(x.type!=="completed"?"?"+x.type:x.result.type==="error"?"!":""))}o.push(q.slice(0,34)+": "+t.join(" "))}await inv("disconnect",{connection:c.connection});return o}`, 60000);
      for (const l of r) console.log("VIAJES " + name + " | " + l);
    }
  },
  // SHOW WARNINGS tras una sentencia con aviso, y la primera consulta de la sesion como en la app (catalogo cargado, 8 s despues).
  async avisos() {
    await connect("perf"); await sleep(800);
    const base = { host: "127.0.0.1", tlsMode: "disabled" };
    const exec = `const ex=async(inv,c,con,q)=>{const page={offset:0,pageSize:500};const s=performance.now();let x=await inv("execute_query",{connection:c.connection,console:con,sql:q,confirmedStatement:null,page,executionId:"m"+Math.random()});if(x.type!=="completed"&&x.statement)x=await inv("execute_query",{connection:c.connection,console:con,sql:q,confirmedStatement:x.statement,page,executionId:"m"+Math.random()});return [Math.round(performance.now()-s),x.result??x]};`;
    const r = await run("avisos", `async()=>{${exec}const inv=window.__TAURI_INTERNALS__.invoke;const o=[];const c=await inv("connect",${JSON.stringify({ kind: "mysql", config: { ...base, port: 43306, database: "perf", username: "root", password: "rowly" }, production: false, profileId: "medir", fresh: false })});await ex(inv,c,"a","CREATE TEMPORARY TABLE av(a TINYINT)");await ex(inv,c,"a","SET sql_mode=''");await ex(inv,c,"a","INSERT INTO av VALUES (9999)");const [,w]=await ex(inv,c,"a","SHOW WARNINGS");o.push("SHOW WARNINGS: "+JSON.stringify(w.rows??w));await inv("disconnect",{connection:c.connection});return o}`, 30000);
    for (const l of r) console.log("AVISOS " + l);
    for (const [kind, config] of [["mysql", { ...base, port: 43406, database: "perf", username: "root", password: "rowly" }], ["postgres", { ...base, port: 45532, database: "postgres", username: "postgres", password: "rowly" }]]) {
      const l = await run("primera", `async()=>{${exec}const inv=window.__TAURI_INTERNALS__.invoke;const c=await inv("connect",${JSON.stringify({ kind, config, production: false, profileId: "medir", fresh: false })});const w=(ms)=>new Promise(r=>setTimeout(r,ms));await w(8000);const o=[];for(const con of ["a","a","b","b","c"])o.push((await ex(inv,c,con,"SELECT 1 AS x"))[0]);await inv("disconnect",{connection:c.connection});return o.join(" ")}`, 40000);
      console.log("PRIMERA " + kind + " (consola a a b b c): " + l);
    }
  },
  // Una accion y todo lo que hace el motor despues: estilos, layout, pintado.
  async recarga() {
    await sleep(1500);
    let raw = ""; const recs = []; const walk = (r, d, base) => { recs.push({ t: r.type, s: r.startTime, e: r.endTime ?? r.startTime, d, x: r.data?.type ?? r.data?.functionName ?? r.data?.scriptName?.split("/").pop() ?? "" }); for (const c of r.children ?? []) walk(c, d + 1); };
    page.on((m) => { if (m.method === "Timeline.eventRecorded") raw ||= JSON.stringify(m.params).slice(0, 1500), walk(m.params.record, 0); });
    for (const x of ["Inspector.enable", "Page.enable", "Runtime.enable", "Console.enable", "Debugger.enable", "Heap.enable", "CPUProfiler.startTracking", "Inspector.initialized"]) await page.send(x, {}).catch((e) => console.log(x, String(e).slice(0, 80))); await page.send("Timeline.enable").catch(() => {}); await page.send("Timeline.start", {});
    await page.evaluate("(setTimeout(()=>location.reload(),50),true)"); await sleep(1500); await page.send("Timeline.stop"); await sleep(400);
    const t0 = Math.min(...recs.map((r) => r.s)); const min = +(arg("--min") || 0.004);
    const sum = {}; for (const r of recs) sum[r.t] = (sum[r.t] ?? 0) + (r.e - r.s);
    console.log("LINEA suma " + Object.entries(sum).sort((a, b) => b[1] - a[1]).slice(0, 9).map(([k, v]) => k + " " + Math.round(v * 1000)).join(" | "));
    for (const r of recs.sort((a, b) => a.s - b.s)) if (r.e - r.s >= min) console.log("LINEA " + String(Math.round((r.s - t0) * 1000)).padStart(5) + " " + "  ".repeat(r.d) + r.t + " " + ((r.e - r.s) * 1000).toFixed(1) + " " + r.x);
  },
  async linea() {
    await connect("perf"); await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1","${arg("--tam") || 5000}"),true)`); await setSql(arg("--sql") || "SELECT * FROM wide ORDER BY id"); await sleep(1000);
    await page.evaluate(`(()=>{window.key=(t,k,o={})=>t.dispatchEvent(new KeyboardEvent("keydown",{key:k,code:k.length===1?"Key"+k.toUpperCase():k,ctrlKey:!!o.c,shiftKey:!!o.s,bubbles:true,cancelable:true}));${arg("--antes") || ""};return true})()`); await sleep(3500);
    let raw = ""; const recs = []; const walk = (r, d, base) => { recs.push({ t: r.type, s: r.startTime, e: r.endTime ?? r.startTime, d, x: r.data?.type ?? r.data?.functionName ?? r.data?.scriptName?.split("/").pop() ?? "" }); for (const c of r.children ?? []) walk(c, d + 1); };
    page.on((m) => { if (m.method === "Timeline.eventRecorded") raw ||= JSON.stringify(m.params).slice(0, 1500), walk(m.params.record, 0); });
    for (const x of ["Inspector.enable", "Page.enable", "Runtime.enable", "Console.enable", "Debugger.enable", "Heap.enable", "CPUProfiler.startTracking", "Inspector.initialized"]) await page.send(x, {}).catch((e) => console.log(x, String(e).slice(0, 80))); await page.send("Timeline.enable").catch(() => {}); await page.send("Timeline.start", {});
    await page.evaluate(`(()=>{${arg("--accion")};return true})()`); await sleep(1800); await page.send("Timeline.stop"); await sleep(400);
    const t0 = Math.min(...recs.map((r) => r.s)); const min = +(arg("--min") || 0.004);
    const sum = {}; for (const r of recs) sum[r.t] = (sum[r.t] ?? 0) + (r.e - r.s);
    console.log("LINEA suma " + Object.entries(sum).sort((a, b) => b[1] - a[1]).slice(0, 9).map(([k, v]) => k + " " + Math.round(v * 1000)).join(" | "));
    for (const r of recs.sort((a, b) => a.s - b.s)) if (r.e - r.s >= min) console.log("LINEA " + String(Math.round((r.s - t0) * 1000)).padStart(5) + " " + "  ".repeat(r.d) + r.t + " " + ((r.e - r.s) * 1000).toFixed(1) + " " + r.x);
  },
  // CPU de todos los procesos de la app sin tocar nada, con distintas cosas a la vista, y memoria tras uso repetido.
  async reposo() {
    const procs = () => { const root = app.pid, kids = new Map(); for (const e of readdirSync("/proc")) if (/^\d+$/.test(e)) try { const t = readFileSync(`/proc/${e}/stat`, "utf8"); const f = t.slice(t.lastIndexOf(")") + 2).split(" "); kids.set(+e, { p: +f[1], cpu: +f[11] + +f[12], n: t.slice(t.indexOf("(") + 1, t.lastIndexOf(")")) }); } catch {} const mine = (p) => { for (let i = 0; i < 12 && p > 1; i++) { if (p === root) return true; p = kids.get(p)?.p ?? 0; } return false; }; return [...kids].filter(([p]) => mine(p)); };
    const quiet = async (what, s = 12) => { await sleep(3000); const a = new Map(procs()); await sleep(s * 1000); const r = procs().map(([p, x]) => [x.n, (x.cpu - (a.get(p)?.cpu ?? 0)) * 10]).filter(([, ms]) => ms > 0); const mem = procs().reduce((m, [p]) => { try { return m + +(/^Private_Dirty:\s+(\d+)/m.exec(readFileSync(`/proc/${p}/smaps_rollup`, "utf8"))?.[1] ?? 0); } catch { return m; } }, 0); console.log(`REPOSO ${what}: ${r.reduce((t, [, ms]) => t + ms, 0)} ms de CPU en ${s} s (${r.map(([n, ms]) => n + " " + ms).join(", ") || "nada"}); memoria propia ${Math.round(mem / 1024)} MB`); };
    await quiet("pantalla de conexiones"); await connect("perf"); await quiet("conectado, editor con foco");
    await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1","5000"),true)`); await setSql("SELECT * FROM wide ORDER BY id"); await runSql(); await quiet("resultado 5000x301");
    await page.evaluate(`(document.querySelector(".grid-viewport td")?.focus(),true)`); await quiet("celda con foco");
    await page.evaluate(`(()=>{document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"t",code:"KeyT",ctrlKey:true,bubbles:true,cancelable:true}));return true})()`); await quiet("terminal abierta");
    for (let k = 0; k < 3; k++) { for (let i = 0; i < 12; i++) { await page.evaluate(`(()=>{document.querySelector(".cm-content").focus();document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",ctrlKey:true,bubbles:true,cancelable:true}));return true})()`); await sleep(900); } await quiet(`tras ${12 * (k + 1)} consultas de 5000x301`, 5); }
  },
  async raf() {
    await connect("perf"); if (arg("--lines")) await setLines(+arg("--lines"));
    await page.evaluate(`(()=>{window.__f=0;const t=()=>{window.__f++;requestAnimationFrame(t)};requestAnimationFrame(t);return true})()`);
    let a = 0; const l = []; for (let i = 0; i < 24; i++) { await sleep(1000); const [n, f] = await page.evaluate("[window.__f,document.hasFocus()]"); l.push(n - a + (f ? "F" : "-")); a = n; } console.log("cuadros por segundo", l.join(" "));
  },
  async idle() {
    await connect("perf"); const n = +arg("--lines"); await setLines(n); await sleep(1500);
    await page.evaluate(`(()=>{const v=${VIEW};v.focus();v.dispatch({selection:{anchor:v.state.doc.length},scrollIntoView:true});return true})()`);
    const cpu = () => +readFileSync(`/proc/${webPid()}/schedstat`, "utf8").split(" ")[0] / 1e6; const t0 = Date.now(); let c0 = cpu();
    while (Date.now() - t0 < 22000) { const a = Date.now(); const r = await page.evaluate(`(()=>{const f=document.activeElement?.className?.slice?.(0,20);return f+" "+document.querySelectorAll(".cm-line").length+" "+document.querySelectorAll(".cm-line span").length})()`); const c = cpu(); console.log(((a - t0) / 1000).toFixed(1), "eco", Date.now() - a, "cpu", Math.round(c - c0), r); c0 = c; await sleep(900); }
  },
  async big() {
    await connect("perf"); const n = +arg("--lines"); const t0 = Date.now(); const T = (k) => console.log(k, Date.now() - t0);
    await setLines(n); T("texto puesto"); console.log("lineas", await page.evaluate(`${VIEW}.state.doc.lines`));
    for (let i = 0; i < 12; i++) { const a = Date.now(); await page.evaluate("1"); console.log("  eco", Date.now() - a); await sleep(400); }
    await page.evaluate(`(()=>{const v=${VIEW};v.focus();v.dispatch({selection:{anchor:v.state.doc.length},scrollIntoView:true});return true})()`); T("al final");
    for (let i = 0; i < 5; i++) { const a = Date.now(); const s = await page.evaluate(`(()=>{const s=performance.now();document.execCommand("insertText",false,"x");return performance.now()-s})()`); const b = Date.now(); await page.evaluate("1"); console.log("  tecla", Math.round(s), "ida", b - a, "eco", Date.now() - b); await sleep(300); }
  },
  async type() {
    await connect("perf"); out.type = {};
    for (const lines of (arg("--lines") ? String(arg("--lines")).split(",").map(Number) : [20, 10000, 100000])) {
      await setLines(lines); await sleep(lines > 50000 ? 4000 : 1500);
      const body = `async()=>{const v=${VIEW};v.focus();v.dispatch({selection:{anchor:v.state.doc.length},scrollIntoView:true});const painted=()=>new Promise(r=>requestAnimationFrame(()=>{const c=new MessageChannel();c.port1.onmessage=()=>r(performance.now());c.port2.postMessage(0)}));await painted();await painted();await new Promise(r=>setTimeout(r,${+(arg("--settle")||0)}));const t=[],sync=[];for(let i=0;i<60;i++){window.__i=i;await new Promise(r=>setTimeout(r,60+Math.random()*30));const s=performance.now();document.execCommand("insertText",false,i%8===7?" ":"x");sync.push(performance.now()-s);t.push(await painted()-s)}return{t,sync}}`;
      const [r, c] = await cost(60, () => run("teclas", body)); out.type[lines] = { lineas: await page.evaluate(`${VIEW}.state.doc.lines`), pintado: pct(r.t), sincrono: pct(r.sync), cpu: c };
      if (TRACE) { const t = await trace(() => run("teclas", body)); out.type[lines].trace = t.sum; writeFileSync(`${P}/out/trace-${LABEL}-type${lines}.json`, JSON.stringify(t.events)); }
    }
  },
};
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, async () => { const alive = await Promise.race([page.evaluate("JSON.stringify({i:window.__i,m:window.__m===null,lines:document.querySelectorAll('.cm-line').length,vis:document.visibilityState,foco:document.hasFocus()})").catch(String), sleep(1500).then(() => "pagina bloqueada")]); console.log("estado", alive); console.log("FALLO tiempo agotado"); keyboard.kill(); try { process.kill(-app.pid, "SIGKILL"); } catch {} process.exit(1); });
try {
  const t0 = Date.now(); page = await connectInspector(`127.0.0.1:${PORT}`); await waitFor("app", "document.readyState==='complete'&&!!document.querySelector('body *')"); out.boot = Date.now() - t0;
  for (const s of ONLY) await S[s]();
  console.log(JSON.stringify(out, (k, v) => (k === "events" ? undefined : v), 1).replace(/\n\s{3,}/g, " "));
  writeFileSync(`${P}/out/${LABEL}-${ONLY.join("+")}-${Date.now()}.json`, JSON.stringify(out));
} catch (e) { console.log("FALLO", e.message, output.slice(-600), String(await page?.evaluate("document.body.innerText.slice(0,500)").catch(() => ""))); process.exitCode = 1; }
finally { keyboard.kill(); page?.close(); try { process.kill(-app.pid, "SIGTERM"); } catch {} await sleep(500); try { process.kill(-app.pid, "SIGKILL"); } catch {} rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); process.exit(); }
