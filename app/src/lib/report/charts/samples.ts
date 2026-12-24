// Un ejemplo de cada grafico, para las pruebas y la galeria.
import type { Dataset } from "../data";
import type { ChartKind, ChartNode } from "../schema";

const rows = (columns: string[], ...values: (string | number | null)[][]): Dataset => ({
  columns,
  rows: values.map((row) => row.map((value) => (value === null ? null : String(value)))),
  truncated: false,
  total: null,
});

const months = ["2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02"];
const stores = ["Norte", "Centro", "Sur"];
// Numeros repetibles, sin azar.
const wave = (i: number, base: number, swing: number) => Math.round(base + swing * Math.sin(i * 1.7) + ((i * 37) % 11) * (swing / 8));

const monthly = rows(["mes", "total"], ...months.map((month, i) => [month, wave(i, 4200, 900)]));
const byStore = rows(["mes", "tienda", "total"], ...months.flatMap((month, i) => stores.map((store, s) => [month, store, wave(i + s * 3, 1800 - s * 450, 350)])));
const actual = rows(["mes", "Ventas", "Meta"], ...months.map((month, i) => [month, wave(i, 4200, 900), 3600 + i * 180]));
const people = ["Ana Lucía Paredes", "Bruno Cevallos", "Carla Montenegro", "Diego Andrade", "Elena Vásquez", "Fabián Ortiz", "Gabriela Salazar", "Hugo Peñafiel"];
const ranking = rows(["cliente", "total"], ...people.map((name, i) => [name, 9800 - i * 1070 + ((i * 53) % 7) * 40]));
const products = rows(["producto", "categoria", "total"], ...[["Laptop", "Equipos", 5400], ["Monitor", "Equipos", 2600], ["Impresora", "Equipos", 900], ["Teclado", "Accesorios", 1300], ["Mouse", "Accesorios", 1100], ["Audífonos", "Accesorios", 800], ["Soporte", "Servicios", 1900], ["Instalación", "Servicios", 1200]]);
const few = rows(["canal", "pedidos"], ["Tienda", 420], ["Web", 310], ["Teléfono", 140], ["Distribuidor", 90], ["Feria", 35]);
const flows = rows(["origen", "destino", "monto"], ["Ventas", "Ingresos", 820], ["Servicios", "Ingresos", 340], ["Ingresos", "Nómina", 480], ["Ingresos", "Proveedores", 360], ["Ingresos", "Impuestos", 140], ["Ingresos", "Utilidad", 180]);
const members = rows(["origen", "destino", "monto"], ["Quito", "Guayaquil", 90], ["Guayaquil", "Quito", 60], ["Quito", "Cuenca", 45], ["Cuenca", "Guayaquil", 30], ["Manta", "Quito", 25], ["Guayaquil", "Manta", 40], ["Cuenca", "Manta", 12]);
const tables = rows(["desde", "hacia"], ["pedidos", "clientes"], ["pedidos", "vendedores"], ["detalle", "pedidos"], ["detalle", "productos"], ["productos", "categorias"], ["pagos", "pedidos"], ["envios", "pedidos"], ["envios", "bodegas"], ["stock", "productos"], ["stock", "bodegas"], ["facturas", "pedidos"], ["facturas", "clientes"]);
const org = rows(["cargo", "jefe", "personas"], ["Gerencia", null, 1], ["Ventas", "Gerencia", 1], ["Operaciones", "Gerencia", 1], ["Finanzas", "Gerencia", 1], ["Mostrador", "Ventas", 6], ["Corporativo", "Ventas", 4], ["Bodega", "Operaciones", 8], ["Despacho", "Operaciones", 5], ["Contabilidad", "Finanzas", 3], ["Cobranzas", "Finanzas", 2]);
const hierarchy = rows(["item", "grupo", "total"], ["Equipos", null, null], ["Accesorios", null, null], ["Servicios", null, null], ...products.rows.map(([name, group, total]) => [name, group, total]));
const hours = rows(["area", "horas"], ...["Bodega", "Ventas", "Oficina", "Despacho"].flatMap((area, a) => Array.from({ length: 24 }, (_, i) => [area, (7 + a * 0.4 + Math.sin(i * 1.3 + a) + (i === 3 ? 3.5 : 0) + ((i * 7) % 5) / 5).toFixed(1)])));
const delivery = rows(["dias"], ...Array.from({ length: 160 }, (_, i) => [(3 + 1.6 * Math.sin(i) + 1.2 * Math.sin(i * 0.37) + ((i * 13) % 7) / 3).toFixed(1)]));
const prices = rows(["dia", "apertura", "maximo", "minimo", "cierre"], ...Array.from({ length: 30 }, (_, i) => {
  const open = 100 + 8 * Math.sin(i / 4) + i * 0.4;
  const close = open + 3 * Math.sin(i * 2.1);
  return [`2026-01-${String(i + 1).padStart(2, "0")}`, open.toFixed(2), (Math.max(open, close) + 1.5).toFixed(2), (Math.min(open, close) - 1.5).toFixed(2), close.toFixed(2)];
}));
const week = rows(["hora", "dia", "marcas"], ...["Lunes", "Martes", "Miércoles", "Jueves", "Viernes"].flatMap((day, d) => Array.from({ length: 10 }, (_, h) => [h + 7, day, Math.max(0, wave(h * 3 + d, 24 - Math.abs(h - 2) * 5, 8))])));
const daily = rows(["fecha", "asistencia"], ...Array.from({ length: 200 }, (_, i) => [new Date(Date.UTC(2025, 6, 1 + i)).toISOString().slice(0, 10), Math.max(0, wave(i, 42, 7) - (new Date(Date.UTC(2025, 6, 1 + i)).getUTCDay() % 6 === 0 ? 36 : 0))]));
const tasks = rows(["tarea", "desde", "hasta", "equipo"], ["Levantamiento", "2026-01-05", "2026-01-16", "Análisis"], ["Diseño", "2026-01-14", "2026-02-03", "Diseño"], ["Backend", "2026-01-26", "2026-03-13", "Desarrollo"], ["Aplicación", "2026-02-09", "2026-03-27", "Desarrollo"], ["Pruebas", "2026-03-09", "2026-04-03", "Calidad"], ["Capacitación", "2026-03-30", "2026-04-10", "Análisis"], ["Salida", "2026-04-13", "2026-04-14", "Desarrollo"]);
const points = rows(["recencia", "monto", "cliente", "segmento", "pedidos"], ...Array.from({ length: 40 }, (_, i) => [((i * 17) % 90) + 2, Math.round(800 + ((i * 131) % 900) * 4 - ((i * 17) % 90) * 8), `Cliente ${i + 1}`, ["Minorista", "Mayorista", "Corporativo"][i % 3], 1 + ((i * 7) % 12)]));
const cities: [string, number, number, number][] = [["Quito", -78.47, -0.18, 920], ["Guayaquil", -79.89, -2.17, 1100], ["Cuenca", -79.0, -2.9, 410], ["Manta", -80.72, -0.95, 260], ["Loja", -79.2, -3.99, 150], ["Ambato", -78.62, -1.25, 230], ["Esmeraldas", -79.65, 0.96, 90], ["Ibarra", -78.12, 0.35, 120], ["Machala", -79.96, -3.26, 200], ["Tena", -77.81, -0.99, 45]];
const at = (name: string) => cities.find(([city]) => city === name)!;
const trips = rows(["origen", "destino", "envios"], ...[["Quito", "Cuenca", 80], ["Quito", "Manta", 45], ["Guayaquil", "Loja", 30], ["Guayaquil", "Quito", 120], ["Quito", "Esmeraldas", 20], ["Guayaquil", "Machala", 55], ["Quito", "Tena", 12], ["Quito", "Ibarra", 35]].map(([from, to, count]) => [`${at(String(from))[1]},${at(String(from))[2]}`, `${at(String(to))[1]},${at(String(to))[2]}`, count]));
const square = (x: number, y: number, w: number, h: number) => JSON.stringify({ type: "Polygon", coordinates: [[[x, y], [x + w, y], [x + w * 0.9, y + h], [x + w * 0.1, y + h * 0.95], [x, y]]] });
const regions = rows(["zona", "ventas", "geo"], ["Costa norte", 320, square(-80.6, -1, 1.4, 2)], ["Sierra norte", 940, square(-79.2, -1, 1.4, 2)], ["Oriente", 120, square(-77.8, -2, 1.6, 3)], ["Costa sur", 780, square(-80.6, -3.6, 1.4, 2.6)], ["Sierra sur", 430, square(-79.2, -3.6, 1.4, 2.6)]);

type Sample = [Partial<ChartNode>, Dataset];

export const SAMPLES: Record<ChartKind, Sample> = {
  line: [{ label: "Ventas por tienda", fields: { x: "mes", series: "tienda", value: "total" } }, byStore],
  stepLine: [{ label: "Stock", fields: { x: "mes", value: "total" } }, monthly],
  area: [{ label: "Cobros", fields: { x: "mes", value: "total" }, unit: "USD" }, monthly],
  stackedArea: [{ label: "Ingresos por tienda", fields: { x: "mes", series: "tienda", value: "total" } }, byStore],
  stream: [{ label: "Temas", fields: { x: "mes", series: "tienda", value: "total" } }, byStore],
  bar: [{ label: "Pedidos por mes", fields: { x: "mes", value: "total" }, parameter: "month" }, monthly],
  horizontalBar: [{ label: "Mejores clientes", fields: { category: "cliente", value: "total" }, unit: "USD" }, ranking],
  groupedBar: [{ label: "Por tienda", fields: { x: "mes", series: "tienda", value: "total" } }, byStore],
  stackedBars: [{ label: "Mezcla de ventas", fields: { x: "mes", series: "tienda", value: "total" } }, byStore],
  percentBars: [{ label: "Participación", fields: { x: "mes", series: "tienda", value: "total" } }, byStore],
  divergingBar: [{ label: "Minutos de llegada", fields: { category: "persona", value: "minutos" } }, rows(["persona", "minutos"], ...people.map((name, i) => [name, [14, 8, 3, -2, -6, 11, -9, 1][i]]))],
  lollipop: [{ label: "Ausencias", fields: { category: "cliente", value: "total" } }, ranking],
  pictogram: [{ label: "Vacantes abiertas", fields: { category: "area", value: "n" } }, rows(["area", "n"], ["Ventas", 14], ["Bodega", 9], ["Soporte", 6], ["Finanzas", 2])],
  polarBar: [{ label: "Llegadas por hora", fields: { category: "hora", value: "n" } }, rows(["hora", "n"], ...Array.from({ length: 12 }, (_, i) => [`${i + 7}h`, wave(i, 20, 12)]))],
  combo: [{ label: "Ventas contra meta", fields: { x: "mes", value: "Ventas", value2: "Meta" }, unit: "USD" }, actual],
  pareto: [{ label: "Causas de devolución", fields: { category: "causa", value: "n" } }, rows(["causa", "n"], ["Talla equivocada", 210], ["Daño en envío", 130], ["No era lo esperado", 74], ["Demora", 40], ["Factura errada", 22], ["Duplicado", 11], ["Otra", 8])],
  waterfall: [{ label: "De ingresos a utilidad", fields: { x: "concepto", value: "monto" }, unit: "USD" }, rows(["concepto", "monto"], ["Ventas", 8200], ["Servicios", 3400], ["Costo de ventas", -4100], ["Nómina", -3900], ["Arriendo", -900], ["Otros ingresos", 420], ["Impuestos", -760])],
  bullet: [{ label: "Presupuesto usado", fields: { category: "area", value: "gasto", goal: "tope" } }, rows(["area", "gasto", "tope"], ["Marketing", 8200, 9000], ["Tecnología", 12400, 11000], ["Operaciones", 6100, 9500], ["Talento humano", 3200, 4000])],
  slope: [{ label: "Antes y ahora", fields: { category: "area", value: "2025", value2: "2026" } }, rows(["area", "2025", "2026"], ["Bodega", 62, 81], ["Ventas", 74, 70], ["Oficina", 55, 68], ["Despacho", 80, 92], ["Soporte", 66, 52])],
  bump: [{ label: "Ranking de tiendas", fields: { x: "mes", series: "tienda", value: "total" } }, rows(["mes", "tienda", "total"], ...months.flatMap((month, i) => ["Norte", "Centro", "Sur", "Valle"].map((store, s) => [month, store, wave(i * (s + 1) + s, 1000, 400)])))],
  gauge: [{ label: "Meta del mes", fields: { value: "hecho", goal: "meta" } }, rows(["hecho", "meta"], [7420, 10000])],
  progressRings: [{ label: "Avance de proyectos", fields: { category: "proyecto", value: "avance" } }, rows(["proyecto", "avance"], ["Portal", 82], ["App móvil", 46], ["Bodega", 95])],
  donut: [{ label: "Pedidos por canal", fields: { category: "canal", value: "pedidos" } }, few],
  rose: [{ label: "Clientes por canal", fields: { category: "canal", value: "pedidos" } }, few],
  treemap: [{ label: "Peso por producto", fields: { category: "producto", parent: "categoria", value: "total" } }, products],
  sunburst: [{ label: "Catálogo", fields: { category: "item", parent: "grupo", value: "total" } }, hierarchy],
  tree: [{ label: "Organigrama", fields: { category: "cargo", parent: "jefe", value: "personas" } }, org],
  funnel: [{ label: "De cotización a pago", fields: { category: "etapa", value: "n" } }, rows(["etapa", "n"], ["Cotización", 1240], ["Pedido", 780], ["Facturado", 610], ["Pagado", 520])],
  radar: [{ label: "Perfil por tienda", fields: { category: "eje", series: "tienda", value: "nota" } }, rows(["eje", "tienda", "nota"], ...["Ventas", "Servicio", "Stock", "Puntualidad", "Margen"].flatMap((axis, a) => ["Norte", "Sur"].map((store, s) => [axis, store, 55 + ((a * 23 + s * 31) % 45)])))],
  parallel: [{ label: "Vendedores", fields: { category: "nombre", series: "zona" }, columns: ["Visitas", "Pedidos", "Monto", "Devoluciones"] }, rows(["nombre", "zona", "Visitas", "Pedidos", "Monto", "Devoluciones"], ...Array.from({ length: 24 }, (_, i) => [`V${i}`, ["Costa", "Sierra"][i % 2], wave(i, 60, 25), wave(i + 2, 30, 14), wave(i + 2, 8000, 3000), Math.abs(wave(i * 3, 4, 4))]))],
  scatter: [{ label: "Recencia contra monto", fields: { x: "recencia", y: "monto", series: "segmento", category: "cliente" } }, points],
  bubble: [{ label: "Clientes", fields: { x: "recencia", y: "monto", size: "pedidos", category: "cliente" } }, points],
  pulse: [{ label: "Pedidos hoy", fields: { x: "mes", value: "total" } }, monthly],
  histogram: [{ label: "Días de entrega", fields: { value: "dias" } }, delivery],
  boxplot: [{ label: "Horas trabajadas", fields: { category: "area", value: "horas" }, unit: "h" }, hours],
  errorRange: [{ label: "Entrega por transportista", fields: { category: "t", value: "tipico", low: "mejor", high: "peor" }, unit: "días" }, rows(["t", "tipico", "mejor", "peor"], ["Servientrega", 2.4, 1, 5], ["Laar", 3.1, 2, 7], ["Tramaco", 2.8, 1.5, 4.5], ["Propio", 1.2, 0.5, 2])],
  candlestick: [{ label: "Precio", fields: { x: "dia", open: "apertura", high: "maximo", low: "minimo", close: "cierre" } }, prices],
  heatmap: [{ label: "Marcaciones por día y hora", fields: { x: "hora", y: "dia", value: "marcas" } }, week],
  calendar: [{ label: "Asistencia diaria", fields: { x: "fecha", value: "asistencia" } }, daily],
  gantt: [{ label: "Cronograma", fields: { category: "tarea", start: "desde", end: "hasta", series: "equipo" } }, tasks],
  sankey: [{ label: "Flujo del dinero", fields: { source: "origen", target: "destino", value: "monto" } }, flows],
  chord: [{ label: "Envíos entre ciudades", fields: { source: "origen", target: "destino", value: "monto" } }, members],
  network: [{ label: "Relaciones entre tablas", fields: { source: "desde", target: "hacia" } }, tables],
  routes: [{ label: "Rutas de entrega", fields: { source: "origen", target: "destino", value: "envios" } }, trips],
  pointMap: [{ label: "Clientes por ciudad", fields: { x: "lon", y: "lat", category: "ciudad", value: "n" } }, rows(["ciudad", "lon", "lat", "n"], ...cities)],
  choropleth: [{ label: "Ventas por zona", fields: { category: "zona", value: "ventas", geometry: "geo" } }, regions],
};

export const sampleNode = (kind: ChartKind): ChartNode => ({ id: "c", type: "chart", kind, dataset: "d", label: kind, ...SAMPLES[kind][0] });
