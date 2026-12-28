/**
 * Procesos del VPS bajo PM2 (docs/plataforma/12-operacion-deploy.md y deploy/README.md).
 *
 * Solo corren aquí `apps/agent` y `apps/worker`: `apps/app` y `apps/site` viven
 * en Vercel. Cada proceso lee su configuración de un archivo de entorno fuera del
 * repo (`/etc/chizpa/<proceso>.env`, modo 600, dueño `chizpa`); el archivo se
 * carga con `node --env-file`, así que no hay secretos en este archivo.
 *
 * Diferencias con el doc 12, que describe una topología objetivo:
 * - `agent` corre en una sola instancia (fork): el scheduler y el estado de
 *   turnos en curso son por proceso y el modo cluster no está verificado.
 * - `worker` es un solo proceso que consume todas las colas: el código no
 *   separa todavía worker-gen / worker-io / worker-sys ni expone la API interna
 *   ni Bull Board (`worker-api`). Solo sirve `GET /healthz` en el puerto 4200.
 *
 * Uso: `pm2 startOrReload ecosystem.config.cjs --update-env`.
 */
const path = require("node:path");

const ROOT = __dirname;
const ENV_DIR = process.env.CHIZPA_ENV_DIR || "/etc/chizpa";
/** tsx ejecuta el TypeScript de los workspaces sin paso de build. */
const TSX_CLI = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");

/**
 * Define un proceso de Node con tsx y su archivo de entorno.
 * @param {{ name: string, entry: string, envFile: string, env?: Record<string, string>, killTimeoutMs: number, maxMemory: string }} options
 * @returns {import("pm2").StartOptions} Entrada de `apps` de PM2.
 */
function nodeProcess({ name, entry, envFile, env = {}, killTimeoutMs, maxMemory }) {
  return {
    name,
    cwd: ROOT,
    script: TSX_CLI,
    args: entry,
    node_args: [`--env-file=${path.join(ENV_DIR, envFile)}`],
    exec_mode: "fork",
    instances: 1,
    autorestart: true,
    exp_backoff_restart_delay: 200,
    max_memory_restart: maxMemory,
    // Espera a que SIGTERM cierre el proceso de forma ordenada antes de forzarlo.
    kill_timeout: killTimeoutMs,
    time: true,
    env: { NODE_ENV: "production", ...(process.env.GIT_SHA ? { GIT_SHA: process.env.GIT_SHA } : {}), ...env },
  };
}

module.exports = {
  apps: [
    nodeProcess({
      name: "agent",
      entry: "apps/agent/src/main.ts",
      envFile: "agent.env",
      // Nginx proxea agent.chizpa.com a este puerto; solo escucha en loopback.
      env: { PORT: "4100", HOST: "127.0.0.1" },
      killTimeoutMs: 30_000,
      maxMemory: "768M",
    }),
    nodeProcess({
      name: "worker",
      entry: "apps/worker/src/main.ts",
      envFile: "worker.env",
      env: { WORKER_HEALTH_PORT: "4200", WORKER_HEALTH_HOST: "127.0.0.1" },
      // Un video en curso puede tardar minutos: el cierre espera a los jobs activos.
      killTimeoutMs: 150_000,
      maxMemory: "1536M",
    }),
  ],
};
