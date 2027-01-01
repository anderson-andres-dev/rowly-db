import { expect, it } from "vitest";
import { mysql } from "$lib/engines/mysql";
import { postgres } from "$lib/engines/postgres";
import { readableView } from "./viewText";

const settings = { formatterLineWidth: 80, formatterAlignColumns: false, indentStyle: "spaces", indentSize: 2, autoUppercaseKeywords: true } as const;
const head = "CREATE ALGORITHM=UNDEFINED DEFINER=`app`@`%` SQL SECURITY DEFINER VIEW `activos` AS";
const body = "select `c`.`id` AS `id`,count(0) AS `n` from (`c` left join `p` on((`p`.`cid` = `c`.`id`))) where (`c`.`nota` <> 'a  b') group by `c`.`id`";
const words = (sql: string) => sql.replace(/\s+/g, "").toLowerCase();

it("una vista en una linea se lee por partes y dice lo mismo", async () => {
  const source = `${head} ${body} WITH CASCADED CHECK OPTION`;
  const text = await readableView(source, mysql, settings);
  const lines = text.split("\n");
  expect(lines[0]).toBe(head);
  expect(lines.at(-1)).toBe("WITH CASCADED CHECK OPTION");
  expect(lines.length).toBeGreaterThan(6);
  expect(text).toContain("'a  b'");
  expect(words(text)).toBe(words(source));
});

it("el sangrado propio del servidor se cambia por el del editor", async () => {
  const source = "CREATE MATERIALIZED VIEW public.v\nWITH (fillfactor=70) AS\nSELECT id,\n    nombre\n   FROM clientes\n  WHERE activo\nWITH NO DATA";
  const text = await readableView(source, postgres, settings);
  expect(text).toContain("\nSELECT id, nombre FROM clientes WHERE activo\nWITH NO DATA");
  expect(words(text)).toBe(words(source));
});

it("lo que no se reconoce queda igual", async () => {
  for (const source of ["CREATE VIEW v AS select 1", "CREATE OR REPLACE VIEW public.v AS\nselect (("])
    expect(await readableView(source, mysql, settings)).toBe(source);
});
