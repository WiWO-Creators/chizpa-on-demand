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
  /** Puerto y interfaz del `GET /healthz` del worker (Nginx lo publica en `worker.chizpa.com`). */
  WORKER_HEALTH_PORT: z.coerce.number().int().min(0).max(65535).default(4200),
  WORKER_HEALTH_HOST: z.string().min(1).default("127.0.0.1"),
  /** Observabilidad propia: ver `docs/plataforma/17-observabilidad.md`. */
  OBSERVABILITY_ENABLED: z.enum(["true", "false"]).default("true"),
  OBSERVABILITY_ALERT_WEBHOOK_URL: z.union([z.url(), z.literal("")]).optional(),
  OBSERVABILITY_RETENTION_DAYS: z.coerce.number().int().positive().default(90),
});
export type WorkerEnv = z.infer<typeof schema>;

/**
 * Valida las variables del worker.
 * @throws ZodError con la lista de variables faltantes.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): WorkerEnv {
  return schema.parse(source);
}
