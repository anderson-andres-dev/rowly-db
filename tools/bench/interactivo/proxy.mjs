// node proxy.mjs <puerto> <destino> <ms ida+vuelta>: añade latencia fija y cuenta los viajes.
import net from "node:net";
const [port, target, rtt] = process.argv.slice(2).map(Number);
net.createServer((c) => {
  const s = net.connect(target, "127.0.0.1"); c.setNoDelay(true); s.setNoDelay(true);
  let turns = 0, last = "";
  const pipe = (a, b, name) => a.on("data", (d) => { if (name === "up" && last !== "up") turns++; last = name; setTimeout(() => b.writable && b.write(d), rtt / 2); });
  pipe(c, s, "up"); pipe(s, c, "down");
  const end = () => { setTimeout(() => { c.destroy(); s.destroy(); }, rtt); };
  for (const x of [c, s]) { x.on("end", end); x.on("error", end); }
}).listen(port, "127.0.0.1", () => console.log("proxy", port, "->", target, rtt, "ms"));
