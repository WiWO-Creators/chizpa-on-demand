/** Construye la app Fastify del agente (separada de `main` para probarla). */
import cors from "@fastify/cors";
import { captureError } from "@chizpa/observability";
import { AppError } from "@chizpa/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import type { AgentDeps } from "./deps";
import { registerRoutes } from "./routes";

const BODY_LIMIT_BYTES = 256 * 1024;

export interface ServerOptions {
  appUrl: string;
  jwtSecret: string;
  logLevel?: string;
}

/**
 * Crea la instancia con CORS, manejo de errores y rutas.
 * @param deps Dependencias (sin `log`: se toma el logger de Fastify).
 * @param options Origen permitido, secreto y nivel de log.
 */
export async function buildServer(deps: Omit<AgentDeps, "log">, options: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: options.logLevel ?? "info" }, bodyLimit: BODY_LIMIT_BYTES });
  await app.register(cors, { origin: options.appUrl, methods: ["GET", "POST", "PATCH", "DELETE"], allowedHeaders: ["Authorization", "Content-Type"], maxAge: 600 });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) return reply.code(error.status).send({ error: { code: error.code, message: error.message } });
    if (error instanceof ZodError) return reply.code(422).send({ error: { code: "VALIDATION", message: "Datos inválidos.", issues: error.issues } });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: { code: "VALIDATION", message: (error as Error).message } });
    request.log.error({ err: error }, "error no controlado");
    void captureError(error, { route: request.routeOptions.url, method: request.method });
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Error interno." } });
  });

  registerRoutes(app, { ...deps, log: app.log }, options.jwtSecret);
  return app;
}
