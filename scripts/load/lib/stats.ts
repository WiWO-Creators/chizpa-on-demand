/** Estadísticas simples y escritura de resultados de las pruebas de carga. */
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, loadavg, totalmem } from "node:os";
import { join } from "node:path";
import { RESULTS_DIR } from "./config";

export interface Summary {
  n: number;
  min: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

/**
 * Percentil por rango más cercano sobre una lista ordenada.
 * @param sorted Valores ordenados de menor a mayor.
 * @param p Percentil entre 0 y 100.
 */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

/**
 * Resume una muestra de duraciones (ms).
 * @param values Muestras sin ordenar.
 * @returns Conteo, mínimo, media, p50, p95, p99 y máximo redondeados a 1 ms.
 */
export function summarize(values: number[]): Summary {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = sorted.length === 0 ? 0 : sorted.reduce((sum, v) => sum + v, 0) / sorted.length;
  const round = (v: number) => Math.round(v);
  return {
    n: sorted.length,
    min: round(sorted[0] ?? 0),
    mean: round(mean),
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted.at(-1) ?? 0),
  };
}

/** Pausa asíncrona. */
export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * Guarda el resultado de una prueba como JSON y lo imprime resumido.
 * @param name Nombre del archivo (sin extensión).
 * @param data Resultado serializable.
 */
export function saveResult(name: string, data: object): void {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const environment = {
    cpus: cpus().length,
    totalMemMb: Math.round(totalmem() / 1024 / 1024),
    loadAverageAtEnd: loadavg().map((v) => Number(v.toFixed(1))),
    node: process.version,
  };
  writeFileSync(join(RESULTS_DIR, `${name}.json`), `${JSON.stringify({ environment, ...data }, null, 2)}\n`);
  console.log(`[resultado] scripts/load/results/${name}.json`);
}

/**
 * Falla de forma explícita si una verificación no se cumple.
 * @param label Descripción de lo verificado.
 * @param ok Resultado de la verificación.
 * @param detail Dato adicional para el mensaje.
 */
export function check(label: string, ok: boolean, detail?: unknown): { label: string; ok: boolean; detail?: unknown } {
  console.log(`${ok ? "OK  " : "FALLA"} ${label}${detail === undefined ? "" : ` -> ${JSON.stringify(detail)}`}`);
  return { label, ok, ...(detail === undefined ? {} : { detail }) };
}
