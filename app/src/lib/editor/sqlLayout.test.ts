import { describe, expect, it } from "vitest";
import { ENGINES } from "../engines";
import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import { formatSqlBlock, formatSqlText, tryFormatSqlBlock } from "./formatter";
import { uppercaseOperators } from "./sqlLayout";

type EngineName = "mysql" | "postgres";
const format = (sql: string, width = 80, align = true, engine: EngineName = "mysql") => formatSqlBlock(sql, ENGINES[engine], width, align);
const lines = (...text: string[]) => text.join("\n");

const REPORT =
  "select c.id, c.nombre, count(p.id) as compras, sum(p.total) as total_comprado, coalesce(c.telefono, c.celular, c.correo, 'sin contacto') as contacto, " +
  "case when sum(p.total) > 1000 then 'preferente' else 'nuevo' end as categoria from clientes c left join pedidos p on p.cliente_id = c.id and p.estado <> 'anulado' " +
  "inner join ciudades ci on ci.id = c.ciudad_id where c.activo = 1 and (c.correo like '%@example.com' or c.telefono is not null) " +
  "and p.creado_en between '2026-01-01' and '2026-12-31' and c.id in (select cliente_id from suscripciones where vence > now()) " +
  "group by c.id, c.nombre having count(p.id) > 2 order by total_comprado desc, c.nombre limit 50 offset 10;";

const CORPUS: [EngineName, string][] = [
  ["mysql", REPORT],
  ["postgres", "with v as (select id, row_number() over (partition by cliente_id order by creado_en desc) as orden from pedidos), w as (select 1) select * from v where orden = 1 and id > 2 union all select * from w"],
  ["mysql", "update pedidos p join clientes c on c.id = p.cliente_id set p.estado = 'cerrado', p.total = round(p.total * 1.12, 2) where c.activo = 0 and p.estado = 'nuevo'"],
  ["mysql", "insert into pedidos (cliente_id, estado, total) values (1, 'nuevo', 25.50), (2, 'nuevo', -9) on duplicate key update total = values(total), estado = 'x'"],
  ["postgres", "insert into clientes (id, email) values (1, 'a@example.com') on conflict (email) do update set email = excluded.email, visto = now() returning id, email"],
  ["mysql", "create table pagos (id int not null auto_increment primary key, monto decimal(10, 2) not null default 0, creado_en datetime default current_timestamp on update current_timestamp, constraint fk foreign key (id) references pedidos (id) on delete cascade) engine=InnoDB default charset=utf8mb4"],
  ["mysql", "select a, -- el a\n b, /* dos */ c as x\n-- antes del from\nfrom t -- la tabla\nwhere a = 1 -- uno\n and b = 2\n-- limite\nlimit 5"],
  ["mysql", "select /*+ MAX_EXECUTION_TIME(1000) */ a from t where a = 'x  (  y' and b = \"it's\" # fin"],
  ["mysql", "create view v as select a.id, b.x from a, b where a.id = b.id and a.z in (1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20)"],
  ["mysql", "delete from pedidos where creado_en < now() - interval 30 day and not exists (select 1 from archivo a where a.id = pedidos.id)"],
  ["postgres", "select data->>'a' as a, x::text as b, arr[1] as c, extract(year from f) as y from t where data @> '{\"a\": 1}' and x is distinct from 3 and y = $$a  'b$$ for update"],
  ["mysql", "(select id, nombre from a) union (select id, nombre from b) order by id"],
  ["mysql", "alter table clientes add column edad int not null default 0, add index idx_edad (edad), drop column viejo"],
  ["mysql", "grant select, insert on tienda.* to usuario_de_reportes"],
  ["mysql", "select * from t where a = :from and b between :desde and :hasta and c in (:x, :y)"],
  ["mysql", "select 'uno\n  is null\ndos' as texto, otra_columna from tabla where x is null"],
];

describe("formato en bloque por clausula", () => {
  it("el informe completo, a 80", async () => {
    expect(await format(REPORT)).toBe(lines(
      "SELECT",
      "  c.id,",
      "  c.nombre,",
      "  COUNT(p.id)  AS compras,",
      "  SUM(p.total) AS total_comprado,",
      "  COALESCE(c.telefono, c.celular, c.correo, 'sin contacto') AS contacto,",
      "  CASE",
      "    WHEN SUM(p.total) > 1000 THEN 'preferente'",
      "    ELSE 'nuevo'",
      "  END AS categoria",
      "FROM",
      "  clientes c",
      "  LEFT JOIN pedidos p",
      "    ON p.cliente_id = c.id",
      "    AND p.estado <> 'anulado'",
      "  INNER JOIN ciudades ci ON ci.id = c.ciudad_id",
      "WHERE",
      "  c.activo = 1",
      "  AND (c.correo LIKE '%@example.com' OR c.telefono IS NOT NULL)",
      "  AND p.creado_en BETWEEN '2026-01-01' AND '2026-12-31'",
      "  AND c.id IN (",
      "    SELECT cliente_id",
      "    FROM suscripciones",
      "    WHERE vence > NOW()",
      "  )",
      "GROUP BY c.id, c.nombre",
      "HAVING COUNT(p.id) > 2",
      "ORDER BY total_comprado DESC, c.nombre",
      "LIMIT 50 OFFSET 10;",
    ));
  });

  it("en un ancho de pantalla angosta se abre solo lo que no cabe", async () => {
    const out = await format(REPORT, 48);
    expect(out).toContain("  COALESCE(\n    c.telefono,\n    c.celular,\n    c.correo,\n    'sin contacto'\n  ) AS contacto,");
    expect(out).toContain("  AND (\n    c.correo LIKE '%@example.com'\n    OR c.telefono IS NOT NULL\n  )");
    expect(out).toContain("GROUP BY c.id, c.nombre\n");
  });

  it("CREATE TABLE en columnas", async () => {
    expect(await format("create table pagos (id int not null auto_increment, monto decimal(10, 2) default 0, primary key (id)) engine=InnoDB")).toBe(lines(
      "CREATE TABLE pagos (",
      "  id    INT            NOT NULL AUTO_INCREMENT,",
      "  monto DECIMAL(10, 2) DEFAULT 0,",
      "  PRIMARY KEY (id)",
      ") ENGINE = InnoDB",
    ));
  });

  it("WITH, ventana y UNION", async () => {
    const out = await format(CORPUS[1][1], 60, true, "postgres");
    expect(out.startsWith("WITH v AS (\n  SELECT\n    id,\n")).toBe(true);
    expect(out).toContain("    ROW_NUMBER() OVER (\n      PARTITION BY cliente_id\n      ORDER BY creado_en DESC\n    ) AS orden\n");
    expect(out).toContain("),\nw AS (\n");
    expect(out).toContain("\nUNION ALL\nSELECT *");
  });

  it("una funcion propia se escribe pegada a su parentesis; una tabla no", async () => {
    expect(await format("select mi_funcion (a), tienda.otra (b) from t where a in (1)")).toBe("SELECT mi_funcion(a), tienda.otra(b) FROM t WHERE a IN (1)");
    expect(await format("insert into pedidos (id) values (1)")).toBe("INSERT INTO pedidos (id) VALUES (1)");
    expect(await format("with v (a) as (select 1) select a from v")).toBe("WITH v (a) AS (SELECT 1) SELECT a FROM v");
  });

  it("los comentarios quedan donde estaban", async () => {
    expect(await format(CORPUS[6][1])).toBe(lines(
      "SELECT", "  a, -- el a", "  b,", "  /* dos */", "  c AS x", "-- antes del from", "FROM", "  t -- la tabla",
      "WHERE", "  a = 1 -- uno", "  AND b = 2", "-- limite", "LIMIT 5",
    ));
  });

  it("los AS: sin alinear quedan pegados, y una expresion larga no mueve al resto", async () => {
    const sql = "select sum(f.total - f.pagado) as saldo, count(*) as facturas, min(date_add(f.fecha_de_emision, interval f.plazo day)) as limite, f.id from facturas f";
    const out = await format(sql);
    expect(out).toContain("  SUM(f.total - f.pagado) AS saldo,\n  COUNT(*)                AS facturas,\n");
    expect(out).toMatch(/\) AS limite/);
    expect(await format(sql, 80, false)).toContain("  COUNT(*) AS facturas,");
    expect(await format(await format(out, 80, false))).toBe(out);
  });

  it("dice donde se trabo el parser en vez de fallar callado", async () => {
    expect(await tryFormatSqlBlock("SELECT a\nFROM t\nHAVING x BETWEEN :di\nORDER BY a", ENGINES.mysql, 60)).toEqual({ ok: false, token: "ORDER BY", line: 4 });
  });

  it("el cuerpo de una rutina no se parte en clausulas", async () => {
    const out = await format("create procedure p() begin select a from t where a is null; end");
    expect(out.replace(/\s+/g, " ").toLowerCase()).toContain("begin select a from t where a is null; end");
  });
});

// Lo que tiene que valer para cualquier consulta y cualquier ancho.
describe("propiedades del formato", () => {
  const bare = (text: string) => text.replace(/\s+/g, "").toLowerCase();

  it.each(CORPUS.map(([engine, sql], index) => [index, engine, sql] as const))("consulta %i (%s)", async (_index, engine, sql) => {
    for (const width of [20, 36, 48, 60, 80, 120, 200]) {
      const out = await format(sql, width, true, engine);
      expect(bare(out), `contenido a ${width}`).toBe(bare(sql));
      expect(await format(out, width, true, engine), `repetir a ${width}`).toBe(out);
      if (width < 48) continue;
      for (const line of out.split("\n")) {
        // Un texto, un comentario o un nombre no se pueden partir.
        if (line.length > width) expect(line.trim(), `ancho ${width}`).toMatch(/--|\/\*|'/);
      }
    }
  });

  it("la sangria elegida cuenta en el ancho", async () => {
    const wide = (text: string, tab: number) => Math.max(...text.split("\n").map((line) => line.replace(/\t/g, " ".repeat(tab)).length));
    for (const style of ["spaces", "tabs"] as const) {
      for (const size of [2, 4, 8] as const) {
        const out = await formatSqlBlock(REPORT, ENGINES.mysql, 60, true, style, size);
        expect(wide(out, size), `${style} ${size}`).toBeLessThanOrEqual(60);
        expect(out).toContain(style === "tabs" ? "\n\tc.id," : `\n${" ".repeat(size)}c.id,`);
      }
    }
  });
});

describe("mayusculas que sql-formatter no pone", () => {
  it("operadores, valores por defecto e intervalos", () => {
    expect(uppercaseOperators("a is not null and b like 'is null' and c < x - interval 30 day", STANDARD_LEXICAL)).toBe(
      "a IS NOT NULL and b LIKE 'is null' and c < x - INTERVAL 30 DAY",
    );
  });

  it("no toca nombres calificados, funciones, comentarios ni textos de varias lineas", () => {
    for (const text of ["SELECT t.like, mod(a, 2), x -- is null\nFROM t", "SELECT 'a\nis null'", "SELECT engine, day FROM t WHERE engine = 1", "SELECT :default"]) {
      expect(uppercaseOperators(text, STANDARD_LEXICAL)).toBe(text);
    }
  });
});

describe("formatSqlText: varias consultas", () => {
  it("formatea las validas y deja igual la que tiene error, diciendo su linea", async () => {
    const sql = "select a from t where x=1;\nselect b from u where between;\nselect c from v where y=2;";
    const result = await formatSqlText(sql, ENGINES.mysql, 60);
    expect(result.formatted).toBe(2);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].line).toBe(2);
    expect(result.text).toContain("SELECT a FROM t WHERE x = 1;");
    expect(result.text).toContain("select b from u where between;");
    expect(result.text).toContain("SELECT c FROM v WHERE y = 2;");
    expect(result.text.split("\n\n")).toHaveLength(3);
  });

  it("la linea del error cuenta desde el principio del texto pedido", async () => {
    const sql = "select 1;\n\nselect a\nfrom t\nhaving x between :a\norder by a;";
    expect((await formatSqlText(sql, ENGINES.mysql, 60)).failures).toEqual([{ line: 6, token: "ORDER BY" }]);
  });

  it("conserva un comentario entre consultas", async () => {
    const result = await formatSqlText("select 1;\n-- sigue la otra\nselect 2;", ENGINES.mysql, 60);
    expect(result.text).toContain("-- sigue la otra");
    expect(result.failures).toEqual([]);
  });

  it("todas con error: nada cambia", async () => {
    const sql = "select b from u where between;\nselect a from t having x between :a order by a;";
    const result = await formatSqlText(sql, ENGINES.mysql, 60);
    expect(result.formatted).toBe(0);
    expect(result.text).toBe(sql);
  });
});
