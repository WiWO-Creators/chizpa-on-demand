/**
 * Comprobaciones de salud para `/healthz` del agente y del worker. El informe
 * solo dice `ok` o `fail` por dependencia: nunca incluye mensajes de error,
 * cadenas de conexión ni rutas, porque el endpoint es público.
 */
import { spawn } from "node:child_process";

/** Comprobación de una dependencia: resuelve si está sana y rechaza si no. */
export type HealthCheck = () => Promise<void>;

export type HealthState = "ok" | "fail";

export interface HealthReport {
  status: HealthState;
  checks: Record<string, HealthState>;
}

/** Espera máxima por dependencia; un monitor externo consulta cada minuto. */
export const HEALTH_CHECK_TIMEOUT_MS = 2000;

/**
 * Ejecuta una comprobación con tope de tiempo.
 * @param check Comprobación de la dependencia.
 * @param timeoutMs Espera máxima antes de darla por caída.
 * @returns `ok` si resolvió a tiempo; `fail` si rechazó o se agotó el tiempo.
 */
async function runWithTimeout(check: HealthCheck, timeoutMs: number): Promise<HealthState> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
  });
  try {
    await Promise.race([check(), expired]);
    return "ok";
  } catch {
    return "fail";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Corre todas las comprobaciones en paralelo y arma el informe.
 * @param checks Comprobaciones por nombre (por ejemplo `db`, `redis`, `ffmpeg`).
 * @param timeoutMs Espera máxima por comprobación.
 * @returns Informe con `status` global `fail` si alguna dependencia falla.
 */
export async function runHealthChecks(checks: Record<string, HealthCheck>, timeoutMs: number = HEALTH_CHECK_TIMEOUT_MS): Promise<HealthReport> {
  const entries = await Promise.all(Object.entries(checks).map(async ([name, check]) => [name, await runWithTimeout(check, timeoutMs)] as const));
  const states = Object.fromEntries(entries);
  const healthy = entries.every(([, state]) => state === "ok");
  return { status: healthy ? "ok" : "fail", checks: states };
}

/**
 * Código HTTP que corresponde a un informe.
 * @param report Informe de `runHealthChecks`.
 * @returns 200 si todo está sano; 503 si alguna dependencia falla.
 */
export function healthStatusCode(report: HealthReport): 200 | 503 {
  return report.status === "ok" ? 200 : 503;
}

/**
 * Comprobación de ffmpeg: ejecuta `<ruta> -version` sin shell y exige código 0.
 * @param ffmpegPath Ruta o nombre del binario (`FFMPEG_PATH`).
 * @returns Comprobación que rechaza si no existe o no arranca.
 */
export function ffmpegHealthCheck(ffmpegPath: string): HealthCheck {
  return () =>
    new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegPath, ["-version"], { stdio: "ignore", timeout: HEALTH_CHECK_TIMEOUT_MS });
      child.once("error", reject);
      child.once("close", (code) => (code === 0 ? resolve() : reject(new Error("ffmpeg salió con error"))));
    });
}
