// Lo que se siente al usar la app: esperas, cuadros y memoria de los flujos
// comunes, en la app real y con PostgreSQL de tools/test-dbs.
//
//   node tools/bench/flows/flows.mjs --app <binario> [--only results,editor]
//        [--latency <ms>] [--tables <n>] [--out <archivo.json>]
//
// Cada escenario abre su propia app con un perfil vacio, bajo Xvfb. Habla con
// el servidor por un proxy propio, que agrega la latencia pedida y simula la
// caida del servidor sin tocar el contenedor. Las tablas van en `rowly_bench`,
// que se crea al empezar y se borra al terminar.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { cpus, release, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { connectInspector, liveHeap } from "../../../app/tests/e2e/inspector.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const APP = option("--app");
if (!APP) throw new Error("falta --app <binario>");
const LATENCY = Number(option("--latency", 0));
const ONLY = option("--only", "").split(",").filter(Boolean);
const TABLES = Number(option("--tables", 3000));
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55432);
const CONTAINER = process.env.BENCH_PG_CONTAINER ?? "rowly-test-postgres";

// Su propia pantalla y su propio bus: ni la sesion del usuario ni su llavero.
if (!process.env.BENCH_INSIDE) {
  const { WAYLAND_DISPLAY: _wayland, ...env } = process.env;
  try {
    execFileSync(
      "xvfb-run",
      ["-a", "-s", "-screen 0 1280x800x24", "dbus-run-session", `--config-file=${fileURLToPath(new URL("bus.conf", import.meta.url))}`, "--", process.execPath, ...process.argv.slice(1)],
      { stdio: ["ignore", "inherit", "inherit"], env: { ...env, GDK_BACKEND: "x11", BENCH_INSIDE: "1" } },
    );
  } catch (error) {
    process.exit(error.status ?? 1);
  }
  process.exit(0);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const psql = (statement, database = "rowly_bench") =>
  execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-qU", "rowly", "-d", database, "-At", "-v", "ON_ERROR_STOP=1"], { input: statement, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] }).trim();

// --- Proxy ------------------------------------------------------------------

async function proxy() {
  const sockets = new Set();
  let server;
  const relay = (from, to) => {
    from.on("data", (chunk) => (LATENCY ? setTimeout(() => to.writable && to.write(chunk), LATENCY / 2) : to.write(chunk)));
    from.on("close", () => (LATENCY ? setTimeout(() => to.destroy(), LATENCY / 2) : to.destroy()));
    from.on("error", () => to.destroy());
  };
  const listen = (port) =>
    new Promise((resolve) => {
      server = net.createServer({ noDelay: true }, (client) => {
        const upstream = net.connect({ port: PG_PORT, host: "127.0.0.1", noDelay: true });
        for (const socket of [client, upstream]) sockets.add(socket), socket.on("close", () => sockets.delete(socket));
        relay(client, upstream);
        relay(upstream, client);
      });
      server.listen(port, "127.0.0.1", () => resolve(server.address().port));
    });
  const port = await listen(0);
  return {
    port,
    down() {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
    up: () => listen(port),
  };
}

// --- La app -----------------------------------------------------------------

let page, app, server;

async function until(what, expression, timeout = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await page.evaluate(expression).catch(() => false)) return;
    await sleep(30);
  }
  const seen = await page.evaluate("document.body.innerText.slice(-400)").catch(() => "");
  throw new Error(`no se cumplio en ${timeout} ms: ${what}\n${seen}`);
}

// De la accion al cuadro ya pintado en que se cumple `done`.
async function timed(action, done, timeout = 60000) {
  await page.evaluate(`(() => {
    window.__took = null;
    const started = performance.now();
    (${action})();
    const look = () => requestAnimationFrame(() => {
      if (!(${done})) return look();
      const painted = new MessageChannel();
      painted.port1.onmessage = () => (window.__took = performance.now() - started);
      painted.port2.postMessage(0);
    });
    look();
    return true;
  })()`);
  await until(done.slice(0, 80), "window.__took !== null", timeout);
  return page.evaluate("window.__took");
}

const key = (name, code, ctrl = false) =>
  `new KeyboardEvent("keydown", { key: "${name}", code: "${code}", ctrlKey: ${ctrl}, bubbles: true, cancelable: true })`;
const RUN = `() => { const editor = document.querySelector(".cm-content"); editor.focus(); editor.dispatchEvent(${key("Enter", "Enter", true)}); }`;
// El texto se arma en la pagina: el inspector corta los mensajes de mas de 128 KB.
const paste = (text) => `() => {
  const editor = document.querySelector(".cm-content");
  editor.focus();
  editor.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", keyCode: 65, ctrlKey: true, bubbles: true, cancelable: true }));
  const data = new DataTransfer();
  data.setData("text/plain", ${text});
  editor.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}`;
const write = async (sql) => {
  await page.evaluate(`((${paste(JSON.stringify(sql))})(), true)`);
  await sleep(500);
};
// En la grilla a la vista: las de otras consolas pueden seguir montadas.
const cell = (text) => `[...document.querySelectorAll('[role="grid"]')].some((grid) => grid.offsetParent && [...grid.querySelectorAll("td")].slice(0, 4).some((td) => td.textContent === ${JSON.stringify(text)}))`;
const query = async (sql, first) => {
  await write(sql);
  return timed(RUN, cell(first));
};
const REFRESH = `document.querySelector('.spinning, button[aria-label="Recargar objetos de la base de datos"], button[aria-label="Refresh database objects"]')`;

async function open(profileDir, pageSize) {
  const port = 9600 + Math.floor(Math.random() * 300);
  const started = Date.now();
  app = spawn(APP, [], {
    detached: true,
    env: { ...process.env, XDG_DATA_HOME: join(profileDir, "data"), XDG_CONFIG_HOME: join(profileDir, "config"), XDG_CACHE_HOME: join(profileDir, "cache"), WEBKIT_INSPECTOR_HTTP_SERVER: `127.0.0.1:${port}` },
    stdio: "ignore",
  });
  page = await connectInspector(`127.0.0.1:${port}`);
  await until("la app", `document.readyState === "complete" && !!document.querySelector("body *")`);
  const painted = await page.evaluate(`performance.timeOrigin + (performance.getEntriesByType("paint")[0]?.startTime ?? performance.getEntriesByType("navigation")[0].loadEventEnd)`);
  const profile = { id: "bench", name: "Bench", driver: "postgres", host: "127.0.0.1", port: server.port, database: "rowly_bench", username: "rowly", passwordPolicy: "restart", tlsMode: "disabled", environment: "local" };
  await page.evaluate(`(localStorage.setItem("khipu:result-page-size:v1", "${pageSize}"), localStorage.setItem("khipu:connection-profiles", ${JSON.stringify(JSON.stringify([profile]))}), location.reload(), true)`);
  await sleep(700);
  return painted - started;
}

async function connect() {
  const card = `[...document.querySelectorAll(".card-main")].find((item) => item.textContent.includes("Bench"))`;
  await until("la conexion en la lista", `(document.querySelectorAll(".landing-header .tabs button")[1]?.click(), !!${card})`);
  await page.evaluate(`(${card}.click(), true)`);
  await until("la contrasena", `!!document.querySelector("#password")`);
  return timed(
    `() => { const input = document.querySelector("#password"); input.value = "rowly"; input.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector('form button[type="submit"]').click(); }`,
    `!!document.querySelector(".cm-content") && document.querySelector('[role="tree"]')?.textContent.includes("ancha")`,
  );
}

function close() {
  page?.close();
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    try {
      process.kill(-app.pid, signal);
    } catch {
      return;
    }
    execFileSync("sleep", ["0.5"]);
  }
}

// PSS en MB de cada proceso de la app tras recolectar y, salvo con millones de
// celdas o un esquema enorme (el volcado no termina), el heap de JavaScript que queda vivo.
async function memory(withHeap = TABLES <= 5000) {
  const heap = withHeap ? await liveHeap(page) : (await page.send("Heap.gc"), null);
  await sleep(1500);
  const parents = new Map();
  for (const entry of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
      parents.set(Number(entry), { parent: Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]), name: stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")")) });
    } catch {
      // Termino entre medio.
    }
  }
  const usage = {};
  for (const [pid, { name }] of parents) {
    let current = pid;
    while (current && current !== app.pid) current = parents.get(current)?.parent;
    if (current !== app.pid) continue;
    try {
      const rollup = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
      usage[name] = Math.round((usage[name] ?? 0) + Number(rollup.match(/^Pss:\s+(\d+)/m)[1]) / 1024);
    } catch {
      // Termino entre medio.
    }
  }
  return { totalMb: Object.values(usage).reduce((sum, mb) => sum + mb, 0), ...usage, ...(heap && { heapMb: Math.round(heap.mb * 10) / 10 }) };
}

// 3 s moviendo la grilla una vez por cuadro.
async function scroll(axis, pixels) {
  await page.evaluate(`(() => {
    window.__frames = null;
    const sizes = "${axis}" === "scrollTop" ? ["scrollHeight", "clientHeight"] : ["scrollWidth", "clientWidth"];
    const root = document.querySelector('[role="grid"]');
    const target = [root, root.parentElement, ...root.querySelectorAll("*")]
      .filter((item) => item[sizes[0]] > item[sizes[1]] + 300 && /auto|scroll/.test(getComputedStyle(item).overflow))
      .sort((a, b) => b[sizes[0]] - a[sizes[0]])[0] ?? root;
    target.${axis} = 0;
    const frames = [];
    let last = performance.now(), direction = 1;
    const end = last + 3000;
    const step = (now) => {
      frames.push(now - last);
      last = now;
      const before = target.${axis};
      target.${axis} += direction * ${pixels};
      if (target.${axis} === before) direction = -direction;
      if (now < end) requestAnimationFrame(step);
      else (target.${axis} = 0), (window.__frames = frames.slice(1));
    };
    requestAnimationFrame(step);
    return true;
  })()`);
  await until("los cuadros", "!!window.__frames");
  const frames = (await page.evaluate("window.__frames")).sort((a, b) => a - b);
  return { median: frames[frames.length >> 1], p99: frames[Math.floor(frames.length * 0.99)], slowFrames: frames.filter((ms) => ms > 34).length };
}

async function typing() {
  const runs = [];
  for (let index = 0; index < 20; index += 1) {
    runs.push(await timed(`() => { document.querySelector(".cm-content").focus(); document.execCommand("insertText", false, "x"); }`, "true"));
    await sleep(80);
  }
  return runs;
}

// --- Escenarios -------------------------------------------------------------

const repeat = async (times, body) => {
  const runs = [];
  for (let index = 0; index < times; index += 1) runs.push(await body(index));
  return runs;
};
const round = (value) => Math.round(value * 10) / 10;
const summary = (runs) => {
  const sorted = [...runs].sort((a, b) => a - b);
  return { median: round(sorted[sorted.length >> 1]), worst: round(sorted.at(-1)), n: runs.length };
};

const TABS = `document.querySelectorAll('.console-strip [role="tab"]').length`;
const TREE = `document.querySelector('[role="tree"]').textContent`;
const NEW_CONSOLE = `() => (document.activeElement ?? document.body).dispatchEvent(${key("n", "KeyN", true)})`;

const newConsole = async () => {
  const before = await page.evaluate(TABS);
  const took = await timed(NEW_CONSOLE, `${TABS} > ${before}`);
  await sleep(250);
  return took;
};
// Un reporte guardado cuyo unico dataset llega cortado y tarda en contarse.
const REPORT = {
  definition: {
    schemaVersion: 1, kind: "report", title: "Cortado", empty: "Nada", parameters: [],
    datasets: [{ id: "all", sql: "SELECT a.c0 AS name, a.id AS total FROM ancha a CROSS JOIN ancha b" }],
    nodes: [{ id: "rank", type: "barList", label: "Filas", dataset: "all", category: "name", value: "total" }],
  },
  values: {}, compare: false, sources: {},
};
const saveReport = () => page.evaluate(`window.__TAURI_INTERNALS__.invoke("save_report", { request: { id: crypto.randomUUID(), kind: "report", title: "Cortado", profile: "bench", baseVersion: 0, content: ${JSON.stringify(REPORT)} } }).then(() => true)`);

const scenarios = {
  async results(record) {
    record("query 1 row", summary(await repeat(7, (n) => query(`SELECT 'v${n}' AS x`, `v${n}`))));
    record("query 5000x42", summary(await repeat(5, (n) => query(`SELECT 'k${n}' AS k, * FROM ancha ORDER BY id`, `k${n}`))));
    await sleep(1000);
    record("scroll 5000x42 slow", await scroll("scrollTop", 60));
    record("scroll 5000x42 fast", await scroll("scrollTop", 900));
    record("scroll 5000x42 across", await scroll("scrollLeft", 80));
  },
  async wide(record) {
    record("query 10000x201", summary(await repeat(3, (n) => query(`SELECT 'w${n}' AS k, * FROM enorme ORDER BY id`, `w${n}`))));
    await sleep(1500);
    record("scroll 10000x201 fast", await scroll("scrollTop", 900));
    record("scroll 10000x201 across", await scroll("scrollLeft", 200));
    record("memory 10000x201", await memory(false));
    await query("SELECT 'fin' AS x", "fin");
    await sleep(8000);
    record("memory after 10000x201", await memory(false));
  },
  async editor(record) {
    await write("SELECT * FROM ancha WHERE c1 = 'a");
    record("key short", summary(await typing()));
    for (const lines of [20000, 100000]) {
      record(`paste ${lines} lines`, summary([await timed(paste(`Array.from({ length: ${lines} }, (_, n) => "SELECT id, a FROM t_0" + (100 + (n % 800)) + " WHERE id = " + n + ";").join("\\n")`), "true")]));
      await sleep(4000);
      record(`key ${lines} lines`, summary(await typing()));
    }
  },
  async explorer(record) {
    const filter = (value) => `() => { const input = document.querySelector(".filter input"); input.value = "${value}"; input.dispatchEvent(new Event("input", { bubbles: true })); }`;
    const on = [], off = [];
    for (const name of ["t_0777", "t_1234", "t_2999", "t_0420", "t_1888"]) {
      on.push(await timed(filter(name), `${TREE}.includes("${name}") && !${TREE}.includes("ancha")`));
      await sleep(400);
      off.push(await timed(filter(""), `${TREE}.includes("ancha")`));
      await sleep(400);
    }
    record(`filter ${TABLES} tables`, summary(on));
    record("clear filter", summary(off));
    record("reload explorer", summary(await repeat(3, async () => (await sleep(300), timed(`() => ${REFRESH}.click()`, `!document.querySelector(".spinning")`)))));
  },
  async consoles(record) {
    record("new console", summary(await repeat(20, newConsole)));
  },
  async script(record) {
    const statements = Array.from({ length: 200 }, (_, n) => `INSERT INTO guion VALUES (${n});`).join("\n");
    await write(`${statements}\nSELECT count(*)::text || ' filas' FROM guion;`);
    // Ctrl+Shift+Enter: todo el archivo.
    const all = RUN.replace("ctrlKey: true", "ctrlKey: true, shiftKey: true");
    record("script 200 inserts", summary([await timed(all, cell("200 filas"))]));
  },
  async offline(record) {
    await query("SELECT 'antes' AS x", "antes");
    server.down();
    record("reload, server down", summary([await timed(`() => ${REFRESH}.click()`, `!document.querySelector(".spinning")`)]));
    // La primera pierde la sesion que tenia; la segunda tiene que abrir otra.
    const errors = `(document.body.innerText.match(/no responde|not responding|os error/gi) ?? []).length`;
    for (const label of ["first query, server down", "second query, server down"]) {
      await write(`SELECT '${label}' AS x`);
      await page.evaluate(`(window.__errors = ${errors}, true)`);
      record(label, summary([await timed(RUN, `${errors} > window.__errors`)]));
      await sleep(500);
    }
    await server.up();
    await sleep(300);
    record("query, server back", summary([await query("SELECT 'vuelve' AS x", "vuelve")]));
  },
  async report(record) {
    const row = `[...document.querySelectorAll(".saved .row")].find((item) => item.textContent.includes("Cortado"))`;
    await until("el reporte guardado", `!!${row}`);
    const text = `document.querySelector("main").innerText`;
    // La primera barra ya dibujada; despues, cuantas filas hay.
    record("open report, truncated", summary([await timed(`() => ${row}.click()`, `/Filas/.test(${text}) && /[0-9a-f]{32}/.test(${text})`)]));
    const started = Date.now();
    await until("el total", `/25[.,\\s]?000[.,\\s]?000/.test(${text})`);
    record("total of rows, after it", summary([Date.now() - started]));
  },
  // Varias consolas con su resultado: lo que cuesta cada una y volver a ellas.
  async tabs(record) {
    record("memory 1 console", await memory(false));
    await repeat(15, async (n) => {
      if (n > 0) await newConsole();
      await query(`SELECT 't${n}' AS k, * FROM ancha ORDER BY id`, `t${n}`);
    });
    record("memory 15 results 5000x42", await memory(false));
    const tab = (n) => `() => document.querySelectorAll('.console-strip [role="tab"]')[${n}].click()`;
    record("switch console", summary(await repeat(14, async (n) => (await sleep(200), timed(tab(n), cell(`t${n}`))))));
  },
  // Con ocho consultas lentas en marcha, la novena consola no lo nota.
  async busy(record) {
    await repeat(8, async (n) => {
      if (n > 0) await newConsole();
      await write(`SELECT pg_sleep(60), ${n}`);
      await page.evaluate(`((${RUN})(), true)`);
      await sleep(200);
    });
    await newConsole();
    record("query, 8 running", summary(await repeat(7, (n) => query(`SELECT 'b${n}' AS x`, `b${n}`))));
    record("key, 8 running", summary(await typing()));
    const running = () => Number(psql("SELECT count(*) FROM pg_stat_activity WHERE query LIKE 'SELECT%pg_sleep(60)%' AND state = 'active' AND pid <> pg_backend_pid()"));
    const before = running();
    if (before !== 8) throw new Error(`corrian ${before} consultas, no 8`);
    await page.evaluate(`(document.querySelectorAll('.console-strip [role="tab"]')[7].click(), true)`);
    await sleep(400);
    const started = Date.now();
    await page.evaluate(`((() => { const editor = document.querySelector(".cm-content"); editor.focus(); editor.dispatchEvent(${key("Escape", "Escape")}); })(), true)`);
    while (running() === 8) if (Date.now() - started > 15000) throw new Error("no se cancelo");
    record("cancel, seen by the server", summary([Date.now() - started]));
  },
  // Una sesion larga: ni mas lenta ni mas pesada al final.
  async session(record) {
    const before = await memory();
    const runs = await repeat(80, async (n) => {
      const sql = n % 4 === 0 ? `SELECT 's${n}' AS k, * FROM ancha ORDER BY id` : n % 4 === 1 ? `SELECT 's${n}' AS k, nope FROM ancha` : `SELECT 's${n}' AS k`;
      if (n % 4 !== 1) return query(sql, `s${n}`);
      await write(sql);
      await page.evaluate(`((${RUN})(), true)`);
      await sleep(150);
      return null;
    });
    const small = runs.filter((_, n) => n % 4 > 1);
    record("small query, first 10", summary(small.slice(0, 10)));
    record("small query, last 10", summary(small.slice(-10)));
    const after = await memory();
    record("memory before session", before);
    record("memory after 80 queries", after);
  },
  async memory(record) {
    record("memory connected", await memory());
    await query("SELECT 'm' AS k, * FROM ancha ORDER BY id", "m");
    record("memory 5000x42", await memory());
    await repeat(8, (n) => query(`SELECT 'r${n}' AS k, * FROM ancha ORDER BY id`, `r${n}`));
    record("memory after 8 reruns", await memory());
    await query("SELECT 'fin' AS x", "fin");
    await sleep(8000);
    record("memory after small result", await memory());
  },
};

// --- Recorrido --------------------------------------------------------------

const chosen = Object.keys(scenarios).filter((name) => ONLY.length === 0 || ONLY.includes(name));
const unknown = ONLY.filter((name) => !scenarios[name]);
if (unknown.length > 0) throw new Error(`escenarios desconocidos: ${unknown.join(", ")}`);

psql("DROP DATABASE IF EXISTS rowly_bench WITH (FORCE)", "postgres");
psql("CREATE DATABASE rowly_bench", "postgres");
const columns = (count, of) => Array.from({ length: count }, (_, n) => `${of(n)} AS c${n}`).join(", ");
psql(`CREATE TABLE ancha AS SELECT n AS id, ${columns(40, (c) => `md5((n * ${c + 1})::text)`)} FROM generate_series(1, 5000) n; ALTER TABLE ancha ADD PRIMARY KEY (id); CREATE TABLE guion (id int);`);
if (chosen.includes("wide")) psql(`CREATE TABLE enorme AS SELECT n AS id, ${columns(199, (c) => `(n * ${c + 1})::text`)} FROM generate_series(1, 10000) n;`);
for (let from = 1; from < TABLES; from += 500)
  psql(`DO $$ BEGIN FOR n IN ${from}..${Math.min(from + 499, TABLES)} LOOP EXECUTE format('CREATE TABLE t_%s (id int PRIMARY KEY, a text, b int)', CASE WHEN n < 10000 THEN lpad(n::text, 4, '0') ELSE n::text END); END LOOP; END $$;`);

const results = {};
let failed = false;
const startup = [], connecting = [];
const show = (name, value) => console.log(name.padEnd(28), Object.entries(value).map(([label, number]) => `${label} ${round(number)}`).join("  "));
for (const name of chosen) {
  const profileDir = mkdtempSync(join(tmpdir(), "rowly-bench-"));
  server = await proxy();
  try {
    startup.push(await open(profileDir, name === "wide" ? 10000 : 5000));
    if (name === "report") await saveReport();
    connecting.push(await connect());
    await sleep(2000);
    await scenarios[name]((label, value) => ((results[label] = value), show(label, value)));
  } catch (error) {
    failed = true;
    console.error(`FALLO ${name}: ${error.message}`);
  } finally {
    close();
    server.down();
    rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
results.startup = summary(startup);
results[`connect ${TABLES} tables`] = summary(connecting);
show("startup", results.startup);
show(`connect ${TABLES} tables`, results[`connect ${TABLES} tables`]);
psql("DROP DATABASE IF EXISTS rowly_bench WITH (FORCE)", "postgres");
const out = option("--out");
if (out) writeFileSync(out, `${JSON.stringify({ environment: { cpu: cpus()[0].model, kernel: release(), latency: LATENCY }, results }, null, 2)}\n`);
process.exit(failed ? 1 : 0);
