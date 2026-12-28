/** `/healthz` del agente: base, Redis y ffmpeg, pensado para un monitor externo. */
import { ffmpegHealthCheck, healthStatusCode, type HealthCheck, runHealthChecks } from "@chizpa/observability";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AgentDeps } from "./deps";

/**
 * Comprobaciones de las dependencias que el agente necesita para atender turnos.
 * @param deps Dependencias del proceso (base, Redis y config de IA con la ruta de ffmpeg).
 * @returns Comprobaciones por nombre.
 */
export function agentHealthChecks(deps: Pick<AgentDeps, "db" | "redis" | "ai">): Record<string, HealthCheck> {
  return {
    db: async () => {
      await deps.db.execute(sql`select 1`);
    },
    redis: async () => {
      await deps.redis.ping();
    },
    ffmpeg: ffmpegHealthCheck(deps.ai.video.ffmpegPath),
  };
}

/**
 * Registra `GET /healthz`: 200 con todo sano, 503 si alguna dependencia falla
 * o no responde en pocos segundos. Es público y solo devuelve `ok`/`fail`.
 * @param app Instancia de Fastify.
 * @param deps Dependencias del agente.
 */
export function registerHealthRoute(app: FastifyInstance, deps: Pick<AgentDeps, "db" | "redis" | "ai">): void {
  app.get("/healthz", async (_request, reply) => {
    const report = await runHealthChecks(agentHealthChecks(deps));
    return reply.code(healthStatusCode(report)).send(report);
  });
}
