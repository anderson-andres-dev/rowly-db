import { describe, expect, it } from "vitest";
import type { DatabaseExplorer, NamedObject } from "$lib/types";
import { findObjects, hiddenObjects, MAX_FOUND, objectKey, pieceText, shownObjects, sourceOf } from "./search";

const named = (schema: string, name: string, columns: string[] = [], kind: NamedObject["kind"] = "table", args = ""): NamedObject => ({ schema, name, kind, arguments: args, columns });
const explorer = { schemas: [{ schema: "public" }] } as unknown as DatabaseExplorer;
const from = (...names: NamedObject[]) => hiddenObjects("p", { schemas: [] } as unknown as DatabaseExplorer, names);
const SHOP = from(
  named("public", "pedidos", ["id", "cliente_id"]),
  named("public", "clientes", ["id", "correo"]),
  named("public", "pedidos_clientes", ["pedido_id"]),
  named("public", "correos_enviados"),
  named("ventas", "clientes_vip", ["desde"]),
  named("ventas", "calcular_total", [], "function", "factura integer"),
);
const found = (text: string, objects = SHOP) => findObjects(objects, text).map(({ object }) => (object.owner ? `${object.owner.name}.` : "") + object.name);

describe("findObjects", () => {
  it("va primero lo mas parecido, y un objeto antes que una columna", () => {
    expect(found("cli")).toEqual(["clientes", "clientes_vip", "pedidos_clientes", "pedidos.cliente_id"]);
    // Salvo que la columna se llame justo asi.
    expect(found("correo")).toEqual(["correos_enviados", "clientes.correo"]);
  });

  it("encuentra por trozos del nombre, con cada trozo al empezar una palabra", () => {
    expect(found("pedcli")).toEqual(["pedidos_clientes"]);
    expect(found("caltot")).toEqual(["calcular_total"]);
    expect(found("PC")).toEqual(["pedidos_clientes"]);
    expect(found("edcli")).toEqual([]);
    expect(found("pedCli", from(named("s", "pedidoCliente")))).toEqual(["pedidoCliente"]);
  });

  it("señala las letras que coinciden", () => {
    const [match] = findObjects(SHOP, "pedcli");
    expect(pieceText(match.object.name, match.hits)).toEqual([
      { text: "ped", hit: true },
      { text: "idos_", hit: false },
      { text: "cli", hit: true },
      { text: "entes", hit: false },
    ]);
  });

  it("con un punto se acota al schema o a la tabla", () => {
    expect(found("ventas.")).toEqual(["clientes_vip", "calcular_total"]);
    expect(found("ventas.cli")).toEqual(["clientes_vip"]);
    expect(found("clientes.cor")).toEqual(["clientes.correo"]);
    expect(found("public.pedidos.cli")).toEqual(["pedidos.cliente_id"]);
  });

  it("una sola letra no trae columnas, y nunca se ofrece mas de lo que cabe", () => {
    expect(found("i").filter((name) => name.includes("."))).toEqual([]);
    expect(found("")).toEqual([]);
    expect(found("t", from(...Array.from({ length: 300 }, (_, n) => named("s", `t${n}`))))).toHaveLength(MAX_FOUND);
  });

  it("un catalogo enorme se busca sin que se note al escribir", () => {
    const many = from(...Array.from({ length: 10_000 }, (_, n) => named("s", `tabla_de_prueba_${n}`, ["id", "cliente_id", "creado_en", "total", "estado"])));
    const start = performance.now();
    for (const text of ["t", "ta", "clid", "zzz"]) findObjects(many, text);
    // Cuatro letras; con holgura para una maquina de CI cargada.
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("lo que se ofrece", () => {
  it("de lo leido aparte, solo los schemas que el explorador no muestra", () => {
    expect(hiddenObjects("p", explorer, [named("public", "a"), named("ventas", "b")]).map(({ name }) => name)).toEqual(["b"]);
  });

  it("lo que muestra el explorador sale de el, con sus columnas", () => {
    const shown = {
      schemas: [{ schema: "s", tables: [{ schema: "s", name: "v", kind: "view", columns: [{ name: "id" }] }], routines: [{ name: "f", kind: "function", arguments: "a int" }] }],
    } as unknown as DatabaseExplorer;
    expect(shownObjects("p", shown).map(({ kind, name }) => `${kind} ${name}`)).toEqual(["view v", "column id", "function f"]);
    expect(shownObjects("p", shown)).toBe(shownObjects("p", shown));
  });

  it("el codigo: el de una rutina o una vista; el de una tabla es su definicion", () => {
    const [table, , , , routine] = from(named("s", "t", ["id"]), named("s", "v", ["id"], "view"), named("s", "f", [], "function", "a int"));
    expect(sourceOf(table)).toBeNull();
    expect(sourceOf(routine)).toEqual({ kind: "function", schema: "s", name: "f", arguments: "a int", table: "" });
  });

  it("una tabla y su vista comparten clave, dos sobrecargas no", () => {
    const key = (kind: "table" | "view" | "function", args = "") => objectKey({ kind, schema: "s", name: "x", arguments: args });
    expect(key("table")).toBe(key("view"));
    expect(new Set([key("table"), key("function", "a int"), key("function", "a text")]).size).toBe(3);
  });
});
