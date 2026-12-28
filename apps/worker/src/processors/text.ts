/** Generación y traducción de emails y artículos de blog. */
import {
  type BrandContext,
  generateBlog,
  generateEmail,
  isTranslationLanguage,
  reviseEmail,
  summarizeBrandDna,
  translateBlog,
  translateEmail,
  type TranslationLanguage,
} from "@chizpa/ai";
import { schema } from "@chizpa/db";
import type { TextJob } from "@chizpa/jobs";
import { autoApproveDrafts, failArticleWriting, finishArticleWriting } from "@chizpa/publishing";
import { and, eq } from "drizzle-orm";
import type { WorkerDeps } from "../deps";
import { sanitizeEmailHtml } from "../sanitize-email";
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

type Translation = NonNullable<TextJob["translation"]>;

/**
 * Valida el idioma de destino.
 * @param language Código recibido.
 * @throws Error si no está soportado.
 */
function targetLanguage(language: string): TranslationLanguage {
  if (!isTranslationLanguage(language)) throw new Error(`Idioma no soportado: ${language}`);
  return language;
}

/**
 * Email de origen de la misma marca.
 * @param deps Dependencias.
 * @param brandId Marca del job.
 * @param assetId Asset del email.
 * @throws Error si el email no existe en la marca.
 */
async function sourceEmail(deps: WorkerDeps, brandId: string, assetId: string) {
  const [source] = await deps.db
    .select({ subject: emailAssets.subject, preheader: emailAssets.preheader, html: emailAssets.html })
    .from(emailAssets)
    .innerJoin(creativeAssets, eq(creativeAssets.id, emailAssets.assetId))
    .where(and(eq(emailAssets.assetId, assetId), eq(creativeAssets.brandId, brandId)));
  if (!source) throw new Error("El email de origen no está disponible.");
  return source;
}

/**
 * Email del job: traducción, revisión o generación desde el pedido.
 * @param deps Dependencias.
 * @param job Job de email.
 * @param signal Cancelación.
 * @throws Error si el email de origen no existe o falla el proveedor.
 */
async function emailForJob(deps: WorkerDeps, job: TextJob, signal?: AbortSignal) {
  if (job.translation) {
    const source = await sourceEmail(deps, job.brandId, job.translation.sourceAssetId);
    return translateEmail(deps.ai, source, targetLanguage(job.translation.language), signal);
  }
  const brand = await brandContext(deps, job.brandId);
  if (!job.revision) return generateEmail(deps.ai, brand, job.request, signal);
  const source = await sourceEmail(deps, job.brandId, job.revision.sourceAssetId);
  return reviseEmail(deps.ai, brand, source, job.revision.instructions, signal);
}

/**
 * Traduce un artículo de la misma marca.
 * @param deps Dependencias.
 * @param job Job (marca).
 * @param translation Origen e idioma.
 * @param signal Cancelación.
 * @throws Error si el artículo de origen no existe.
 */
async function translatedBlog(deps: WorkerDeps, job: TextJob, translation: Translation, signal?: AbortSignal) {
  const [source] = await deps.db
    .select({ title: blogAssets.title, metaTitle: blogAssets.metaTitle, metaDescription: blogAssets.metaDescription, slug: blogAssets.slug, bodyMd: blogAssets.bodyMd })
    .from(blogAssets)
    .innerJoin(creativeAssets, eq(creativeAssets.id, blogAssets.assetId))
    .where(and(eq(blogAssets.assetId, translation.sourceAssetId), eq(creativeAssets.brandId, job.brandId)));
  if (!source) throw new Error("El artículo de origen no está disponible.");
  const blog = { ...source, metaTitle: source.metaTitle ?? source.title.slice(0, 70), metaDescription: source.metaDescription ?? "", slug: source.slug ?? "articulo" };
  return translateBlog(deps.ai, blog, targetLanguage(translation.language), signal);
}

/**
 * Procesa un job de `generate.text`.
 * @param deps Dependencias.
 * @param job Datos del job.
 * @param signal Cancelación del worker.
 */
export async function processText(deps: WorkerDeps, job: TextJob, signal?: AbortSignal): Promise<void> {
  await runGeneration(deps, job, async (asset) => {
    if (job.kind === "email") {
      const generated = await emailForJob(deps, job, signal);
      const email = { ...generated, html: sanitizeEmailHtml(generated.html) };
      await deps.db.transaction(async (tx) => {
        await tx.insert(emailAssets).values({ assetId: asset.id, ...email }).onConflictDoUpdate({ target: emailAssets.assetId, set: email });
        await tx.update(creativeAssets).set({ status: "ready", title: email.subject, mime: "text/html", error: null }).where(eq(creativeAssets.id, asset.id));
      });
      return { title: email.subject };
    }
    const blog = job.translation ? await translatedBlog(deps, job, job.translation, signal) : await generateBlog(deps.ai, await brandContext(deps, job.brandId), job.request, signal);
    await deps.db.transaction(async (tx) => {
      await tx.insert(blogAssets).values({ assetId: asset.id, ...blog }).onConflictDoUpdate({ target: blogAssets.assetId, set: blog });
      await tx.update(creativeAssets).set({ status: "ready", title: blog.title, mime: "text/markdown", error: null }).where(eq(creativeAssets.id, asset.id));
    });
    if (job.seoArticleId) {
      await finishArticleWriting(deps.db, job.seoArticleId, asset.id);
      await autoApproveDrafts(deps.db, job.brandId, job.seoArticleId);
    }
    return { title: blog.title };
  });
}

/**
 * Tras el último intento fallido, devuelve la idea SEO a su estado para reintentar.
 * @param deps Dependencias.
 * @param job Datos del job.
 */
export async function failSeoWriting(deps: WorkerDeps, job: TextJob): Promise<void> {
  if (job.seoArticleId) await failArticleWriting(deps.db, job.seoArticleId, "No se pudo escribir el artículo. Inténtalo de nuevo.");
}
