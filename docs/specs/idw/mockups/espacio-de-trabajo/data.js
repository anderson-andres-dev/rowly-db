// Datos de ejemplo.
const CONNS = {
  dev: { name: "Tienda desarrollo", driver: "postgres", db: "tienda", host: "dev.ejemplo.com", env: "development", color: "#22c55e", tables: ["categorias", "clientes", "pagos", "pedidos", "productos"] },
  prod: { name: "Tienda producción", driver: "postgres", db: "tienda", host: "db.ejemplo.com", env: "production", color: "#f97316", tables: ["categorias", "clientes", "pagos", "pedidos", "productos"] },
  fac: { name: "Facturación", driver: "mysql", db: "facturas", host: "127.0.0.1", env: "local", color: "#8b5cf6", tables: ["facturas", "impuestos", "lineas"] },
  rep: { name: "Reportes", driver: "mariadb", db: "reportes", host: "rep.ejemplo.com", env: "development", color: "#3b82f6", tables: ["ventas_dia", "ventas_mes"] },
};
const ENV = { local: ["laptop", "Local"], development: ["code", "Desarrollo"], production: ["globe", "Producción"] };
const SPACES = [
  { id: "tienda", name: "Tienda", folder: "~/proyectos/tienda/sql", conns: ["dev", "prod", "fac"], color: "#22c55e", when: "Ahora" },
  { id: "rep", name: "Reportes", folder: null, conns: ["rep"], color: "#3b82f6", when: "Ayer" },
  { id: "mig", name: "Migración 2027", folder: "~/proyectos/migracion", conns: ["fac", "prod"], color: "#8b5cf6", when: "12 dic" },
];
const FILES = [
  ["consultas", ["clientes.sql", "ventas_mes.sql"]],
  ["migraciones", ["001_inicial.sql", "002_estado.sql"]],
  ["notas.md"],
];
const SQL = {
  a: "SELECT id, nombre, ciudad, activo\nFROM clientes\nWHERE activo = true\nORDER BY nombre;",
  b: "UPDATE clientes\nSET activo = false\nWHERE ultimo_pedido < '2025-01-01';",
  c: "SELECT f.numero, f.total, i.tasa\nFROM facturas f\nJOIN impuestos i ON i.id = f.impuesto_id\nLIMIT 50;",
  v: "SELECT dia, total\nFROM ventas_dia\nORDER BY dia DESC;",
};
const ROWS = {
  dev: [["id", "nombre", "ciudad", "activo"], [[1, "Ana Torres", "Quito", "true"], [2, "Bruno Díaz", "Lima", "true"], [3, "Carla Mena", "Bogotá", "true"], [5, "Elena Vega", "Cuenca", "true"], [8, "Hugo Sáenz", "Panamá", "true"]]],
  prod: [["id", "nombre", "ciudad", "activo"], [[1, "Ana Torres", "Quito", "true"], [2, "Bruno Díaz", "Lima", "true"], [4, "Diego Ruiz", "Madrid", "true"], [5, "Elena Vega", "Cuenca", "true"], [9, "Inés Mora", "Loja", "true"], [10, "Joel Cruz", "Cali", "true"]]],
  fac: [["numero", "total", "tasa"], [["F-1001", "120.50", "15"], ["F-1002", "89.90", "15"], ["F-1003", "410.00", "0"]]],
  rep: [["dia", "total"], [["2026-12-27", "4120.00"], ["2026-12-26", "3890.50"]]],
};
const SAID = {
  text: "compara los clientes activos de desarrollo y producción",
  steps: [["dev", "clientes, 5 filas"], ["prod", "clientes, 6 filas"]],
  end: "Producción tiene 3 clientes que faltan en desarrollo: 4, 9 y 10. Desarrollo tiene 2 que faltan en producción: 3 y 8.\n\nDejé la comparación en consultas/clientes_diferencias.sql, sin guardar.",
};
