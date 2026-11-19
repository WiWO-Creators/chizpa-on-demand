import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PUBLIC_URL: z.url(),
  CREDENTIALS_ENCRYPTION_KEY: z.string().min(1).optional(),
  BLOG_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});
export type WorkerEnv = z.infer<typeof schema>;

/**
 * Valida las variables del worker.
 * @throws ZodError con la lista de variables faltantes.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): WorkerEnv {
  return schema.parse(source);
}
