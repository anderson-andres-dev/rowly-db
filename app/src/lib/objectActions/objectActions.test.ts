import { describe, expect, it } from "vitest";
import { ENGINES } from "$lib/engines";
import type { SchemaObjects } from "$lib/types";
import { translator } from "$lib/i18n";
import { actionsFor, copyName, someNames, takenNames, targetOfNode } from "./objectActions";

describe("objectActions", () => {
  it("cada objeto ofrece solo lo que su motor tiene", () => {
    for (const engine of Object.values(ENGINES)) {
      expect(actionsFor("table", engine)).toEqual(["rename", "duplicate", "truncate", "drop"]);
      expect(actionsFor("view", engine)).toEqual(["rename", "drop"]);
    }
    expect(actionsFor("trigger", ENGINES.mysql)).toEqual(["drop"]);
    expect(actionsFor("function", ENGINES.mariadb)).toEqual(["drop"]);
    expect(actionsFor("function", ENGINES.postgres)).toEqual(["rename", "drop"]);
  });

  it("una columna o una carpeta no tienen acciones; una tabla si", () => {
    expect(targetOfNode({ key: "c", label: "id", icon: "column" })).toBeNull();
    expect(targetOfNode({ key: "f", label: "tables", icon: "folder" })).toBeNull();
    const relation = { schema: "s", name: "t" };
    expect(targetOfNode({ key: "t", label: "t", icon: "table", relation })).toEqual({ kind: "table", ...relation, arguments: "", table: "" });
  });

  it("la copia recibe un nombre libre", () => {
    expect(copyName("t", "copia", new Set(["t"]))).toBe("t_copia");
    expect(copyName("t", "copia", new Set(["t_copia", "t_copia2"]))).toBe("t_copia3");
  });

  it("el nombre de una rutina no se da por ocupado: puede tener otros parametros", () => {
    const objects = { tables: [{ name: "t" }], sequences: [{ name: "s" }] } as unknown as SchemaObjects;
    expect([...takenNames(objects, "view")]).toEqual(["t", "s"]);
    expect(takenNames(objects, "function").size).toBe(0);
  });

  it("una lista larga se resume", () => {
    expect(someNames(["a", "b"], translator("es"), "es")).toBe("«a» y «b»");
    expect(someNames(["a", "b", "c", "d", "e"], translator("es"), "es")).toBe("«a», «b», «c» +2");
  });
});
