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
vi.mock("$lib/stores/connection", () => ({ spaceConnections, addConnection }));
vi.mock("$lib/stores/connectionProfiles", () => ({
  connectionProfiles: writable([
    { id: "pg", name: "Tienda PG" },
    { id: "maria", name: "Tienda Maria" },
  ]),
}));
vi.mock("$lib/stores/notifications", () => ({ notifyError: vi.fn() }));

const { followSpace } = await import("./spaces");

const saves = () => invoke.mock.calls.filter(([command]) => command === "save_space").map(([, args]) => args.space);
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("followSpace", () => {
  beforeEach(() => {
    invoke.mockReset();
    spaceConnections.set([{ profileId: "pg" }]);
  });

  it("crea el espacio del perfil y guarda lo que se añade", async () => {
    invoke.mockResolvedValue([]);
    const stop = followSpace("pg");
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
    const stop = followSpace("pg");
    await settle();
    expect(get(spaceConnections).map((item) => item.profileId)).toEqual(["pg", "maria"]);
    expect(saves().at(-1)).toMatchObject({ name: "Tienda", connections: ["pg", "maria"] });
    stop();
  });

  it("no guarda el cierre de la ventana ni nada si no pudo leer", async () => {
    invoke.mockResolvedValue([]);
    const stop = followSpace("pg");
    await settle();
    spaceConnections.set([]);
    stop();
    expect(saves()).toHaveLength(1);

    invoke.mockReset();
    invoke.mockRejectedValue("sin acceso");
    spaceConnections.set([{ profileId: "pg" }]);
    followSpace("pg")();
    await settle();
    expect(saves()).toHaveLength(0);
  });
});
