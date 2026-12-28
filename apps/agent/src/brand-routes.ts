/**
 * Rutas de marca que tocan la web externa: research del sitio (encola el job
 * del worker) e importación rápida de un producto desde su URL.
 */
import { importRemoteImage } from "@chizpa/brand/images";
import { schema } from "@chizpa/db";
import { researchJobId } from "@chizpa/jobs";
import { assertFetchableUrl, ScrapeError, scrapeProductPage } from "@chizpa/scrape";
import { AppError, productImportSchema } from "@chizpa/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AgentDeps } from "./deps";
import { hitRateLimit } from "./rate-limit";

const brandParams = z.object({ brandId: z.uuid() });
const researchSchema = z.object({ url: z.url().max(2_000).optional() });
const RESEARCH_PER_MINUTE = 6;
const IMPORTS_PER_MINUTE = 10;
/** Vida del candado de research: cubre el peor caso de reintentos del job. */
const RESEARCH_LOCK_SECONDS = 600;

/**
 * Marca de la ruta, comprobando que coincida con la del token.
 * @param request Petición con `claims`.
 * @throws AppError FORBIDDEN si el token es de otra marca.
 */
function routeBrand(request: FastifyRequest): string {
  const { brandId } = brandParams.parse(request.params);
  if (brandId !== request.claims.brandId) throw new AppError("FORBIDDEN", "El token es de otra marca.");
  return brandId;
}

/**
 * URL del sitio a analizar: la enviada (validada) o la guardada en la marca.
 * @param sent URL del cuerpo, si vino.
 * @param saved `websiteUrl` actual.
 * @throws AppError VALIDATION si no hay URL apta.
 */
function researchUrl(sent: string | undefined, saved: string | null): string {
  const raw = sent ?? saved;
  if (!raw) throw new AppError("VALIDATION", "La marca no tiene sitio web.");
  try {
    return assertFetchableUrl(raw).toString();
  } catch {
    throw new AppError("VALIDATION", "La URL no es un sitio público válido.");
  }
}

/**
 * Registra las rutas dentro del scope `/v1` ya autenticado.
 * @param v1 Scope de Fastify.
 * @param deps Dependencias.
 */
export function registerBrandRoutes(v1: FastifyInstance, deps: AgentDeps): void {
  v1.post("/brands/:brandId/research", async (request, reply) => {
    const brandId = routeBrand(request);
    const { url: sent } = researchSchema.parse(request.body ?? {});
    await hitRateLimit(deps.redis, `research:${request.claims.sub}`, RESEARCH_PER_MINUTE, 60);
    const [brand] = await deps.db.select().from(schema.brands).where(eq(schema.brands.id, brandId));
    if (!brand) throw new AppError("NOT_FOUND", "Marca inexistente.");
    const url = researchUrl(sent, brand.websiteUrl);

    // El candado evita duplicar jobs; si la base ya registra el cierre del research, se libera.
    const lockKey = `research-lock:${brandId}`;
    if (brand.researchStatus !== "running") await deps.redis.del(lockKey);
    const acquired = await deps.redis.set(lockKey, "1", "EX", RESEARCH_LOCK_SECONDS, "NX");
    if (!acquired) return reply.code(202).send({ status: "running" });
    await deps.db
      .update(schema.brands)
      .set({ websiteUrl: url, researchStatus: "running", researchError: null })
      .where(eq(schema.brands.id, brandId));
    await deps.queues.research.add("research", { brandId, url }, { jobId: researchJobId(brandId) });
    return reply.code(202).send({ status: "running" });
  });

  v1.post("/brands/:brandId/products/import", async (request) => {
    const brandId = routeBrand(request);
    const { url } = productImportSchema.parse(request.body);
    await hitRateLimit(deps.redis, `product-import:${request.claims.sub}`, IMPORTS_PER_MINUTE, 60);
    const product = await scrapeProductPage(deps.fetcher, url).catch((error: unknown) => {
      if (error instanceof ScrapeError) throw new AppError("VALIDATION", "No pudimos leer esa página.");
      throw error;
    });
    const target = { brandId, teamId: request.claims.teamId, userId: request.claims.sub, purpose: "product" as const };
    const image = product.imageUrl ? await importRemoteImage(deps, target, product.imageUrl) : null;
    const images = image ? [{ ref: image.uploadId, url: await deps.storage.url(image.key) }] : [];
    return { product: { title: product.title, description: product.description, price: product.price, currency: product.currency, url: product.url, images } };
  });
}
