// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { checkDrawing, drawingMarkup } from "./drawing";

const svg = (body: string, view = "0 0 400 200") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}">${body}</svg>`;
const problems = (body: string, view?: string) => checkDrawing(svg(body, view)).join("\n");
const text = (x: number, y: number, value: string, extra = "") => `<text x="${x}" y="${y}" font-size="14" fill="var(--text-primary)" ${extra}>${value}</text>`;

describe("dibujo del agente", () => {
  it("acepta formas, textos y animaciones con los colores de Rowly", () => {
    const body = `<style>.a{animation:in 300ms ease both}@keyframes in{from{opacity:0}to{opacity:1}}</style>
      <defs><linearGradient id="g"><stop offset="0" stop-color="var(--accent)"/></linearGradient></defs>
      <rect class="a" x="10" y="10" width="80" height="40" rx="8" fill="url(#g)" fill-opacity="0.18"/>
      <g transform="translate(100 0)">${text(10, 40, "Pides")}</g>`;
    expect(problems(body)).toBe("");
    expect(drawingMarkup(svg(body))).toMatchObject({ width: 400, height: 200 });
  });

  it.each([
    ["<script>alert(1)</script>", "<script>"],
    ["<foreignObject><p>x</p></foreignObject>", "<foreignObject>"],
    ['<image href="https://x.test/a.png"/>', "<image>"],
    ['<a href="https://x.test"><rect width="1" height="1"/></a>', "<a>"],
    ['<use href="#a"/>', "<use>"],
    ['<animate attributeName="x"/>', "<animate>"],
    ['<rect onclick="x()" width="1" height="1"/>', "onclick"],
    ['<rect style="fill:red" width="1" height="1"/>', "style"],
    ['<rect fill="red" width="1" height="1"/>', "color of the guide"],
    ['<rect fill="var(--otra)" width="1" height="1"/>', "color of the guide"],
    ['<rect fill="url(https://x.test#a)" width="1" height="1"/>', "color of the guide"],
    ['<rect clip-path="url(//x.test)" width="1" height="1"/>', "only url(#id)"],
    ["<style>@import 'https://x.test/a.css';</style>", "<style>"],
    ["<style>.a{background:url(x)}</style>", "<style>"],
    ["<style>*{opacity:0}</style>", "only .class"],
    ["<style>.a{position:fixed}</style>", "not allowed in <style>"],
    ["<style>.a{opacity:0}</style><style>.a{}} body{display:none}</style>", ""],
  ])("rechaza %s", (body, reason) => {
    expect(problems(body)).toContain(reason);
    expect(drawingMarkup(svg(body))).toBeNull();
  });

  it("avisa de textos cortados, encimados, chicos o sin contraste", () => {
    expect(problems(text(380, 40, "Demasiado largo"))).toContain("cut by the edge");
    expect(problems(text(10, 40, "Uno") + text(15, 44, "Dos"))).toContain("overlaps");
    expect(problems(`<text x="10" y="40" font-size="8" fill="var(--text-primary)">a</text>`)).toContain("under 11");
    expect(problems(`<text x="10" y="40" fill="var(--control-border)">a</text>`)).toContain("text must use");
    expect(problems(text(200, 40, "Centrado", 'text-anchor="middle"'))).toBe("");
  });

  it("exige un tamaño razonable", () => {
    expect(problems("", "0 0 4000 200")).toContain("viewBox");
    expect(checkDrawing("<p>hola</p>")).not.toEqual([]);
    expect(problems("<g/>".repeat(301))).toContain("over 300");
  });
});

it("no admite comentarios ni CDATA, que HTML lee de otra forma", () => {
  for (const hidden of ["<!-- nota -->", "<!--><style>*{color:red}</style><div>x</div>-->", "<style><![CDATA[ .a{fill:red} ]]></style>", "<g><?xml-stylesheet y?></g>"]) {
    expect(checkDrawing(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">${hidden}</svg>`)).toHaveLength(1);
  }
});
