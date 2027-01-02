import { expect, it } from "vitest";
import { leaves } from "./mosaic";
import { shiftTab, type TabGroups } from "./tabGroups";

const groups: TabGroups = {
  tree: { kind: "split", axis: "row", ratio: 0.5, first: { kind: "leaf", id: "g1" }, second: { kind: "leaf", id: "g2" } },
  member: { a: "g1", b: "g1", c: "g2" },
  selected: { g1: "b", g2: "c" },
  focus: "g1",
};
const keys = ["a", "b", "c"];

it("mueve la pestaña en su fila y, desde el borde, al grupo vecino", () => {
  expect(shiftTab(groups, "b", -1, keys)).toEqual({ group: "g1", from: 1, to: 0 });
  const moved = shiftTab(groups, "b", 1, keys) as TabGroups;
  expect(moved.member.b).toBe("g2");
  expect(moved.focus).toBe("g2");
  expect(leaves(moved.tree)).toEqual(["g1", "g2"]);
});

it("en el borde de la ventana no hay a donde", () => {
  expect(shiftTab(groups, "a", -1, keys)).toBeNull();
  expect(shiftTab(groups, "c", 1, keys)).toBeNull();
});
