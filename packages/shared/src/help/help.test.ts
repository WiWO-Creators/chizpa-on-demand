import { describe, expect, it } from "vitest";
import {
  HELP_ARTICLES,
  HELP_SEARCH_MAX_LIMIT,
  HELP_SECTIONS,
  getHelpArticle,
  searchHelp,
  tokenizeHelpQuery,
} from "./index";

describe("centro de ayuda", () => {
  it("tiene slugs únicos en formato URL y secciones válidas", () => {
    const slugs = HELP_ARTICLES.map((article) => article.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const article of HELP_ARTICLES) {
      expect(article.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(HELP_SECTIONS).toContain(article.section);
      expect(article.body.length).toBeGreaterThan(100);
    }
  });

  it("tokeniza sin acentos, sin duplicados y descarta términos de un carácter", () => {
    expect(tokenizeHelpQuery("¿Cómo CONECTO mi blog? blog a")).toEqual(["conecto", "blog"]);
    expect(tokenizeHelpQuery("  ¿? ")).toEqual([]);
  });

  it("encuentra el artículo por términos sin acentos y prioriza el título", () => {
    const [first] = searchHelp("creditos");
    expect(first?.slug).toBe("creditos-y-planes");
    expect(first?.url).toBe("/ayuda/creditos-y-planes");
    expect(searchHelp("shopify wordpress")[0]?.slug).toBe("conectar-blog");
  });

  it("arma un fragmento alrededor de la coincidencia", () => {
    const result = searchHelp("contraseña de aplicación").find((r) => r.slug === "conectar-blog");
    expect(result?.snippet).toMatch(/contraseña de aplicación/i);
    expect(result?.snippet).not.toMatch(/[*#`]/);
  });

  it("devuelve vacío sin términos o sin coincidencias y acota el límite", () => {
    expect(searchHelp("")).toEqual([]);
    expect(searchHelp("zzqxw")).toEqual([]);
    expect(searchHelp("de la")).toEqual([]);
    expect(searchHelp("marca", 0)).toHaveLength(1);
    expect(searchHelp("marca créditos chizpita", 100).length).toBeLessThanOrEqual(HELP_SEARCH_MAX_LIMIT);
  });

  it("obtiene un artículo por slug o null", () => {
    expect(getHelpArticle("calendario-seo")?.title).toMatch(/SEO/);
    expect(getHelpArticle("no-existe")).toBeNull();
  });
});
