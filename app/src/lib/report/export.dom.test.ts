// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { translate } from "$lib/i18n";
import { STANDARD_LEXICAL } from "$lib/sqlStatements";
import { drawLineChart } from "./chart";
import { htmlDocument, reportPage, type ExportContext } from "./export";
import { reportContent, rowsOf } from "./fixtures";
import { createSurfaces } from "./surfaces";
import { readDefinition } from "./validate";

const EVIL = `</b><script>alert(1)</script><img src=x onerror="alert(1)">'"`;
const context: ExportContext = { locale: "es", t: translate, connection: EVIL, icon: () => "<svg></svg>", chart: drawLineChart };

async function surfaceOf(kind: "report" | "explanation", content: object, truncated = false) {
  const surfaces = createSurfaces(
    {
      connect: () => ({
        count: async () => null,
        source: 1,
        read: async (sql) =>
          sql.includes("monthly")
            ? rowsOf(["month", "total"], ["2025-12", "90"], ["2026-01", "100"])
            : sql.includes("customers")
              ? rowsOf(["city"], ["Quito"])
              : { ...rowsOf(["name", "total"], [EVIL, "1954"], ["Luz", "5"], ["C", "4"], ["D", "3"], ["E", "2"], ["Oculta", "1"]), truncated, total: truncated ? 1240 : null },
      }),
      lexical: () => STANDARD_LEXICAL,
    },
    { open: () => "s1", close: () => {}, rename: () => {} },
    () => Date.UTC(2026, 0, 5),
  );
  return surfaces.create(readDefinition(kind, content, STANDARD_LEXICAL));
}

// Lo que un navegador leeria del archivo.
function read(html: string) {
  const page = new DOMParser().parseFromString(html, "text/html");
  const every = [...page.querySelectorAll("*")];
  return { page, every };
}

it("nada de lo exportado se ejecuta ni sale a la red", async () => {
  const content = { ...reportContent(), title: "Cobros </title><script>" };
  const html = htmlDocument(reportPage(await surfaceOf("report", content), context), "es");
  const { page, every } = read(html);
  expect(page.querySelectorAll("script, iframe, form, link, object, embed, a")).toHaveLength(0);
  expect(every.flatMap((element) => [...element.attributes]).filter((attribute) => attribute.name.startsWith("on"))).toEqual([]);
  for (const image of page.querySelectorAll("img")) expect(image.getAttribute("src")).toMatch(/^data:image\/svg\+xml,/);
  // El grafico se recorta con una pieza de su propio SVG: url(#...).
  expect(html).not.toMatch(/url\((?!%23)|@import|https?:\/\/(?!www\.w3\.org)/);
  expect(page.querySelector("meta[http-equiv]")!.getAttribute("content")).toContain("default-src 'none'");
  // El texto llega tal cual, como texto.
  expect(page.querySelector(".rank span")!.textContent).toBe(EVIL);
  expect(page.querySelector("footer")!.textContent).toContain(EVIL);
});

it("dice lo mismo que la pantalla: valores, periodo y lo que falta", async () => {
  const text = (html: string) => read(html).page.body.textContent!;
  const whole = text(reportPage(await surfaceOf("report", reportContent()), context).body);
  expect(whole).toContain("1.969");
  expect(whole).toContain("Enero 2026");
  // Seis filas caben: esconder una ocupa lo mismo.
  expect(whole).not.toContain("más");
  expect(whole).not.toContain("filas");
  const cut = text(reportPage(await surfaceOf("report", reportContent(), true), context).body);
  expect(cut.match(/6 de 1\.240 filas/g)).toHaveLength(2);
});

it("lleva el subtitulo y la conclusion arriba, y las notas al pie", async () => {
  const surface = await surfaceOf("report", { ...reportContent(), subtitle: "Lo cobrado por cliente", finding: "Ana paga casi todo.", notes: "Sin anuladas." });
  const { page } = read(reportPage(surface, context).body);
  expect(page.querySelector("header")!.textContent).toMatch(/Lo cobrado por cliente.*Ana paga casi todo\./);
  expect(page.querySelector("header")!.textContent).not.toContain("Sin anuladas.");
  expect(page.querySelector(".notes")!.textContent).toBe("Sin anuladas.");
});

it("un dibujo va como imagen, quieto y con los colores claros", async () => {
  for (const root of [`viewBox="0 0 400 200"`, `xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200"`]) {
  const svg = `<svg ${root}><style>.a{opacity:0}</style><rect class="a" x="10" y="10" width="80" height="40" fill="var(--accent)"/></svg>`;
  const surface = await surfaceOf("explanation", { title: "Idea", nodes: [{ id: "d", type: "drawing", label: "Dibujo", svg, alt: "Una caja", evidence: "simulated" }] });
  const { page } = read(reportPage(surface, context).body);
  const source = decodeURIComponent(page.querySelector("img")!.getAttribute("src")!);
  expect(source).not.toMatch(/<style|var\(/);
  expect(source).toMatch(/fill="#/);
  // Un SVG suelto sin espacio de nombres o con atributos repetidos no se ve.
  const tag = source.match(/^data:[^,]+,(<svg[^>]*>)/)![1];
  for (const name of ["xmlns", "width", "height", "viewBox"]) expect(tag.split(` ${name}="`)).toHaveLength(2);
  expect(page.querySelector(".note")!.textContent).toBe("Ejemplo simulado");
  }
});

it("un chart va como imagen SVG, en la reticula y con su ancho", async () => {
  const content = {
    ...reportContent(),
    nodes: [
      { id: "mix", type: "chart", kind: "donut", label: "Partes", dataset: "clients", fields: { category: "name", value: "total" }, width: "half" },
      { id: "rank", type: "chart", kind: "horizontalBar", label: "Ranking", dataset: "clients", fields: { category: "name", value: "total" }, width: "half" },
    ],
  };
  const { page } = read(reportPage(await surfaceOf("report", content), context).body);
  expect([...page.querySelectorAll(".grid section")].map((section) => section.getAttribute("style"))).toEqual(["grid-column:span 6", "grid-column:span 6"]);
  const whole = read(reportPage(await surfaceOf("report", { ...content, nodes: [reportContent().nodes[1]] }), context).body).page;
  expect(whole.querySelector(".grid section")!.getAttribute("style")).toBe("grid-column:span 12");
  for (const image of page.querySelectorAll("img")) {
    const svg = decodeURIComponent(image.getAttribute("src")!);
    expect(svg).toMatch(/^data:image\/svg\+xml,<svg/);
    expect(svg).not.toContain("<script");
    expect(image.getAttribute("alt")).toContain("1.954");
  }
  expect(page.querySelectorAll("img")).toHaveLength(2);
});
