/** Generación de emails y artículos de blog. */
import { generateBlog, generateEmail, summarizeBrandDna, type BrandContext } from "@chizpa/ai";
import { schema } from "@chizpa/db";
import type { TextJob } from "@chizpa/jobs";
import { eq } from "drizzle-orm";
import type { WorkerDeps } from "../deps";
import { runGeneration } from "./generation";

const { blogAssets, brandDna, brands, creativeAssets, emailAssets } = schema;

/**
 * Contexto de marca para el prompt.
 * @param deps Dependencias.
 * @param brandId Marca.
 * @throws Error si la marca no existe.
 */
async function brandContext(deps: WorkerDeps, brandId: string): Promise<BrandContext> {
  const [row] = await deps.db
    .select({ name: brands.name, language: brands.contentLanguage, dna: brandDna })
    .from(brands)
    .leftJoin(brandDna, eq(brandDna.brandId, brands.id))
    .where(eq(brands.id, brandId));
  if (!row) throw new Error(`Marca inexistente: ${brandId}`);
  return { name: row.name, language: row.language, summary: summarizeBrandDna(row.dna) };
}

/**
 * Procesa un job de `generate.text`.
 * @param deps Dependencias.
 * @param job Datos del job.
 * @param signal Cancelación del worker.
 */
export async function processText(deps: WorkerDeps, job: TextJob, signal?: AbortSignal): Promise<void> {
  await runGeneration(deps, job, async (asset) => {
    const brand = await brandContext(deps, job.brandId);
    if (job.kind === "email") {
      const email = await generateEmail(deps.ai, brand, job.request, signal);
      await deps.db.transaction(async (tx) => {
        await tx.insert(emailAssets).values({ assetId: asset.id, ...email }).onConflictDoUpdate({ target: emailAssets.assetId, set: email });
        await tx.update(creativeAssets).set({ status: "ready", title: email.subject, mime: "text/html", error: null }).where(eq(creativeAssets.id, asset.id));
      });
      return { title: email.subject };
    }
    const blog = await generateBlog(deps.ai, brand, job.request, signal);
    await deps.db.transaction(async (tx) => {
      await tx.insert(blogAssets).values({ assetId: asset.id, ...blog }).onConflictDoUpdate({ target: blogAssets.assetId, set: blog });
      await tx.update(creativeAssets).set({ status: "ready", title: blog.title, mime: "text/markdown", error: null }).where(eq(creativeAssets.id, asset.id));
    });
    return { title: blog.title };
  });
}
