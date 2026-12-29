import { describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";

const files: Record<string, unknown> = {};
vi.mock("$lib/backend", () => ({
  backendText: String,
  invoke: vi.fn(async (command: string, args: { id?: string; space?: { id: string } }) => {
    if (command === "save_space" && args.space) files[args.space.id] = args.space;
    if (command === "remove_space" && args.id) delete files[args.id];
    return command === "list_spaces" ? Object.values(files) : undefined;
  }),
}));

const { addConnection, connection, enterSpace, spaceConnections } = await import("./connection");
const { connectionProfiles } = await import("./connectionProfiles");
const { createQueryConsole, queryConsoles, setQueryConsoleTarget, targetOf, updateQueryConsoleSql } = await import("./queryConsoles");
const { homeOf, requestedSpace, saveWindowAsSpace, spaces, windowSpace } = await import("./spaces");
const { setSqlFolder, sqlFolders } = await import("./sqlFolders");

// Con los stores de verdad: el texto escrito no puede perderse ni cambiar de base.
describe("guardar lo abierto como espacio", () => {
  it("se lleva las consolas con su texto, su conexion y la carpeta", async () => {
    connectionProfiles.set([{ id: "pg", name: "Tienda" }, { id: "maria", name: "Informes" }] as never);
    enterSpace("pg", ["pg"]);
    addConnection("maria");
    const own = createQueryConsole("pg", "pg");
    updateQueryConsoleSql(own, "select 1");
    const other = createQueryConsole("pg", "pg");
    setQueryConsoleTarget(other, "maria");
    setSqlFolder("pg", "/sql");

    await saveWindowAsSpace("Cierre");

    const id = get(windowSpace)!;
    expect(id).not.toBe("pg");
    expect(get(requestedSpace)).toBe(id);
    expect(get(spaces).find((space) => space.id === id)).toMatchObject({ name: "Cierre", connections: ["pg", "maria"] });
    const consoles = get(queryConsoles).consoles.filter((item) => item.profileId === id);
    expect(consoles.map((item) => [item.id, item.sql, targetOf(item)])).toEqual(expect.arrayContaining([[own, "select 1", "pg"], [other, "", "maria"]]));
    expect(get(queryConsoles).consoles.some((item) => item.profileId === "pg")).toBe(false);
    expect(get(queryConsoles).activeByProfile).toMatchObject({ [id]: other });
    expect(get(sqlFolders).folderByProfile).toEqual({ [id]: "/sql" });
    // Lo abierto sigue: no se solto ninguna conexion.
    expect(get(connection).profileId).toBe("pg");
    expect(get(spaceConnections).map((item) => item.profileId)).toEqual(["pg", "maria"]);
  });

  it("si mientras tanto se abre otra conexion, no toca nada", async () => {
    requestedSpace.set(null);
    enterSpace("pg", ["pg", "maria"]);
    const own = createQueryConsole("pg", "pg");
    const before = Object.keys(files);
    const saving = saveWindowAsSpace("Tarde");
    enterSpace("maria", ["maria"]);
    await saving;

    expect(get(windowSpace)).toBe("maria");
    expect(get(queryConsoles).consoles.find((item) => item.id === own)?.profileId).toBe("pg");
    expect(Object.keys(files)).toEqual(before);
  });
});

describe("homeOf", () => {
  const profiles = [{ id: "dev" }, { id: "prod" }] as never;
  const space = { version: 1, id: "team", name: "Equipo", connections: ["dev"], lastOpenedAt: 0 } as const;

  it("no abre la conexion de la consola activa si ya no esta en el espacio", () => {
    expect(homeOf({ ...space, connections: ["dev"] }, profiles, "prod")?.id).toBe("dev");
    expect(homeOf({ ...space, connections: ["dev", "prod"] }, profiles, "prod")?.id).toBe("prod");
    expect(homeOf({ ...space, connections: [] }, profiles, "prod")).toBeUndefined();
  });
});
