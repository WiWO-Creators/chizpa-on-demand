import "server-only";
import { AppError } from "@chizpa/shared";
import { createStorage, type Storage } from "@chizpa/storage";
import { env } from "./env";

let cached: Storage | undefined;

/**
 * Cliente de almacenamiento de la app (mismo bucket que el worker).
 * @throws AppError INTERNAL si falta `S3_ENDPOINT`.
 */
export function storage(): Storage {
  if (cached) return cached;
  const config = env();
  if (!config.S3_ENDPOINT) throw new AppError("INTERNAL", "El almacenamiento no está configurado.");
  cached = createStorage({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    bucket: config.S3_BUCKET,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    publicUrl: config.S3_PUBLIC_URL,
  });
  return cached;
}
