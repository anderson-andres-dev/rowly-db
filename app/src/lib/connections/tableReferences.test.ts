import { describe, expect, it } from "vitest";
import { tableReferences } from "$lib/connections/tableReferences";
import type { ExplorerForeignKey, ExplorerTable, SchemaObjects } from "$lib/types";

const table = (schema: string, name: string, foreignKeys: ExplorerForeignKey[] = []): ExplorerTable => ({
  schema, name, kind: "table", columns: [], foreignKeys, keys: [], indexes: [], triggers: [], checks: [],
});
const key = (name: string, column: string, referencedSchema: string, referencedTable: string, referencedColumn: string): ExplorerForeignKey => ({
  name, column, referencedSchema, referencedTable, referencedColumn,
});
const schema = (name: string, tables: ExplorerTable[]): SchemaObjects => ({ schema: name, tables, routines: [], sequences: [], events: [], warnings: [] });

describe("tableReferences", () => {
  const orders = table("shop", "orders", [key("fk_customer", "customer_id", "shop", "customers", "id")]);
  const lines = table("shop", "lines", [key("fk_order", "order_id", "shop", "orders", "id"), key("fk_order", "store_id", "shop", "orders", "store_id")]);
  const audit = table("log", "audit", [key("fk_order", "order_id", "shop", "orders", "id")]);
  const schemas = [schema("shop", [orders, lines]), schema("log", [audit])];

  it("lists what a table points to and what uses it, with the schema only when it is another one", () => {
    expect(tableReferences(orders, schemas)).toEqual({
      to: ["customer_id → customers.id"],
      from: ["lines.(order_id, store_id)", "log.audit.order_id"],
    });
  });

  it("does not mix a table with its namesake in another schema", () => {
    expect(tableReferences(table("log", "orders"), schemas)).toEqual({ to: [], from: [] });
  });
});
