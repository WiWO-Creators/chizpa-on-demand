/**
 * Almacenamiento S3 compatible: R2 en producción, SeaweedFS en local.
 * Las claves siguen `brands/{brandId}/assets/{assetId}/{archivo}`.
 */
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const SIGNED_URL_TTL_SECONDS = 3_600;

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
     * URL para mostrar un objeto: pública si hay dominio, si no firmada por 1 h.
     * @param key Clave.
     */
    async url(key: string): Promise<string> {
      if (config.publicUrl) return `${config.publicUrl.replace(/\/$/, "")}/${key}`;
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: SIGNED_URL_TTL_SECONDS });
    },
  };
}
export type Storage = ReturnType<typeof createStorage>;
