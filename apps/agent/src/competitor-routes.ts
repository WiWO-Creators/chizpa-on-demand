/**
 * Rutas de anuncios de la competencia: buscar anunciantes en la biblioteca de
 * Meta, seguirlos y releer sus anuncios (la lectura se encola en el worker).
 */
import { ADVERTISER_SEARCH_LIMIT } from "@chizpa/integrations";
import { type CompetitorRow, failCompetitorScrape, saveAdvertisers, startCompetitorScrape } from "@chizpa/publishing";
import { advertiserSearchSchema, saveAdvertisersSchema } from "@chizpa/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AgentDeps } from "./deps";
import { hitRateLimit } from "./rate-limit";
import { brandParams, routeParams } from "./route-params";

const competitorParams = brandParams.extend({ competitorId: z.uuid() });
const SEARCHES_PER_MINUTE = 20;
const SAVES_PER_MINUTE = 6;
const REFRESHES_PER_MINUTE = 10;
/** Tiempo máximo de una búsqueda en la biblioteca. */
const SEARCH_TIMEOUT_MS = 15_000;

/**
 * Encola la lectura de anuncios de cada competidor. Si no se puede encolar,
 * la lectura queda fallida para que el usuario pueda reintentar.
 * @param deps Dependencias.
 * @param competitors Competidores ya en `running`.
 */
async function enqueueScrapes(deps: AgentDeps, competitors: CompetitorRow[]): Promise<void> {
  for (const competitor of competitors) {
    await deps.queues.ads.add("competitors", { kind: "competitors", brandId: competitor.brandId, competitorId: competitor.id }).catch(async (error: unknown) => {
      deps.log.warn({ err: error, competitorId: competitor.id }, "no se pudo encolar la lectura de anuncios");
      await failCompetitorScrape(deps.db, competitor.id, "No se pudo empezar a leer los anuncios.");
    });
  }
}

/**
 * Registra las rutas dentro del scope `/v1` ya autenticado.
 * @param v1 Scope de Fastify.
 * @param deps Dependencias.
 */
export function registerCompetitorRoutes(v1: FastifyInstance, deps: AgentDeps): void {
  v1.get("/brands/:brandId/competitors/search", async (request) => {
    routeParams(request, brandParams);
    const { q } = advertiserSearchSchema.parse(request.query);
    await hitRateLimit(deps.redis, `competitor-search:${request.claims.sub}`, SEARCHES_PER_MINUTE, 60);
    const advertisers = await deps.adLibrary.searchAdvertisers(q, AbortSignal.timeout(SEARCH_TIMEOUT_MS));
    return { advertisers: advertisers.slice(0, ADVERTISER_SEARCH_LIMIT) };
  });

  v1.post("/brands/:brandId/competitors/advertisers", async (request, reply) => {
    const { brandId } = routeParams(request, brandParams);
    const { advertisers } = saveAdvertisersSchema.parse(request.body);
    await hitRateLimit(deps.redis, `competitor-save:${request.claims.sub}`, SAVES_PER_MINUTE, 60);
    const saved = await saveAdvertisers(deps.db, brandId, advertisers);
    await enqueueScrapes(deps, saved);
    return reply.code(202).send({ competitors: saved.map((row) => ({ id: row.id, name: row.name, adsScrapeStatus: row.adsScrapeStatus })) });
  });

  v1.post("/brands/:brandId/competitors/:competitorId/refresh", async (request, reply) => {
    const { brandId, competitorId } = routeParams(request, competitorParams);
    await hitRateLimit(deps.redis, `competitor-refresh:${request.claims.sub}`, REFRESHES_PER_MINUTE, 60);
    const competitor = await startCompetitorScrape(deps.db, brandId, competitorId);
    await enqueueScrapes(deps, [competitor]);
    return reply.code(202).send({ id: competitor.id, adsScrapeStatus: competitor.adsScrapeStatus });
  });
}
