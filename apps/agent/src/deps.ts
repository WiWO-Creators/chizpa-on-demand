/** Dependencias del proceso del agente, compartidas por rutas y turnos. */
import type { AiConfig } from "@chizpa/ai";
import type { Database } from "@chizpa/db";
import type { Queues } from "@chizpa/jobs";
import type { LanguageModel } from "ai";
import type { Redis } from "ioredis";
import type { FastifyBaseLogger } from "fastify";
import type { EventHub } from "./hub";

export interface AgentDeps {
  db: Database;
  /** Conexión de comandos (locks y colas), no la de pub/sub. */
  redis: Redis;
  queues: Queues;
  hub: EventHub;
  /** Modelos en orden de preferencia: primario y fallback. */
  models: LanguageModel[];
  /** Rutas de modelos para tareas puntuales (ideas de contenido). */
  ai: AiConfig;
  log: FastifyBaseLogger;
  /** Turnos en curso en este proceso, para poder detenerlos. */
  runs: Map<string, AbortController>;
}
