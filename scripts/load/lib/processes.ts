/**
 * Procesos hijos del agente y del worker con entorno explícito (lista blanca):
 * así ninguna clave de proveedor real se hereda y todo corre con `AI_PROVIDER=fake`.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type LoadConfig, REPO_ROOT } from "./config";
import { sleep } from "./stats";

const FORWARDED = ["PATH", "HOME", "LANG", "TMPDIR", "NODE_OPTIONS"] as const;
const CLOCK_TICKS_PER_SECOND = 100;
const HEALTH_TIMEOUT_MS = 60_000;
/** Tope por minuto que desactiva en la práctica el límite de mensajes, para medir capacidad y no el límite. */
const UNLIMITED_MESSAGES = "1000000";

export interface ManagedProcess {
  name: string;
  child: ChildProcess;
  pid: number;
  stop(signal?: NodeJS.Signals): Promise<void>;
}

/** Entorno mínimo común a ambos procesos. */
function baseEnv(config: LoadConfig): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of FORWARDED) if (process.env[key]) env[key] = process.env[key]!;
  return {
    ...env,
    DATABASE_URL: config.dbUrl,
    REDIS_URL: config.redisUrl,
    S3_ENDPOINT: config.s3.endpoint,
    S3_REGION: config.s3.region,
    S3_BUCKET: config.s3.bucket,
    ...(config.s3.accessKeyId ? { S3_ACCESS_KEY_ID: config.s3.accessKeyId } : {}),
    ...(config.s3.secretAccessKey ? { S3_SECRET_ACCESS_KEY: config.s3.secretAccessKey } : {}),
    S3_PUBLIC_URL: config.s3.endpoint,
    AI_PROVIDER: "fake",
    LOG_LEVEL: "warn",
  };
}

/**
 * Lanza un proceso TypeScript del monorepo con tsx.
 * @param name Etiqueta para los mensajes.
 * @param app Carpeta bajo `apps/`.
 * @param env Entorno completo del hijo.
 */
function launch(name: string, app: string, env: Record<string, string>): ManagedProcess {
  const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], { cwd: join(REPO_ROOT, "apps", app), env, stdio: ["ignore", "ignore", "inherit"] });
  child.on("error", (error) => console.error(`[${name}]`, error));
  return {
    name,
    child,
    pid: child.pid!,
    stop: async (signal = "SIGTERM") => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise<void>((done) => child.once("exit", () => done()));
      const force = setTimeout(() => child.kill("SIGKILL"), 15_000);
      child.kill(signal);
      await exited;
      clearTimeout(force);
    },
  };
}

/**
 * Inicia el agente y espera a que `/health` responda.
 * @param config Configuración aislada.
 * @param port Puerto local.
 * @param options `productionLimits`: usa los límites de mensajes por defecto del agente (20/min por usuario, 60/min por equipo) en vez de desactivarlos.
 * @throws Error si no responde dentro del tiempo límite.
 */
export async function startAgent(config: LoadConfig, port: number, options: { productionLimits?: boolean } = {}): Promise<ManagedProcess> {
  const proc = launch("agent", "agent", {
    ...baseEnv(config),
    PORT: String(port),
    HOST: "127.0.0.1",
    APP_URL: "http://localhost:3000",
    AGENT_JWT_SECRET: config.jwtSecret,
    ...(options.productionLimits ? {} : { AGENT_MESSAGES_PER_MINUTE_USER: UNLIMITED_MESSAGES, AGENT_MESSAGES_PER_MINUTE_TEAM: UNLIMITED_MESSAGES }),
  });
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (proc.child.exitCode !== null) throw new Error("El agente terminó durante el arranque.");
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return proc;
    } catch {
      /* aún no escucha */
    }
    await sleep(250);
  }
  await proc.stop("SIGKILL");
  throw new Error("El agente no respondió /health a tiempo.");
}

/**
 * Inicia el worker y espera un tiempo breve para que registre sus colas.
 * @param config Configuración aislada.
 */
export async function startWorker(config: LoadConfig): Promise<ManagedProcess> {
  const proc = launch("worker", "worker", baseEnv(config));
  await sleep(4_000);
  if (proc.child.exitCode !== null) throw new Error("El worker terminó durante el arranque.");
  return proc;
}

/** Medición puntual de CPU acumulada (s) y memoria residente (MB) de un proceso. */
export interface ProcSample {
  cpuSeconds: number;
  rssMb: number;
}

/**
 * Lee CPU y RSS de `/proc/<pid>` (Linux).
 * @param pid Proceso a medir.
 */
export function sampleProcess(pid: number): ProcSample {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const ticks = Number(fields[11]) + Number(fields[12]);
  const rssPages = Number(readFileSync(`/proc/${pid}/statm`, "utf8").split(" ")[1]);
  return { cpuSeconds: ticks / CLOCK_TICKS_PER_SECOND, rssMb: (rssPages * 4096) / 1024 / 1024 };
}

/**
 * Mide CPU media (% de un núcleo) y RSS máximo de un proceso durante una operación.
 * @param proc Proceso observado.
 * @param run Operación a ejecutar mientras se muestrea.
 */
export async function withResourceSampling<T>(proc: ManagedProcess, run: () => Promise<T>): Promise<{ value: T; cpuPercent: number; peakRssMb: number }> {
  const start = sampleProcess(proc.pid);
  const t0 = Date.now();
  let peak = start.rssMb;
  const timer = setInterval(() => {
    try {
      peak = Math.max(peak, sampleProcess(proc.pid).rssMb);
    } catch {
      /* el proceso terminó */
    }
  }, 500);
  try {
    const value = await run();
    const end = sampleProcess(proc.pid);
    peak = Math.max(peak, end.rssMb);
    const wallSeconds = (Date.now() - t0) / 1000;
    return { value, cpuPercent: Math.round(((end.cpuSeconds - start.cpuSeconds) / wallSeconds) * 100), peakRssMb: Math.round(peak) };
  } finally {
    clearInterval(timer);
  }
}
