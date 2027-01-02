import { get } from "svelte/store";
import { expect, it } from "vitest";
import { forgetRecentObjects, recentObjects, rememberObject } from "./recentObjects";

it("lo ultimo va primero, sin repetirse, y se olvida con su conexion", () => {
  for (const key of ["a", "b", "a"]) rememberObject("p", key);
  expect(get(recentObjects).p).toEqual(["a", "b"]);
  for (let n = 0; n < 20; n++) rememberObject("p", `k${n}`);
  expect(get(recentObjects).p).toHaveLength(8);
  forgetRecentObjects("p");
  expect(get(recentObjects)).toEqual({});
});
