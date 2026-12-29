import { describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";

const files: Record<string, unknown> = {};
vi.mock("$lib/backend", () => ({
  backendText: String,
  invoke: vi.fn(async (command: string, args: { space?: { id: string } }) => {
    if (command === "save_space" && args.space) files[args.space.id] = args.space;
    return command === "list_spaces" ? Object.values(files) : undefined;
  }),
}));

const { addConnection, connection, enterSpace, spaceConnections } = await import("./connection");
const { connectionProfiles } = await import("./connectionProfiles");
const { createQueryConsole, queryConsoles, setQueryConsoleTarget, targetOf, updateQueryConsoleSql } = await import("./queryConsoles");
const { requestedSpace, saveWindowAsSpace, spaces, windowSpace } = await import("./spaces");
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
});
