import { describe, expect, it } from "vitest";
import { parseConnectionUrl } from "./connectionUrl";

describe("parseConnectionUrl", () => {
  it("lee cada parte y decodifica", () => {
    expect(parseConnectionUrl(" postgresql://ana:se%40creto@db.ejemplo:5433/ventas?sslmode=verify-full ")).toEqual({
      driver: "postgres",
      host: "db.ejemplo",
      port: 5433,
      username: "ana",
      password: "se@creto",
      database: "ventas",
      tlsMode: "verifyIdentity",
    });
  });

  it("sin puerto, usuario ni base quedan sin valor", () => {
    expect(parseConnectionUrl("mysql://localhost")).toMatchObject({ driver: "mysql", host: "localhost", port: null, username: "", password: "", database: "", tlsMode: "auto" });
  });

  it("reconoce los otros nombres de cada motor", () => {
    expect(parseConnectionUrl("postgres://h/b")?.driver).toBe("postgres");
    expect(parseConnectionUrl("mariadb://h/b")?.driver).toBe("mariadb");
    expect(parseConnectionUrl("jdbc:mysql://h/b")?.driver).toBe("mysql");
    expect(parseConnectionUrl("postgresql+psycopg://h/b")?.driver).toBe("postgres");
  });

  it("acepta una contraseña sin codificar y una direccion IPv6", () => {
    expect(parseConnectionUrl("mysql://ana:50%@x@10.0.0.2/t")).toMatchObject({ username: "ana", password: "50%@x", host: "10.0.0.2" });
    expect(parseConnectionUrl("postgres://[::1]:5432/t")).toMatchObject({ host: "::1", port: 5432 });
  });

  it("lo que no es una URL de un motor conocido no vale", () => {
    for (const text of ["", "mysql", "https://ejemplo.com", "mysql://", "mysql://h:puerto/b"]) expect(parseConnectionUrl(text)).toBeNull();
  });
});
