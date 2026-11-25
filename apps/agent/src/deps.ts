/** Dependencias del proceso del agente, compartidas por rutas y turnos. */
import type { AiConfig } from "@chizpa/ai";
import type { Database } from "@chizpa/db";
import type { AdLibraryProvider, SocialProvider } from "@chizpa/integrations";
import type { Queues } from "@chizpa/jobs";
import type { SafeFetcher } from "@chizpa/scrape";
import type { Storage } from "@chizpa/storage";
import type { LanguageModel } from "ai";
import type { Redis } from "ioredis";
import type { FastifyBaseLogger } from "fastify";
import type { EventHub } from "./hub";
import type { MessageLimits } from "./rate-limit";

export interface AgentDeps {
  db: Database;
  /** Conexión de comandos (locks y colas), no la de pub/sub. */
  redis: Redis;
  queues: Queues;
  /** Bucket, para firmar descargas de exports. */
  storage: Storage;
  hub: EventHub;
  /** Descargas de sitios externos (importar productos), con protección SSRF. */
  fetcher: SafeFetcher;
  /** Zernio o el proveedor falso: analytics y desconexión de cuentas. */
  social: SocialProvider;
  /** Biblioteca de anuncios de Meta (o la falsa): buscar competidores. */
  adLibrary: AdLibraryProvider;
  /** Gasto por turno (centésimas) a partir del cual el agente pide aprobación. */
  spendApprovalHundredths: number;
  /** Turnos por minuto por usuario y por equipo. */
  messageLimits: MessageLimits;
  /** Modelos en orden de preferencia: primario y fallback. */
  models: LanguageModel[];
  /** Rutas de modelos para tareas puntuales (ideas de contenido). */
  ai: AiConfig;
  log: FastifyBaseLogger;
  /** Turnos en curso en este proceso, para poder detenerlos. */
  runs: Map<string, AbortController>;
}
