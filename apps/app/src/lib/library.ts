import "server-only";
/**
 * Operaciones de la Library: detalle, favorito, papelera, acciones masivas,
 * descargas y subidas directas al bucket. La generación y el ZIP viven en el VPS.
 */
import { schema } from "@chizpa/db";
import { blogDocx, blogHtmlDocument } from "@chizpa/integrations/blog-export";
import { AppError, type BulkAction, FILE_SIGNATURE_BYTES, matchesFileSignature, UPLOAD_TYPES, type UploadRequest } from "@chizpa/shared";
import { uploadKey } from "@chizpa/storage";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { requireBrandAccess, isUuid } from "./access";
import { toAssetView, type AssetView } from "./assets";
import { db } from "./db";
import { shareUrl } from "./share";
import { storage } from "./storage";

const { creativeAssets, carouselSlides, emailAssets, blogAssets, uploads } = schema;
type AssetRow = typeof creativeAssets.$inferSelect;

export interface AssetDetail extends AssetView {
  email: { subject: string; preheader: string; html: string } | null;
  blog: { title: string; metaDescription: string | null; bodyMd: string } | null;
  /** Slides de un carrusel, en orden. */
  slides: { id: string; url: string }[] | null;
  /** Enlace público activo, si el asset está compartido. */
  shareUrl: string | null;
}

/**
 * Carga un asset validando que el usuario tenga acceso a su marca.
 * @param userId Usuario.
 * @param assetId Asset.
 * @throws AppError NOT_FOUND si no existe o no es accesible.
 */
export async function assetForUser(userId: string, assetId: string): Promise<AssetRow> {
  if (!isUuid(assetId)) throw new AppError("NOT_FOUND", "Asset no encontrado.");
  const [row] = await db.select().from(creativeAssets).where(eq(creativeAssets.id, assetId)).limit(1);
  if (!row) throw new AppError("NOT_FOUND", "Asset no encontrado.");
  await requireBrandAccess(userId, row.brandId);
  return row;
}

/**
 * URLs de las slides listas de un carrusel, en orden.
 * @param carouselId Asset de tipo `carousel`.
 */
export async function carouselSlideUrls(carouselId: string): Promise<{ id: string; url: string }[]> {
  const rows = await db
    .select({ id: creativeAssets.id, fileKey: creativeAssets.fileKey })
    .from(carouselSlides)
    .innerJoin(creativeAssets, eq(creativeAssets.id, carouselSlides.imageAssetId))
    .where(and(eq(carouselSlides.assetId, carouselId), eq(creativeAssets.status, "ready")))
    .orderBy(asc(carouselSlides.position));
  const ready = rows.filter((row): row is { id: string; fileKey: string } => Boolean(row.fileKey));
  const files = storage();
  return Promise.all(ready.map(async (row) => ({ id: row.id, url: await files.url(row.fileKey) })));
}

/**
 * Detalle para el visor, con el contenido de emails y blogs.
 * @param row Asset ya autorizado.
 */
export async function assetDetail(row: AssetRow): Promise<AssetDetail> {
  const [email] = row.assetType === "email" ? await db.select().from(emailAssets).where(eq(emailAssets.assetId, row.id)) : [];
  const [blog] = row.assetType === "blog" ? await db.select().from(blogAssets).where(eq(blogAssets.assetId, row.id)) : [];
  return {
    ...(await toAssetView(row)),
    email: email ? { subject: email.subject, preheader: email.preheader, html: email.html } : null,
    blog: blog ? { title: blog.title, metaDescription: blog.metaDescription, bodyMd: blog.bodyMd } : null,
    slides: row.assetType === "carousel" ? await carouselSlideUrls(row.id) : null,
    shareUrl: row.shareToken ? shareUrl(row.shareToken) : null,
  };
}

/** Cambios por acción masiva. */
const BULK_PATCH: Record<BulkAction, () => Partial<AssetRow>> = {
  delete: () => ({ deletedAt: new Date() }),
  restore: () => ({ deletedAt: null }),
  favourite: () => ({ isFavourite: true }),
  unfavourite: () => ({ isFavourite: false }),
};

/**
 * Aplica una acción a varios assets de la marca. Ignora ids ajenos.
 * @param brandId Marca (acceso ya validado).
 * @param ids Assets.
 * @param action Acción.
 * @returns Cantidad de assets afectados.
 */
export async function bulkUpdate(brandId: string, ids: string[], action: BulkAction): Promise<number> {
  const rows = await db
    .update(creativeAssets)
    .set(BULK_PATCH[action]())
    .where(and(eq(creativeAssets.brandId, brandId), inArray(creativeAssets.id, ids)))
    .returning({ id: creativeAssets.id });
  return rows.length;
}

/**
 * Borra definitivamente assets ya en la papelera y sus archivos.
 * @param conditions Filtro adicional (marca o antigüedad).
 * @returns Cantidad borrada.
 */
export async function purgeTrashed(...conditions: Parameters<typeof and>): Promise<number> {
  const rows = await db
    .delete(creativeAssets)
    .where(and(isNotNull(creativeAssets.deletedAt), ...conditions))
    .returning({ fileKey: creativeAssets.fileKey, thumbKey: creativeAssets.thumbKey });
  const keys = rows.flatMap((row) => [row.fileKey, row.thumbKey]).filter((key): key is string => Boolean(key));
  if (keys.length > 0) await storage().remove(keys);
  return rows.length;
}

/**
 * Vacía la papelera de una marca.
 * @param brandId Marca (acceso ya validado).
 */
export function emptyTrash(brandId: string): Promise<number> {
  return purgeTrashed(eq(creativeAssets.brandId, brandId));
}

/** Nombre de archivo legible para una descarga. */
function downloadName(row: AssetRow, extension: string): string {
  const base = (row.title ?? row.prompt ?? row.assetType).replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60) || row.assetType;
  return `${base}.${extension}`;
}

export type Download = { kind: "redirect"; url: string } | { kind: "inline"; body: string | Uint8Array<ArrayBuffer>; contentType: string; fileName: string };

/** Formatos de descarga de un blog. */
export const BLOG_FORMATS = ["md", "html", "docx"] as const;
export type BlogFormat = (typeof BLOG_FORMATS)[number];

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Prepara la descarga de un asset: URL firmada para archivos, o el contenido
 * para emails (HTML) y blogs (Markdown, HTML o DOCX).
 * @param row Asset autorizado.
 * @param format Formato para blogs.
 * @throws AppError CONFLICT si el asset aún no está listo.
 */
export async function assetDownload(row: AssetRow, format: BlogFormat = "md"): Promise<Download> {
  if (row.status !== "ready") throw new AppError("CONFLICT", "El asset aún no está listo.");
  if (row.fileKey) {
    const extension = row.fileKey.split(".").pop() ?? "bin";
    return { kind: "redirect", url: await storage().downloadUrl(row.fileKey, downloadName(row, extension)) };
  }
  const detail = await assetDetail(row);
  if (detail.email) return { kind: "inline", body: detail.email.html, contentType: "text/html; charset=utf-8", fileName: downloadName(row, "html") };
  if (!detail.blog) throw new AppError("NOT_FOUND", "El asset no tiene archivo.");
  const { title, bodyMd } = detail.blog;
  if (format === "md") return { kind: "inline", body: bodyMd, contentType: "text/markdown; charset=utf-8", fileName: downloadName(row, "md") };
  if (format === "html") return { kind: "inline", body: blogHtmlDocument(title, bodyMd), contentType: "text/html; charset=utf-8", fileName: downloadName(row, "html") };
  const docx = new Uint8Array(await blogDocx(title, bodyMd));
  return { kind: "inline", body: docx, contentType: DOCX_MIME, fileName: downloadName(row, "docx") };
}

/**
 * Registra una subida pendiente y entrega la URL firmada para el PUT.
 * @param brand Marca y equipo.
 * @param userId Usuario que sube.
 * @param request Nombre, MIME y tamaño (ya validados).
 */
export async function createUpload(brand: { id: string; teamId: string }, userId: string, request: UploadRequest) {
  const uploadId = crypto.randomUUID();
  const fileKey = uploadKey(brand.id, uploadId, UPLOAD_TYPES[request.mime].extension);
  await db.insert(uploads).values({
    id: uploadId,
    teamId: brand.teamId,
    brandId: brand.id,
    userId,
    purpose: "asset",
    fileKey,
    fileName: request.fileName,
    mime: request.mime,
    size: request.size,
  });
  return { uploadId, uploadUrl: await storage().uploadUrl(fileKey, request.mime) };
}

/**
 * Confirma una subida: verifica el objeto en el bucket y crea el asset listo.
 * @param userId Usuario.
 * @param uploadId Subida.
 * @throws AppError NOT_FOUND / CONFLICT / VALIDATION según el estado del archivo.
 */
export async function completeUpload(userId: string, uploadId: string): Promise<AssetView> {
  if (!isUuid(uploadId)) throw new AppError("NOT_FOUND", "Subida no encontrada.");
  const [upload] = await db.select().from(uploads).where(eq(uploads.id, uploadId)).limit(1);
  if (!upload?.brandId || upload.userId !== userId) throw new AppError("NOT_FOUND", "Subida no encontrada.");
  if (upload.status !== "pending") throw new AppError("CONFLICT", "La subida ya fue procesada.");
  await requireBrandAccess(userId, upload.brandId);

  const object = await storage().head(upload.fileKey);
  if (!object) throw new AppError("VALIDATION", "El archivo no llegó al almacenamiento.");
  const type = UPLOAD_TYPES[upload.mime as keyof typeof UPLOAD_TYPES];
  const declaredOk = Boolean(type) && object.size <= type!.maxBytes && object.contentType === upload.mime;
  // El Content-Type del PUT lo elige el cliente: se confirma con los bytes reales.
  const signatureOk = declaredOk && matchesFileSignature(upload.mime, await storage().getHead(upload.fileKey, FILE_SIGNATURE_BYTES));
  if (!type || !signatureOk) {
    await db.update(uploads).set({ status: "rejected" }).where(and(eq(uploads.id, uploadId), eq(uploads.status, "pending")));
    await storage().remove([upload.fileKey]);
    throw new AppError("VALIDATION", "El archivo no coincide con lo declarado.");
  }

  const [asset] = await db.transaction(async (tx) => {
    // Reclamo atómico: dos confirmaciones simultáneas no crean dos assets.
    const claimed = await tx
      .update(uploads)
      .set({ status: "ready", size: object.size })
      .where(and(eq(uploads.id, uploadId), eq(uploads.status, "pending")))
      .returning({ id: uploads.id });
    if (claimed.length === 0) throw new AppError("CONFLICT", "La subida ya fue procesada.");
    return tx
      .insert(creativeAssets)
      .values({
        brandId: upload.brandId!,
        teamId: upload.teamId,
        createdBy: userId,
        assetType: type.assetType,
        status: "ready",
        title: upload.fileName,
        fileKey: upload.fileKey,
        mime: upload.mime,
        generationMethod: "upload",
      })
      .returning();
  });
  return toAssetView(asset!);
}
