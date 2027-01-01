// Una tienda inventada: nada sale de una base real.
import { sql } from "@codemirror/lang-sql";
import { ENGINES } from "$lib/engines";
import { buildSqlSchema, dialectFor } from "$lib/editor/completionSource";
import { buildCatalogCompletions } from "$lib/editor/catalogCompletions";

const columns = (text: string) =>
  text.split("; ").map((item) => {
    const [name, dataType, key] = item.split(" | ");
    return { name, dataType, nullable: false, isPrimaryKey: key === "pk" };
  });
// "columnas > tabla", con los mismos nombres de los dos lados si no se dice otra cosa.
const keys = (list: string[]) =>
  list.flatMap((item) => {
    const [own, referencedTable, other = own] = item.split(" > ");
    const names = own.split(",");
    return names.map((column, i) => ({ name: `fk_${own}`, column, referencedSchema: "tienda", referencedTable, referencedColumn: other.split(",")[i] }));
  });
const table = (name: string, cols: string, fks: string[] = [], schema = "tienda", kind = "table") => ({ schema, name, kind, columns: columns(cols), foreignKeys: keys(fks) });

export const tables = [
  table("clientes", "cliente_id | int | pk; nombre | varchar(80); correo | varchar(120); ciudad | varchar(60); pais | char(2); notas | text; creado_en | datetime"),
  table("clientes_activos", "cliente_id | int; nombre | varchar(80)", [], "tienda", "view"),
  table("vendedores", "vendedor_id | int | pk; nombre | varchar(80); correo | varchar(120); jefe_id | int", ["jefe_id > vendedores > vendedor_id"]),
  table("categorias", "categoria_id | int | pk; nombre | varchar(60)"),
  table("productos", "producto_id | int | pk; nombre | varchar(120); precio | decimal(10,2); categoria_id | int", ["categoria_id > categorias"]),
  table("ventas", "venta_id | int | pk; cliente_id | int; vendedor_id | int; estado | enum('pendiente','pagada','anulada'); total | decimal(10,2); fecha | date", ["cliente_id > clientes", "vendedor_id > vendedores"]),
  table("ventas_detalle", "venta_id | int | pk; producto_id | int | pk; cantidad | int; precio | decimal(10,2)", ["venta_id > ventas", "producto_id > productos"]),
  table("sucursales", "sucursal_id | int | pk; nombre | varchar(60); ciudad | varchar(60)"),
  table("traslados", "traslado_id | int | pk; origen_id | int; destino_id | int; fecha | date", ["origen_id > sucursales > sucursal_id", "destino_id > sucursales > sucursal_id"]),
  table("existencias", "sucursal_id | int | pk; producto_id | int | pk; cantidad | int"),
  table("movimientos", "movimiento_id | int | pk; sucursal_id | int; producto_id | int; unidades | int", ["sucursal_id,producto_id > existencias"]),
  table("monedas", "moneda_id | int | pk; codigo | char(3); nombre | varchar(40)"),
  table("groups", "group_id | int | pk; nombre | varchar(40)"),
  table("historial_de_cambios_de_precio_por_sucursal_y_temporada", "cambio_id | int | pk; precio | decimal(10,2)"),
  table("ventas_2025", "venta_id | int | pk; total | decimal(10,2)", [], "archivo"),
];
const param = (name: string, dataType: string) => ({ name, mode: "in", dataType, hasDefault: false });
const routines = [
  { name: "total_cliente", kind: "function", arguments: "cliente int", returnType: "decimal(10,2)", parameters: [param("cliente", "int")] },
  { name: "cerrar_venta", kind: "procedure", arguments: "venta int, motivo varchar(80)", returnType: null, parameters: [param("venta", "int"), param("motivo", "varchar(80)")] },
  { name: "cerrar_mes", kind: "procedure", arguments: "mes int", returnType: null, parameters: [param("mes", "int")] },
];
const schemas = ["tienda", "archivo"].map((schema) => ({ schema, tables: tables.filter((t) => t.schema === schema), routines: schema === "tienda" ? routines : [], sequences: [], events: [], warnings: [] }));

export const engine = ENGINES.mysql;
export const dialect = dialectFor(engine);
export const language = sql({ dialect, upperCaseKeywords: true });
export const catalog = buildSqlSchema([], { defaultSchema: "tienda", engine, explorerSchemas: schemas as never });
export const routineCompletions = buildCatalogCompletions(schemas as never, engine, "tienda");

// Sin conexion: el motor si, el catalogo no.
export const noCatalog = buildSqlSchema([], { engine });
export const noRoutines = buildCatalogCompletions([], engine);
