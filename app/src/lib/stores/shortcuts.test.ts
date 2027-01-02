import { get } from "svelte/store";
import { expect, it } from "vitest";
import { resetAllShortcuts, setShortcutKeys, shortcuts } from "./shortcuts";

it("restablecer los atajos se puede deshacer", () => {
  const first = get(shortcuts)[0];
  setShortcutKeys(first.id, "Ctrl+Alt+Shift+F9");
  const own = get(shortcuts)[0].keys;
  expect(own).not.toEqual(first.keys);
  const undo = resetAllShortcuts();
  expect(get(shortcuts)[0].keys).toEqual(first.keys);
  undo();
  expect(get(shortcuts)[0].keys).toEqual(own);
  resetAllShortcuts();
});
