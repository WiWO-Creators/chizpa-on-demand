/**
 * Rutas del calendario SEO: el plan propone ideas con IA y «escribir» encola
 * la redacción del blog de una idea en la cola de texto.
 */
import { generateSeoIdeas } from "@chizpa/ai";
import { release, reserve } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import { assetJobId } from "@chizpa/jobs";
import { failArticleWriting, getSeoPlan, savePlanIdeas, seoPlanSlots, startArticleWriting } from "@chizpa/publishing";
import { AppError, SEO_ARTICLE_FORMATS, type SeoArticleFormat, seoPlanSchema } from "@chizpa/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { loadBrandContext } from "./agent/prompt";
import type { AgentDeps } from "./deps";
import { hitRateLimit } from "./rate-limit";
import { brandParams, routeParams } from "./route-params";

const { creativeAssets } = schema;

const articleParams = brandParams.extend({ articleId: z.uuid() });
const PLANS_PER_MINUTE = 3;
const WRITES_PER_MINUTE = 10;
/** Operación de créditos de un artículo de blog. */
const BLOG_OPERATION = "blog_article";

/** Cómo se describe cada enfoque en el pedido de redacción. */
const FORMAT_BRIEF: Record<SeoArticleFormat, string> = {
  listicle: "lista numerada",
  how_to: "guía paso a paso",
  comparison: "comparación entre opciones",
  best_of: "recopilación de los mejores",
  case_study: "caso de estudio",
  beginner: "explicación para principiantes",
  faq: "preguntas frecuentes",
  alternatives: "alternativas a una opción conocida",
};

/**
 * Pedido de redacción a partir de la idea.
 * @param article Tema, keyword y enfoque.
 */
function writingRequest(article: { topic: string; keyword: string | null; format: string | null }): string {
  const format = (SEO_ARTICLE_FORMATS as readonly string[]).includes(article.format ?? "") ? FORMAT_BRIEF[article.format as SeoArticleFormat] : null;
  return [`Artículo SEO: ${article.topic}.`, article.keyword ? `Keyword objetivo: ${article.keyword}.` : "", format ? `Enfoque: ${format}.` : ""].filter(Boolean).join(" ");
}

/** Quién pide la redacción y a qué equipo se le cobra. */
export interface ArticleWritingTarget {
  brandId: string;
  teamId: string;
  userId: string;
  articleId: string;
}

/** Motivo visible cuando la redacción no llega a encolarse. */
const startFailure = (error: unknown) =>
  error instanceof AppError && error.code === "CREDITS_INSUFFICIENT" ? "No hay créditos suficientes para escribir el artículo." : "No se pudo empezar a escribir el artículo.";

/**
 * Pasa la idea a `writing`, crea el blog en la Library, reserva los créditos
 * y encola la redacción. Si algo falla, deshace el blog y deja el motivo en la idea.
 * @param deps Dependencias.
 * @param target Marca, equipo, usuario e idea.
 * @returns Artículo y blog creados.
 * @throws AppError CONFLICT si la idea ya se escribe; el error original si no se pudo encolar.
 */
export async function enqueueArticleWriting(deps: AgentDeps, target: ArticleWritingTarget): Promise<{ articleId: string; assetId: string }> {
  const { brandId, teamId, userId } = target;
  const { article } = await startArticleWriting(deps.db, brandId, target.articleId);
  const prompt = writingRequest(article);
  const [asset] = await deps.db
    .insert(creativeAssets)
    .values({ brandId, teamId, createdBy: userId, assetType: "blog", title: article.topic, prompt })
    .returning({ id: creativeAssets.id });
  try {
    const reservation = await reserve(deps.db, { teamId, operation: BLOG_OPERATION, ref: `asset:${asset!.id}`, userId });
    const job = { assetId: asset!.id, reservationId: reservation.id, teamId, brandId, threadId: null, itemId: null, kind: "blog" as const, request: prompt, seoArticleId: article.id };
    await deps.queues.text.add("generate", job, { jobId: assetJobId(asset!.id) }).catch(async (error: unknown) => {
      await release(deps.db, reservation.id);
      throw error;
    });
  } catch (error) {
    await deps.db.delete(creativeAssets).where(eq(creativeAssets.id, asset!.id));
    await failArticleWriting(deps.db, article.id, startFailure(error));
    throw error;
  }
  return { articleId: article.id, assetId: asset!.id };
}

/**
 * Registra las rutas dentro del scope `/v1` ya autenticado.
 * @param v1 Scope de Fastify.
 * @param deps Dependencias.
 */
export function registerSeoRoutes(v1: FastifyInstance, deps: AgentDeps): void {
  v1.post("/brands/:brandId/seo/plan", async (request) => {
    const { brandId } = routeParams(request, brandParams);
    const { postsPerWeek } = seoPlanSchema.parse(request.body);
    await hitRateLimit(deps.redis, `seo-plan:${request.claims.sub}`, PLANS_PER_MINUTE, 60);
    const brand = await loadBrandContext(deps.db, brandId);
    const slots = seoPlanSlots(brand.timezone, postsPerWeek);
    const previous = await getSeoPlan(deps.db, brandId);
    const ideas = await generateSeoIdeas(deps.ai, { name: brand.name, language: brand.language, summary: brand.dnaSummary }, slots.length, SEO_ARTICLE_FORMATS, previous?.topics ?? []);
    const created = await savePlanIdeas(deps.db, brandId, postsPerWeek, ideas, slots);
    return { postsPerWeek, created: created.length };
  });

  v1.post("/brands/:brandId/seo/articles/:articleId/write", async (request, reply) => {
    const { brandId, articleId } = routeParams(request, articleParams);
    await hitRateLimit(deps.redis, `seo-write:${request.claims.sub}`, WRITES_PER_MINUTE, 60);
    const started = await enqueueArticleWriting(deps, { brandId, teamId: request.claims.teamId, userId: request.claims.sub, articleId });
    return reply.code(202).send({ ...started, status: "writing" });
  });
}
