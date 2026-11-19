import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  AGENT_JWT_SECRET: z.string().min(32),
  APP_URL: z.url(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});
export type AgentEnv = z.infer<typeof schema>;

/**
 * Valida las variables del agente.
 * @throws ZodError con la lista de variables faltantes.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): AgentEnv {
  return schema.parse(source);
}
