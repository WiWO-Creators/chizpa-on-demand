import { HELP_ARTICLES, type HelpArticle } from "./articles";

export { HELP_ARTICLES, HELP_SECTIONS, type HelpArticle, type HelpSection } from "./articles";

/** Ruta pública de un artículo del centro de ayuda. */
export const helpArticlePath = (slug: string): string => `/ayuda/${slug}`;

export const HELP_SEARCH_DEFAULT_LIMIT = 5;
export const HELP_SEARCH_MAX_LIMIT = 10;
const SNIPPET_RADIUS = 80;
const MIN_TOKEN_LENGTH = 2;
const FIELD_WEIGHTS = { title: 3, summary: 2, body: 1 } as const;
/** Palabras demasiado frecuentes para distinguir artículos (ya normalizadas). */
const STOPWORDS = new Set([
  "al", "como", "con", "de", "del", "el", "en", "es", "la", "las", "lo", "los",
  "mi", "mis", "o", "para", "por", "que", "se", "su", "tu", "tus", "un", "una", "y",
]);

export interface HelpSearchResult {
  slug: string;
  title: string;
  summary: string;
  url: string;
  snippet: string;
  score: number;
}

/**
 * Normaliza texto para comparar: minúsculas, sin acentos ni marcas de Markdown.
 *
 * @param text Texto original.
 * @returns Texto normalizado, con la misma longitud de palabras.
 */
export function normalizeHelpText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

/**
 * Separa una consulta en términos únicos de al menos dos caracteres, sin
 * palabras vacías.
 *
 * @param query Consulta libre.
 * @returns Términos normalizados, sin duplicados.
 */
export function tokenizeHelpQuery(query: string): string[] {
  const tokens = normalizeHelpText(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= MIN_TOKEN_LENGTH && !STOPWORDS.has(token));
  return [...new Set(tokens)];
}

/** Cuenta los términos presentes en un campo, ponderados por su peso. */
function fieldScore(field: string, tokens: string[], weight: number): number {
  const normalized = normalizeHelpText(field);
  return tokens.filter((token) => normalized.includes(token)).length * weight;
}

/**
 * Extrae un fragmento del cuerpo alrededor del término más largo encontrado
 * (el más específico); sin coincidencias devuelve el inicio del cuerpo.
 */
function buildSnippet(body: string, tokens: string[]): string {
  const plain = body.replace(/[#*`>|]/g, "").replace(/\s+/g, " ").trim();
  const normalized = normalizeHelpText(plain);
  const anchor = [...tokens].sort((a, b) => b.length - a.length).find((token) => normalized.includes(token));
  const at = anchor ? normalized.indexOf(anchor) : 0;
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const end = Math.min(plain.length, at + SNIPPET_RADIUS * 2);
  return `${start > 0 ? "…" : ""}${plain.slice(start, end).trim()}${end < plain.length ? "…" : ""}`;
}

/** Puntaje de un artículo para los términos dados. */
function scoreArticle(article: HelpArticle, tokens: string[]): number {
  return (
    fieldScore(article.title, tokens, FIELD_WEIGHTS.title) +
    fieldScore(article.summary, tokens, FIELD_WEIGHTS.summary) +
    fieldScore(article.body, tokens, FIELD_WEIGHTS.body)
  );
}

/**
 * Busca artículos del centro de ayuda por coincidencia de términos sin acentos.
 * Pondera título, resumen y cuerpo, y ordena por puntaje y luego por orden de
 * publicación.
 *
 * @param query Consulta libre del usuario o del agente.
 * @param limit Máximo de resultados (se acota entre 1 y {@link HELP_SEARCH_MAX_LIMIT}).
 * @returns Resultados con fragmento y URL relativa; vacío si nada coincide.
 */
export function searchHelp(query: string, limit = HELP_SEARCH_DEFAULT_LIMIT): HelpSearchResult[] {
  const tokens = tokenizeHelpQuery(query);
  if (tokens.length === 0) return [];
  const max = Math.min(Math.max(Math.trunc(limit), 1), HELP_SEARCH_MAX_LIMIT);
  return HELP_ARTICLES.map((article) => ({ article, score: scoreArticle(article, tokens) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map(({ article, score }) => ({
      slug: article.slug,
      title: article.title,
      summary: article.summary,
      url: helpArticlePath(article.slug),
      snippet: buildSnippet(article.body, tokens),
      score,
    }));
}

/**
 * Devuelve un artículo por su slug.
 *
 * @param slug Identificador del artículo.
 * @returns El artículo, o `null` si no existe.
 */
export function getHelpArticle(slug: string): HelpArticle | null {
  return HELP_ARTICLES.find((article) => article.slug === slug) ?? null;
}
