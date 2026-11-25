/**
 * Rutas de Meta Ads del agente: lanzar un borrador confirmado por el usuario,
 * refrescar métricas (ambas encolan en el worker) y regenerar textos con IA.
 */
import { AD_COPY_FIELDS, generateAdCopy } from "@chizpa/ai";
import { adLaunchJobId } from "@chizpa/jobs";
import { startAdLaunch, toAdDraftView } from "@chizpa/publishing";
import { AD_HEADLINE_MAX, AD_PRIMARY_TEXT_MAX, AppError } from "@chizpa/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { loadBrandContext } from "./agent/prompt";
import { assertManager, assertNotImpersonating } from "./auth";
import type { AgentDeps } from "./deps";
import { hitRateLimit } from "./rate-limit";
import { brandParams, routeParams } from "./route-params";

const draftParams = brandParams.extend({ draftId: z.uuid() });
const copySchema = z.object({
  field: z.enum(AD_COPY_FIELDS),
  current: z.string().max(AD_PRIMARY_TEXT_MAX).default(""),
  seed: z.number().int().min(0).max(50).default(0),
});
const LAUNCHES_PER_MINUTE = 5;
const SYNCS_PER_MINUTE = 4;
const COPIES_PER_MINUTE = 20;

/**
 * Registra las rutas dentro del scope `/v1` ya autenticado.
 * @param v1 Scope de Fastify.
 * @param deps Dependencias.
 */
export function registerAdsRoutes(v1: FastifyInstance, deps: AgentDeps): void {
  v1.post("/brands/:brandId/ads/drafts/:draftId/launch", async (request, reply) => {
    const { brandId, draftId } = routeParams(request, draftParams);
    assertManager(request.role);
    assertNotImpersonating(request.claims);
    await hitRateLimit(deps.redis, `ads-launch:${request.claims.sub}`, LAUNCHES_PER_MINUTE, 60);
    const draft = await startAdLaunch(deps.db, brandId, draftId);
    await deps.queues.ads.add("launch", { kind: "launch", brandId, draftId }, { jobId: adLaunchJobId(draft.id, draft.updatedAt) });
    return reply.code(202).send({ draft: toAdDraftView(draft) });
  });

  v1.post("/brands/:brandId/ads/copy", async (request) => {
    const { brandId } = routeParams(request, brandParams);
    const { field, current, seed } = copySchema.parse(request.body);
    await hitRateLimit(deps.redis, `ads-copy:${request.claims.sub}`, COPIES_PER_MINUTE, 60);
    const brand = await loadBrandContext(deps.db, brandId);
    const limit = field === "headline" ? AD_HEADLINE_MAX : AD_PRIMARY_TEXT_MAX;
    const text = await generateAdCopy(deps.ai, { name: brand.name, language: brand.language, summary: brand.dnaSummary }, field, { current, seed, limit });
    return { text };
  });

  v1.post("/brands/:brandId/ads/sync", async (request, reply) => {
    const { brandId } = routeParams(request, brandParams);
    await hitRateLimit(deps.redis, `ads-sync:${request.claims.sub}`, SYNCS_PER_MINUTE, 60);
    // Un job por marca y minuto: varios clics seguidos no duplican pedidos a Meta.
    const minute = Math.floor(Date.now() / 60_000);
    await deps.queues.ads.add("sync", { kind: "sync", brandId }, { jobId: `ads-sync-${brandId}-${minute}` });
    return reply.code(202).send({ status: "queued" });
  });
}
