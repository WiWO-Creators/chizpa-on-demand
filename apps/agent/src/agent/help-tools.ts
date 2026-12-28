/**
 * Herramientas del centro de ayuda: buscan y leen los artículos de `/ayuda`
 * para responder dudas de uso de Chizpa. No usan créditos ni tocan la base.
 */
import { HELP_SEARCH_DEFAULT_LIMIT, HELP_SEARCH_MAX_LIMIT, getHelpArticle, helpArticlePath, searchHelp } from "@chizpa/shared/help";
import { tool, type ToolSet } from "ai";
import { z } from "zod";

/** Tools `search_documentation` y `get_doc_page`. */
export function helpTools(): ToolSet {
  return {
    search_documentation: tool({
      description:
        "Busca en el centro de ayuda de Chizpa cómo usar la plataforma (créditos, conexiones, SEO, Library, redes, Ads, equipo). Devuelve artículos con un fragmento y su enlace.",
      inputSchema: z.object({
        query: z.string().trim().min(2).max(200),
        limit: z.number().int().min(1).max(HELP_SEARCH_MAX_LIMIT).default(HELP_SEARCH_DEFAULT_LIMIT),
      }),
      execute: async ({ query, limit }) => {
        const results = searchHelp(query, limit).map(({ slug, title, url, snippet }) => ({ slug, title, url, snippet }));
        return results.length > 0 ? { results } : { results, hint: "Sin coincidencias: prueba con otras palabras o sugiere Contactar soporte." };
      },
    }),
    get_doc_page: tool({
      description: "Lee un artículo completo del centro de ayuda por su slug (obtenido con search_documentation).",
      inputSchema: z.object({ slug: z.string().trim().min(1).max(100) }),
      execute: async ({ slug }) => {
        const article = getHelpArticle(slug);
        if (!article) return { error: "NOT_FOUND", message: "No existe un artículo con ese slug." };
        return { slug: article.slug, title: article.title, url: helpArticlePath(article.slug), content: article.body };
      },
    }),
  };
}
