/**
 * HTTP mínimo de salud del worker (`GET /healthz`). El worker no tiene API: este
 * servidor solo existe para el monitor externo y para Nginx (doc 12 y 17).
 */
import { createServer, type Server } from "node:http";
import { ffmpegHealthCheck, type HealthCheck, healthStatusCode, runHealthChecks } from "@chizpa/observability";
import { sql } from "drizzle-orm";
import type { WorkerDeps } from "./deps";

const HEALTH_PATH = "/healthz";

/**
 * Comprobaciones de las dependencias que el worker necesita para procesar jobs.
 * @param deps Dependencias del worker (base, Redis de publicación y config de IA).
 * @returns Comprobaciones por nombre.
 */
export function workerHealthChecks(deps: Pick<WorkerDeps, "db" | "publisher" | "ai">): Record<string, HealthCheck> {
  return {
    db: async () => {
      await deps.db.execute(sql`select 1`);
    },
    redis: async () => {
      await deps.publisher.ping();
    },
    ffmpeg: ffmpegHealthCheck(deps.ai.video.ffmpegPath),
  };
}

/**
 * Crea el servidor de salud sin ponerlo a escuchar. Solo atiende `GET /healthz`:
 * 200 si todo está sano, 503 si alguna dependencia falla; el cuerpo solo trae
 * `ok`/`fail` por dependencia. Cualquier otra ruta responde 404.
 * @param checks Comprobaciones a ejecutar en cada consulta.
 * @returns Servidor HTTP de Node.
 */
export function createHealthServer(checks: Record<string, HealthCheck>): Server {
  return createServer((request, response) => {
    const path = request.url?.split("?")[0];
    if (request.method !== "GET" || path !== HEALTH_PATH) {
      response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "not_found" }));
      return;
    }
    runHealthChecks(checks).then(
      (report) => response.writeHead(healthStatusCode(report), { "content-type": "application/json" }).end(JSON.stringify(report)),
      () => response.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ status: "fail", checks: {} })),
    );
  });
}

/**
 * Pone a escuchar el servidor de salud.
 * @param server Servidor de `createHealthServer`.
 * @param port Puerto (`WORKER_HEALTH_PORT`).
 * @param host Interfaz (`WORKER_HEALTH_HOST`).
 * @returns Resuelve al quedar escuchando; rechaza si el puerto está ocupado.
 */
export function listenHealthServer(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
}
