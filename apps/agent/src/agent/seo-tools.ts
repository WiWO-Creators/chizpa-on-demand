/**
 * Herramientas SEO del agente para operar el calendario: leer el contexto del
 * blog, programar un artículo ya escrito y cancelar su programación. Nada
 * publica por sí mismo: programar reutiliza la misma aprobación que la API.
 */
import {
  approveArticle,
  cancelArticle,
  getSeoAutomations,
  getSeoConnection,
  getSeoPlan,
  listArticlesInRange,
  publicSeoConnection,
  rescheduleArticle,
} from "@chizpa/publishing";
import { isSchedulable } from "@chizpa/shared";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { domainResult, type TurnContext } from "./tools";

/** Ventana de artículos próximos que devuelve `get_seo_context`. */
const UPCOMING_DAYS = 30;
const UPCOMING_LIMIT = 20;
const DAY_MS = 86_400_000;

/**
 * Tools del calendario SEO.
 * @param ctx Contexto del turno.
 */
export function seoTools(ctx: TurnContext): ToolSet {
  const { db } = ctx.deps;
  const brandId = ctx.brand.id;
  return {
    get_seo_context: tool({
      description:
        "Estado del SEO de la marca: blog conectado, plan de ideas y automatizaciones, y los artículos de los próximos 30 días. Úsalo antes de programar o proponer fechas.",
      inputSchema: z.object({}),
      execute: async () => {
        const now = new Date();
        const [connection, automations, plan, upcoming] = await Promise.all([
          getSeoConnection(db, brandId),
          getSeoAutomations(db, brandId),
          getSeoPlan(db, brandId),
          listArticlesInRange(db, brandId, now, new Date(now.getTime() + UPCOMING_DAYS * DAY_MS)),
        ]);
        const blog = connection ? publicSeoConnection(connection) : null;
        return {
          language: ctx.brand.language,
          timezone: ctx.brand.timezone,
          blog: blog && { provider: blog.provider, target: blog.target, needsBlog: blog.needsBlog, lastError: blog.lastError },
          automations,
          plannedTopics: plan?.topics ?? [],
          upcoming: upcoming.slice(0, UPCOMING_LIMIT).map(({ article, blog: written }) => ({
            id: article.id,
            status: article.status,
            scheduledAt: article.scheduledAt?.toISOString(),
            title: written?.title ?? article.topic,
          })),
        };
      },
    }),
    schedule_seo_article: tool({
      description:
        "Programa un artículo SEO ya escrito para que se publique en su fecha (requiere blog conectado). Con `scheduledAt` (ISO 8601 con offset, futura) cambia antes la fecha. Confirma con el usuario la fecha antes de usarlo.",
      inputSchema: z.object({ articleId: z.uuid(), scheduledAt: z.iso.datetime({ offset: true }).optional() }),
      execute: async ({ articleId, scheduledAt }) => {
        if (scheduledAt && !isSchedulable(scheduledAt)) return { status: "invalid_date", message: "La fecha debe ser futura." };
        return domainResult(async () => {
          if (scheduledAt) await rescheduleArticle(db, brandId, articleId, scheduledAt);
          const { article } = await approveArticle(db, brandId, articleId);
          return { status: "scheduled", articleId: article.id, scheduledAt: article.scheduledAt?.toISOString() };
        });
      },
    }),
    cancel_seo_article: tool({
      description: "Cancela la programación de un artículo SEO y lo devuelve a borrador; el contenido se conserva. Solo aplica a artículos programados.",
      inputSchema: z.object({ articleId: z.uuid() }),
      execute: ({ articleId }) =>
        domainResult(async () => {
          const { article } = await cancelArticle(db, brandId, articleId);
          return { status: "canceled", articleId: article.id, reviewStatus: article.status };
        }),
    }),
  };
}
