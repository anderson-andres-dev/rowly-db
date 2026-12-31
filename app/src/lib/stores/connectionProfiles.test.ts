import { describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import {
  connectionProfiles,
  parseProfile,
  removeConnectionProfile,
} from "$lib/stores/connectionProfiles";

const saved = {
  id: "p1",
  name: "core",
  driver: "mysql",
  host: "10.100.200.183",
  port: 3306,
  database: "core",
  username: "anderson",
  passwordPolicy: "forever",
};

describe("parseProfile", () => {
  it("abre perfiles guardados antes del modo SSL en Automatico", () => {
    expect(parseProfile(saved)).toMatchObject({ tlsMode: "auto", caCertificatePath: undefined });
  });

  it("conserva el modo SSL y la CA guardados", () => {
    expect(parseProfile({ ...saved, tlsMode: "verifyIdentity", caCertificatePath: "/etc/ssl/rds-ca.pem" })).toMatchObject({
      tlsMode: "verifyIdentity",
      caCertificatePath: "/etc/ssl/rds-ca.pem",
    });
  });

  it("cae a Automatico ante un modo desconocido y descarta una CA vacia", () => {
    expect(parseProfile({ ...saved, tlsMode: "prefer", caCertificatePath: "  " })).toMatchObject({
      tlsMode: "auto",
      caCertificatePath: undefined,
    });
  });

  it("guarda grupo y color validos, y descarta los invalidos", () => {
    expect(parseProfile({ ...saved, group: "  Producción ", color: "#F44336" })).toMatchObject({
      group: "Producción",
      color: "#f44336",
    });
    expect(parseProfile({ ...saved, group: "", color: "red" })).toMatchObject({
      group: undefined,
      color: undefined,
    });
  });

  it("conserva un entorno valido; sin entorno o con uno desconocido queda sin especificar", () => {
    expect(parseProfile({ ...saved, environment: "production" })?.environment).toBe("production");
    expect(parseProfile(saved)?.environment).toBeUndefined();
    expect(parseProfile({ ...saved, environment: "staging" })?.environment).toBeUndefined();
    expect(parseProfile({ ...saved, environment: "testing" })?.environment).toBe("development");
  });
});

describe("removeConnectionProfile", () => {
  it("quita solo el perfil indicado", () => {
    const other = { ...parseProfile(saved)!, id: "p2", name: "reportes" };
    connectionProfiles.set([parseProfile(saved)!, other]);

    removeConnectionProfile("p1");

    expect(get(connectionProfiles)).toEqual([other]);
  });
});

describe("followStoredProfiles", () => {
  it("adopta lo que guarda otra ventana y conserva el que se usa aqui", async () => {
    const key = "khipu:connection-profiles";
    const data = new Map<string, string>();
    let notify: (event: { key: string; newValue: string | null }) => void = () => {};
    vi.stubGlobal("localStorage", { getItem: (name: string) => data.get(name) ?? null, setItem: (name: string, value: string) => data.set(name, value) });
    vi.stubGlobal("addEventListener", (_type: string, listener: typeof notify) => (notify = listener));
    vi.resetModules();
    vi.doMock("$app/environment", () => ({ browser: true }));
    const mod = await import("$lib/stores/connectionProfiles");
    const profile = (id: string) => ({ ...parseProfile(saved)!, id });
    mod.connectionProfiles.set([profile("abierta"), profile("borrada")]);
    mod.followStoredProfiles((id) => id === "abierta");

    const theirs = JSON.stringify([profile("nueva")]);
    data.set(key, theirs);
    notify({ key, newValue: theirs });

    expect(get(mod.connectionProfiles).map((item) => item.id)).toEqual(["nueva", "abierta"]);
    // Adoptar no escribe: devolveria a la otra ventana lo que acaba de borrar.
    expect(data.get(key)).toBe(theirs);
    vi.unstubAllGlobals();
    vi.doUnmock("$app/environment");
  });
});
