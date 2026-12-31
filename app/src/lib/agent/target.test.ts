import { describe, expect, it } from "vitest";
import { connectionFor, type Space } from "./target";

const several: Space = {
  home: "dev",
  connections: [
    { id: "dev", open: true },
    { id: "prod", open: true },
    { id: "qa", open: false },
  ],
  targetOfTab: (key) => (key === "t1" ? "prod" : null),
};
const code = (action: string, args: object, space = several) => {
  try {
    return connectionFor(action, args, space);
  } catch (error) {
    return (error as { code: string }).code;
  }
};

describe("destino de una accion del agente", () => {
  it("con una sola conexion no hace falta nombrarla", () => {
    expect(code("open_table", {}, { ...several, connections: [{ id: "dev", open: true }] })).toBe("dev");
  });

  it("con varias, la que se nombra, y sin nombre no se elige", () => {
    expect(code("open_table", { connection: "prod" })).toBe("prod");
    for (const action of ["describe_table", "open_table", "create_console", "show_data", "create_report"]) {
      expect(code(action, {}), action).toBe("which_connection");
    }
    expect(code("open_table", { connection: "qa" })).toBe("not_connected");
    expect(code("open_table", { connection: "otra" })).toBe("not_found");
  });

  it("sobre una pestaña manda la suya", () => {
    expect(code("set_editor_sql", { tabId: "t1" })).toBe("prod");
    expect(code("show_data", { tabId: "t1", connection: "dev" })).toBe("wrong_connection");
  });

  it("lo que no toca la base no pregunta", () => {
    expect(code("get_workspace_context", {})).toBe("dev");
  });
});
