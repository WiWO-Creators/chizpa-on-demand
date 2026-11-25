import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  AGENT_JWT_SECRET: z.string().min(32),
  APP_URL: z.url(),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PUBLIC_URL: z.url().optional(),
  /** Créditos por turno que el agente gasta sin pedir aprobación. */
  AGENT_SPEND_APPROVAL_CREDITS: z.coerce.number().min(0).default(10),
  /** Turnos por minuto que puede iniciar un usuario (mensajes, respuestas, aprobaciones). */
  AGENT_MESSAGES_PER_MINUTE_USER: z.coerce.number().int().positive().default(20),
  /** Turnos por minuto que puede iniciar un equipo entero. */
  AGENT_MESSAGES_PER_MINUTE_TEAM: z.coerce.number().int().positive().default(60),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** Observabilidad propia: ver `docs/plataforma/17-observabilidad.md`. */
  OBSERVABILITY_ENABLED: z.enum(["true", "false"]).default("true"),
  OBSERVABILITY_ALERT_WEBHOOK_URL: z.union([z.url(), z.literal("")]).optional(),
});
export type AgentEnv = z.infer<typeof schema>;

/**
 * Valida las variables del agente.
 * @throws ZodError con la lista de variables faltantes.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): AgentEnv {
  return schema.parse(source);
}
