import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { blogDocx, blogHtmlDocument } from "./blog-export";

const BODY = [
  "## Por qué tostamos",
  "",
  "Un café **intenso** y *suave* con [receta](https://cafe.test) y [truco](javascript:alert(1)).",
  "",
  "- Origen",
  "- Tueste",
  "",
  "1. Moler",
  "2. Filtrar",
  "",
  "> Siempre fresco",
  "",
  "<script>alert(1)</script>",
].join("\n");

describe("exportes de blog", () => {
  it("arma un HTML completo con el Markdown renderizado y sin HTML crudo", () => {
    const html = blogHtmlDocument("Café <bueno>", BODY);
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain("<title>Café &#60;bueno&#62;</title>");
    expect(html).toContain("<h2>Por qué tostamos</h2>");
    expect(html).toContain("<strong>intenso</strong>");
    expect(html).toContain("<li>Origen</li>");
    expect(html).not.toContain("<script>");
  });

  it("genera un DOCX válido con el texto del artículo", async () => {
    const bytes = await blogDocx("Café de especialidad", BODY);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    const files = unzipSync(bytes);
    const xml = strFromU8(files["word/document.xml"]!);
    const rels = strFromU8(files["word/_rels/document.xml.rels"]!);
    expect(xml).toContain("Café de especialidad");
    expect(xml).toContain("Por qué tostamos");
    expect(xml).toContain("intenso");
    expect(xml).toContain("2. ");
    expect(rels).toContain("https://cafe.test");
    expect(xml + rels).not.toContain("javascript:");
  });
});
