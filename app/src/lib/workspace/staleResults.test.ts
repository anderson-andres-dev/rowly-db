import { expect, it } from "vitest";
import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import { readsAny, writtenTables } from "./staleResults";

const TABLES = ["clientes", "pedidos", "productos"];
const written = (sql: string) => writtenTables(sql, TABLES, STANDARD_LEXICAL);
const reads = (sql: string, ...tables: string[]) => readsAny(sql, new Set(tables), STANDARD_LEXICAL);

it("reconoce las tablas que nombra lo escrito, no lo que va en textos", () => {
  expect([...written("UPDATE tienda.Clientes SET nota = 'pedidos' WHERE id = 1")]).toEqual(["clientes"]);
  expect([...written('DELETE FROM "pedidos" WHERE id = 1')]).toEqual(["pedidos"]);
  expect([...written("SET @x = 1")]).toEqual([]);
});

it("repite un SELECT que lee esas tablas, tambien con JOIN o agregados", () => {
  expect(reads("SELECT * FROM clientes", "clientes")).toBe(true);
  expect(reads("SELECT c.id, COUNT(*) FROM clientes c JOIN pedidos p ON (p.c = c.id) GROUP BY c.id", "pedidos")).toBe(true);
  expect(reads("SELECT * FROM productos", "clientes")).toBe(false);
});

it("no repite solo lo que podria tener efectos", () => {
  expect(reads("SELECT nextval('s') FROM clientes", "clientes")).toBe(false);
  expect(reads("CALL cierre(clientes)", "clientes")).toBe(false);
  expect(reads("WITH x AS (DELETE FROM clientes RETURNING *) SELECT * FROM x", "clientes")).toBe(false);
});
