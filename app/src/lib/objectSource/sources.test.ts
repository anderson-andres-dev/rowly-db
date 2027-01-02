import { get } from "svelte/store";
import { beforeEach, describe, expect, it } from "vitest";
import {
  closeQueryConsole, hasUnappliedSource, isQueryConsoleDirty, isSqlConsole, openSourceConsole, queryConsoles, setSourceTab, updateQueryConsoleSql,
} from "$lib/stores/queryConsoles";
import { exitRequest, requestExit } from "$lib/stores/resultEdits";
import type { ObjectRef } from "$lib/types";

const total: ObjectRef = { kind: "function", schema: "shop", name: "total", arguments: "a integer", table: "" };
const tab = (id: string) => get(queryConsoles).consoles.find((item) => item.id === id)!;

beforeEach(() => {
  for (const item of get(queryConsoles).consoles) closeQueryConsole(item.profileId, item.id);
  exitRequest.set(null);
});

describe("pestaña de codigo", () => {
  it("se reutiliza la del mismo objeto; otra sobrecarga u otra conexion es otra", () => {
    const first = openSourceConsole("p", total, "p");
    expect(openSourceConsole("p", { ...total }, "p")).toBe(first);
    expect(openSourceConsole("p", { ...total, arguments: "a text" }, "p")).not.toBe(first);
    expect(openSourceConsole("p", total, "q")).not.toBe(first);
    expect(isSqlConsole(tab(first))).toBe(false);
  });

  it("salir con cambios sin aplicar pregunta", () => {
    const id = openSourceConsole("p", total, "p");
    setSourceTab(id, { sql: "CREATE one", savedSql: "CREATE one" });
    let left = 0;
    requestExit(() => (left += 1));
    expect(left).toBe(1);

    updateQueryConsoleSql(id, "CREATE two");
    expect(isQueryConsoleDirty(tab(id))).toBe(true);
    expect([hasUnappliedSource("p"), hasUnappliedSource("q")]).toEqual([true, false]);
    requestExit(() => (left += 1));
    expect(left).toBe(1);
    expect(get(exitRequest)).not.toBeNull();
  });
});
