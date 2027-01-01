import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OBJECT_SHAPES, type ObjectKind } from "./objectShapes";

const css = readFileSync("src/lib/sqlEditorIcons.css", "utf8");

// Clase del autocompletado y objeto que dibuja.
const COMPLETIONS: [string, ObjectKind][] = [
  ["table", "table"],
  ["view", "view"],
  ["materializedView", "materializedView"],
  ["procedure", "procedure"],
  ["sequence", "sequence"],
  ["schema", "schema"],
  ["column", "column"],
  ["column-pk", "key"],
  ["column-fk", "foreignKey"],
  ["function", "function"],
];

describe("object icons in the completion list", () => {
  it.each(COMPLETIONS)("%s draws the same shape as the explorer", (name, kind) => {
    const rules = css.split("}").filter((rule) => rule.includes(`cm-completionIcon-${name}::after`) && rule.includes("mask-image"));
    expect(rules).toHaveLength(1);
    for (const path of Object.values(OBJECT_SHAPES[kind])) expect(rules[0].split(path)).toHaveLength(3);
  });
});
