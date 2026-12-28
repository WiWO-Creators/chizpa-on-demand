/**
 * Almacenamiento S3 compatible: R2 en producción, SeaweedFS en local.
 * Las claves siguen `brands/{brandId}/assets/{assetId}/{archivo}`.
 */
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Readable } from "node:stream";

export const SIGNED_URL_TTL_SECONDS = 3_600;
const UPLOAD_URL_TTL_SECONDS = 600;
/** Máximo de claves por DeleteObjects en S3. */
const DELETE_BATCH = 1_000;

/**
 * Clave de un ZIP exportado desde la Library.
 * @param brandId Marca.
 * @param exportId Id del export (el del job).
 */
export function exportKey(brandId: string, exportId: string): string {
  return `brands/${brandId}/exports/${exportId}.zip`;
}

/**
 * Clave de un archivo subido por un usuario.
 * @param brandId Marca.
 * @param uploadId Subida.
 * @param extension Extensión sin punto.
 */
export function uploadKey(brandId: string, uploadId: string, extension: string): string {
  return `brands/${brandId}/uploads/${uploadId}.${extension}`;
}

/**
 * Clave de una imagen de marca (logo o producto).
 * @param brandId Marca.
 * @param uploadId Subida.
 * @param extension Extensión sin punto.
 */
export function brandImageKey(brandId: string, uploadId: string, extension: string): string {
  return `brands/${brandId}/images/${uploadId}.${extension}`;
}

export interface StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  /** Dominio público del bucket; sin él se firman las URLs. */
  publicUrl?: string;
}

/**
 * Clave de un archivo de asset.
 * @param brandId Marca.
 * @param assetId Asset.
 * @param file Nombre del archivo (por ejemplo `original.png`).
 */
export function assetKey(brandId: string, assetId: string, file: string): string {
  return `brands/${brandId}/assets/${assetId}/${file}`;
}

/**
 * Crea el cliente de almacenamiento.
 * @param config Endpoint, bucket y credenciales.
 */
export function createStorage(config: StorageConfig) {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    // Sin esto las URLs firmadas fijan el checksum de un cuerpo vacío y el
    // PUT del navegador falla; R2 tampoco admite todos los checksums.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: { accessKeyId: config.accessKeyId || "local", secretAccessKey: config.secretAccessKey || "local" },
  });
  const Bucket = config.bucket;

  return {
    /** Crea el bucket si no existe (solo desarrollo). */
    async ensureBucket(): Promise<void> {
      try {
        await client.send(new HeadBucketCommand({ Bucket }));
      } catch {
        await client.send(new CreateBucketCommand({ Bucket }));
      }
    },

    /**
     * Sube un objeto.
     * @param key Clave.
     * @param body Contenido.
     * @param contentType MIME.
     */
    async put(key: string, body: Uint8Array | string, contentType: string): Promise<void> {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType, CacheControl: "public, max-age=31536000, immutable" }));
    },

    /**
     * Sube un stream con carga multiparte (archivos grandes como ZIPs).
     * @param key Clave.
     * @param body Stream de bytes.
     * @param contentType MIME.
     */
    async putStream(key: string, body: Readable, contentType: string): Promise<void> {
      await new Upload({ client, params: { Bucket, Key: key, Body: body, ContentType: contentType } }).done();
    },

    /**
     * Descarga un objeto completo.
     * @param key Clave.
     * @throws Error si no existe.
     */
    async get(key: string): Promise<Uint8Array> {
      const response = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      if (!response.Body) throw new Error(`Objeto vacío: ${key}`);
      return response.Body.transformToByteArray();
    },

    /**
     * Lee solo los primeros bytes de un objeto (para comprobar su firma).
     * @param key Clave.
     * @param length Cantidad de bytes.
     * @throws Error si no existe.
     */
    async getHead(key: string, length: number): Promise<Uint8Array> {
      const response = await client.send(new GetObjectCommand({ Bucket, Key: key, Range: `bytes=0-${length - 1}` }));
      if (!response.Body) throw new Error(`Objeto vacío: ${key}`);
      return response.Body.transformToByteArray();
    },

    /**
     * URL para mostrar un objeto: pública si hay dominio, si no firmada por 1 h.
     * @param key Clave.
     */
    async url(key: string): Promise<string> {
      if (config.publicUrl) return `${config.publicUrl.replace(/\/$/, "")}/${key}`;
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: SIGNED_URL_TTL_SECONDS });
    },

    /**
     * URL firmada que fuerza la descarga con un nombre de archivo.
     * @param key Clave.
     * @param fileName Nombre sugerido al guardar.
     */
    async downloadUrl(key: string, fileName: string): Promise<string> {
      const disposition = `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`;
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key, ResponseContentDisposition: disposition }), {
        expiresIn: SIGNED_URL_TTL_SECONDS,
      });
    },

    /**
     * URL firmada para que el navegador suba un archivo directo al bucket.
     * @param key Clave destino.
     * @param contentType MIME exacto que debe enviar el cliente.
     */
    async uploadUrl(key: string, contentType: string): Promise<string> {
      return getSignedUrl(client, new PutObjectCommand({ Bucket, Key: key, ContentType: contentType }), { expiresIn: UPLOAD_URL_TTL_SECONDS });
    },

    /**
     * Tamaño y tipo de un objeto, o `null` si no existe.
     * @param key Clave.
     */
    async head(key: string): Promise<{ size: number; contentType: string | undefined } | null> {
      try {
        const response = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { size: response.ContentLength ?? 0, contentType: response.ContentType };
      } catch (error) {
        if ((error as { name?: string }).name === "NotFound") return null;
        throw error;
      }
    },

    /**
     * Borra objetos en lotes; ignora los que ya no existen.
     * @param keys Claves.
     */
    async remove(keys: string[]): Promise<void> {
      for (let start = 0; start < keys.length; start += DELETE_BATCH) {
        const Objects = keys.slice(start, start + DELETE_BATCH).map((Key) => ({ Key }));
        await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }));
      }
    },
  };
}
export type Storage = ReturnType<typeof createStorage>;
