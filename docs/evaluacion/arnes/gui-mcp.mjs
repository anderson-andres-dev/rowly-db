// MCP mínimo por stdio: ver y manejar la pantalla virtual de un carril.
// Uso: node gui-mcp.mjs CARRIL ETIQUETA. Guarda cada captura como evidencia.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, readdirSync, appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const [lane, label] = process.argv.slice(2);
const E = process.env.ROWLY_EVAL || `${process.env.HOME}/rowly-eval`, DIR = `${E}/shots/${label}`;
mkdirSync(DIR, { recursive: true });
const env = { ...process.env, DISPLAY: `:9${lane}` };
const run = (c, a) => execFileSync(c, a, { env, timeout: 30000 });
const xdo = (...a) => run('xdotool', a.map(String));
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let n = readdirSync(DIR).filter((f) => f.endsWith('.png')).length;
function shot(note) {
  const file = `${DIR}/${String(++n).padStart(3, '0')}.png`;
  run('import', ['-window', 'root', file]);
  appendFileSync(`${DIR}/log.txt`, `${String(n).padStart(3, '0')} ${note}\n`);
  return [{ type: 'text', text: `captura ${label}/${String(n).padStart(3, '0')}.png` },
    { type: 'image', mimeType: 'image/png', data: readFileSync(file).toString('base64') }];
}
const num = { type: 'integer' }, str = { type: 'string' };
const tool = (name, description, props, required = []) => ({ name, description, inputSchema: { type: 'object', properties: props, required } });
const tools = [
  tool('screenshot', 'Mira la pantalla (1280x800). wait_ms espera antes de capturar.', { wait_ms: num }),
  tool('click', 'Clic en x,y. button 1 izq, 3 der. count 2 = doble clic. Devuelve captura.', { x: num, y: num, button: num, count: num }, ['x', 'y']),
  tool('hover', 'Mueve el puntero a x,y y espera (tooltips). Devuelve captura.', { x: num, y: num }, ['x', 'y']),
  tool('drag', 'Arrastra de x1,y1 a x2,y2. Devuelve captura.', { x1: num, y1: num, x2: num, y2: num }, ['x1', 'y1', 'x2', 'y2']),
  tool('type', 'Escribe texto en el foco actual. \\n pulsa Enter. Devuelve captura.', { text: str }, ['text']),
  tool('key', 'Teclas estilo xdotool separadas por espacio: "ctrl+Return", "Escape", "Tab Tab". Devuelve captura.', { keys: str }, ['keys']),
  tool('scroll', 'Rueda en x,y. amount positivo baja, negativo sube. Devuelve captura.', { x: num, y: num, amount: num }, ['x', 'y', 'amount']),
];
function call(name, a) {
  if (name === 'click') { xdo('mousemove', a.x, a.y); sleep(80); xdo('click', '--repeat', a.count || 1, '--delay', 90, a.button || 1); }
  else if (name === 'hover') { xdo('mousemove', a.x, a.y); sleep(700); }
  else if (name === 'drag') { xdo('mousemove', a.x1, a.y1, 'mousedown', 1); sleep(120); xdo('mousemove', (a.x1 + a.x2) >> 1, (a.y1 + a.y2) >> 1); sleep(80); xdo('mousemove', a.x2, a.y2); sleep(120); xdo('mouseup', 1); }
  else if (name === 'type') a.text.split('\n').forEach((t, i) => { if (i) xdo('key', 'Return'); if (t) xdo('type', '--delay', 12, '--', t); });
  else if (name === 'key') xdo('key', '--delay', 90, ...a.keys.split(/\s+/));
  else if (name === 'scroll') { xdo('mousemove', a.x, a.y); xdo('click', '--repeat', Math.abs(a.amount), '--delay', 30, a.amount > 0 ? 5 : 4); }
  sleep(name === 'screenshot' ? Math.min(a.wait_ms || 0, 20000) : 600);
  return shot(`${name} ${JSON.stringify(a)}`);
}
createInterface({ input: process.stdin }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return;
  let result;
  if (m.method === 'initialize') result = { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'gui', version: '1' } };
  else if (m.method === 'tools/list') result = { tools };
  else if (m.method === 'tools/call') { try { result = { content: call(m.params.name, m.params.arguments || {}) }; } catch (e) { result = { isError: true, content: [{ type: 'text', text: String(e.message) }] }; } }
  else result = {};
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n');
});
