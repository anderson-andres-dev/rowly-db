import { beforeEach, describe, expect, it, vi } from "vitest";
import { get, writable } from "svelte/store";

const spaceConnections = writable<{ profileId: string }[]>([]);
const addConnection = vi.fn((profileId: string) =>
  spaceConnections.update((items) =>
    items.some((item) => item.profileId === profileId) ? items : [...items, { profileId }],
  ),
);
const invoke = vi.fn();

vi.mock("$lib/backend", () => ({ invoke, backendText: String }));
const connection = writable<{ connected: boolean; profileId: string | null }>({ connected: false, profileId: null });
vi.mock("$lib/stores/connection", () => ({ connection, spaceConnections, addConnection }));
vi.mock("$lib/stores/queryConsoles", () => ({ setSpaceHome: vi.fn(), setSpaceMembers: vi.fn(), adoptFirstConnection: vi.fn(), moveSpaceConsoles: vi.fn() }));
vi.mock("$lib/stores/connectionProfiles", () => ({
  connectionProfiles: writable([
    { id: "pg", name: "Tienda PG" },
    { id: "maria", name: "Tienda Maria" },
  ]),
}));
vi.mock("$lib/stores/notifications", () => ({ notifyError: vi.fn() }));

const { followSpace, forgetConnection, loadSpaces, matchesItem, missingSpaces, proposedName, recentSpaces, requestedSpace, spaces, startItems, windowSpace } =
  await import("./spaces");
const { connectionProfiles } = await import("./connectionProfiles");

const saves = () => invoke.mock.calls.filter(([command]) => command === "save_space").map(([, args]) => args.space);
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("followSpace", () => {
  beforeEach(() => {
    invoke.mockReset();
    connection.set({ connected: true, profileId: "pg" });
    spaceConnections.set([{ profileId: "pg" }]);
  });

  it("crea el espacio del perfil y guarda lo que se añade", async () => {
    invoke.mockResolvedValue([]);
    const stop = followSpace("pg", "pg");
    await settle();
    addConnection("maria");
    await settle();
    expect(saves().map((space) => [space.id, space.name, space.connections])).toEqual([
      ["pg", "Tienda PG", ["pg"]],
      ["pg", "Tienda PG", ["pg", "maria"]],
    ]);
    stop();
  });

  it("restaura las guardadas y omite un perfil borrado", async () => {
    invoke.mockImplementation(async (command: string) =>
      command === "list_spaces"
        ? [{ version: 1, id: "pg", name: "Tienda", connections: ["pg", "borrado", "maria"], lastOpenedAt: 1 }]
        : undefined,
    );
    const stop = followSpace("pg", "pg");
    await settle();
    expect(get(spaceConnections).map((item) => item.profileId)).toEqual(["pg", "maria"]);
    expect(saves().at(-1)).toMatchObject({ name: "Tienda", connections: ["pg", "maria"] });
    stop();
  });

  it("no guarda el cierre de la ventana ni nada si no pudo leer", async () => {
    invoke.mockResolvedValue([]);
    const stop = followSpace("pg", "pg");
    await settle();
    // Al cerrar, primero deja de estar conectada y despues se vacia la lista.
    connection.set({ connected: false, profileId: null });
    spaceConnections.set([]);
    stop();
    expect(saves()).toHaveLength(1);

    invoke.mockReset();
    invoke.mockRejectedValue("sin acceso");
    connection.set({ connected: true, profileId: "pg" });
    spaceConnections.set([{ profileId: "pg" }]);
    followSpace("pg", "pg")();
    await settle();
    expect(saves()).toHaveLength(0);
  });
});

describe("followSpace, carpeta sin conexiones", () => {
  it("guarda la primera que se añade y tambien que se quiten todas", async () => {
    invoke.mockReset();
    invoke.mockImplementation(async (command: string) =>
      command === "list_spaces" ? [{ version: 1, id: "c", name: "informes", connections: [], lastOpenedAt: 1 }] : undefined,
    );
    connection.set({ connected: true, profileId: "c" });
    spaceConnections.set([]);
    const stop = followSpace("c", "c");
    await settle();
    addConnection("maria");
    spaceConnections.set([]);
    await settle();
    expect(saves().map((space) => space.connections)).toEqual([[], ["maria"], []]);
    stop();
  });
});

const profiles = [
  { id: "pg", name: "Tienda PG" },
  { id: "maria", name: "Tienda Maria" },
  { id: "vacio", name: "Sin uso" },
] as never;

describe("espacios", () => {
  it("la migracion crea solo los que tenian datos, con las conexiones de sus consolas", () => {
    const data = {
      consoles: [{ profileId: "pg", target: "maria" }, { profileId: "pg", target: "borrado" }],
      folders: { maria: "/sql" },
    };
    const created = missingSpaces(profiles, data, []);
    expect(created.map((space) => [space.id, space.connections])).toEqual([
      ["pg", ["pg", "maria"]],
      ["maria", ["maria"]],
    ]);
    // Repetirla no duplica.
    expect(missingSpaces(profiles, data, created)).toEqual([]);
  });

  it("recientes: el mas nuevo primero y ninguno con todas sus conexiones borradas", () => {
    const space = (id: string, connections: string[], lastOpenedAt: number) =>
      ({ version: 1 as const, id, name: id, connections, lastOpenedAt });
    const all = [space("a", ["pg"], 1), space("b", ["maria", "borrado"], 5), space("borrado", ["borrado"], 9)];
    expect(recentSpaces(all, profiles).map((item) => item.id)).toEqual(["b", "a"]);
    // El de una carpeta, sin ninguna, tambien se puede abrir.
    expect(recentSpaces([space("carpeta", [], 1), space("creado", ["borrado"], 1)], profiles)).toHaveLength(2);
  });

  it("el de la ventana es el pedido o el de su conexion, y ninguno sin conectar", () => {
    connection.set({ connected: false, profileId: null });
    requestedSpace.set("propio");
    expect(get(windowSpace)).toBeNull();
    connection.set({ connected: true, profileId: "pg" });
    expect(get(windowSpace)).toBe("propio");
    requestedSpace.set(null);
    expect(get(windowSpace)).toBe("pg");
  });
});

describe("los grupos de antes", () => {
  const profile = (id: string, group?: string) => ({ id, name: id, host: `${id}.test`, group }) as never;
  const none = { consoles: [], folders: {} };
  const groups = () => get(connectionProfiles).map((item) => item.group);

  beforeEach(() => {
    invoke.mockReset();
    invoke.mockImplementation(async (command: string) => (command === "list_spaces" ? [] : undefined));
    connectionProfiles.set([profile("a", "Ventas"), profile("b", "Ventas"), profile("c", "Suelta"), profile("d")]);
  });

  it("el de dos o mas conexiones pasa a ser un espacio; el de una desaparece", async () => {
    await loadSpaces(none);
    expect(saves()).toMatchObject([{ id: "group-a", name: "Ventas", connections: ["a", "b"] }]);
    expect(groups()).toEqual([undefined, undefined, undefined, undefined]);
    expect(get(connectionProfiles)).toHaveLength(4);
  });

  it("una sola vez, y no pisa el que ya se convirtio", async () => {
    await loadSpaces(none);
    await loadSpaces(none);
    expect(saves()).toHaveLength(1);

    connectionProfiles.set([profile("a", "Ventas"), profile("b", "Ventas")]);
    invoke.mockReset();
    invoke.mockImplementation(async (command: string) =>
      command === "list_spaces" ? [{ version: 1, id: "group-a", name: "Renombrado", connections: ["a"], lastOpenedAt: 5 }] : undefined,
    );
    await loadSpaces(none);
    expect(saves()).toEqual([]);
    expect(groups()).toEqual([undefined, undefined]);
  });

  it("si no se pudo guardar, el grupo sigue para la proxima vez", async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === "save_space") throw "disco lleno";
      return [];
    });
    await expect(loadSpaces(none)).rejects.toBe("disco lleno");
    expect(groups()).toEqual(["Ventas", "Ventas", "Suelta", undefined]);
  });
});

describe("el inicio", () => {
  const profile = (id: string) => ({ id, name: id, host: `${id}.test` }) as never;
  const space = (id: string, connections: string[], lastOpenedAt: number) => ({ version: 1 as const, id, name: id, connections, lastOpenedAt });

  it("espacios y conexiones juntos, lo ultimo primero, con sus conexiones", () => {
    const items = startItems([space("cierre", ["b", "borrada"], 5), space("a", ["a", "b"], 9)], [profile("a"), profile("b")]);
    expect(items.map((item) => [item.id, item.members.map((member) => member.id)])).toEqual([
      ["a", ["a", "b"]],
      ["cierre", ["b"]],
      ["b", ["b"]],
    ]);
  });

  it("buscar mira tambien dentro de un espacio", () => {
    const [found] = startItems([space("cierre", ["b"], 5)], [profile("b")]);
    expect(matchesItem(found, "CIE")).toBe(true);
    expect(matchesItem(found, "b.test")).toBe(true);
    expect(matchesItem(found, "otra")).toBe(false);
  });

  it("propone un nombre con las conexiones, y con muchas las cuenta", () => {
    const more = (count: number) => `${count} más`;
    expect(proposedName([], "es", more)).toBe("");
    expect(proposedName(["ventas", "informes"], "es", more)).toBe("ventas e informes");
    expect(proposedName(["a", "b", "c", "d", "e"], "es", more)).toBe("a, b y 3 más");
  });

  it("una conexion borrada sale de sus espacios y se lleva el suyo", async () => {
    invoke.mockReset();
    invoke.mockResolvedValue(undefined);
    spaces.set([space("a", ["a", "b"], 1), space("b", ["b", "a"], 1), space("cierre", ["a", "c"], 1)]);
    await forgetConnection("a");
    expect(get(spaces).map((item) => [item.id, item.connections]).sort()).toEqual([
      ["b", ["b"]],
      ["cierre", ["c"]],
    ]);
  });
});
