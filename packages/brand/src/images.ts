/**
 * Copia imágenes remotas (logo y productos encontrados en la web de la marca)
 * al bucket propio, registrándolas como subidas listas.
 */
import { type Database, schema } from "@chizpa/db";
import { type SafeFetcher } from "@chizpa/scrape";
import { BRAND_IMAGE_MAX_BYTES, BRAND_IMAGE_TYPES, brandImageRejection, type BrandImageMime, type BrandImagePurpose } from "@chizpa/shared";
import { brandImageKey, type Storage } from "@chizpa/storage";

export interface ImportedImage {
  uploadId: string;
  key: string;
}

export interface ImageImportTarget {
  brandId: string;
  teamId: string;
  userId: string | null;
  purpose: BrandImagePurpose;
}

const IMAGE_TIMEOUT_MS = 15_000;

/**
 * Descarga una imagen con el fetcher seguro y la guarda en el bucket.
 * @param io Base, bucket y fetcher.
 * @param target Marca, equipo, usuario y propósito.
 * @param url URL pública de la imagen.
 * @returns Subida creada, o `null` si la imagen no es apta o no se pudo leer.
 */
export async function importRemoteImage(
  io: { db: Database; storage: Storage; fetcher: SafeFetcher },
  target: ImageImportTarget,
  url: string,
): Promise<ImportedImage | null> {
  try {
    const resource = await io.fetcher.get(url, {
      maxBytes: BRAND_IMAGE_MAX_BYTES[target.purpose],
      timeoutMs: IMAGE_TIMEOUT_MS,
      accept: Object.keys(BRAND_IMAGE_TYPES),
    });
    if (brandImageRejection(target.purpose, resource.contentType, resource.body.byteLength)) return null;
    const mime = resource.contentType as BrandImageMime;
    const uploadId = crypto.randomUUID();
    const key = brandImageKey(target.brandId, uploadId, BRAND_IMAGE_TYPES[mime]);
    await io.storage.put(key, resource.body, mime);
    await io.db.insert(schema.uploads).values({
      id: uploadId,
      teamId: target.teamId,
      brandId: target.brandId,
      userId: target.userId,
      purpose: target.purpose,
      fileKey: key,
      fileName: new URL(resource.url).pathname.split("/").pop()?.slice(0, 200) || "imagen",
      mime,
      size: resource.body.byteLength,
      status: "ready",
    });
    return { uploadId, key };
  } catch {
    return null;
  }
}

/**
 * Importa la primera imagen apta de una lista de candidatas.
 * @param io Base, bucket y fetcher.
 * @param target Marca, equipo, usuario y propósito.
 * @param urls Candidatas en orden de preferencia.
 */
export async function importFirstImage(
  io: { db: Database; storage: Storage; fetcher: SafeFetcher },
  target: ImageImportTarget,
  urls: string[],
): Promise<ImportedImage | null> {
  for (const url of urls) {
    const image = await importRemoteImage(io, target, url);
    if (image) return image;
  }
  return null;
}
