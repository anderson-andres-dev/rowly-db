import { expect, it } from "vitest";
import { constraintMessage } from "./constraintErrors";

it("nombra la otra tabla cuando el servidor la dice", () => {
  const mysql = "a foreign key constraint fails (`tienda`.`pedidos`, CONSTRAINT `fk` FOREIGN KEY (`cliente_id`) REFERENCES `clientes` (`id`))";
  expect(constraintMessage("1451", `Cannot delete or update a parent row: ${mysql}`)).toEqual({ key: "results.error.referencedBy", params: { table: "pedidos" } });
  expect(constraintMessage("1452", `Cannot add or update a child row: ${mysql}`)).toEqual({ key: "results.error.noReferenceIn", params: { table: "clientes" } });
  expect(constraintMessage("23503", 'update or delete on table "clientes" violates foreign key constraint "fk" on table "pedidos"')).toEqual({
    key: "results.error.referencedBy",
    params: { table: "pedidos" },
  });
});

it("sin el nombre queda la frase general, y lo desconocido no se traduce", () => {
  expect(constraintMessage("1451", "mensaje en otro idioma")).toEqual({ key: "results.error.referenced" });
  expect(constraintMessage("23503", 'insert or update on table "pedidos" violates foreign key constraint "fk"')).toEqual({ key: "results.error.reference" });
  expect(constraintMessage("9999")).toBeNull();
  expect(constraintMessage(null)).toBeNull();
});
