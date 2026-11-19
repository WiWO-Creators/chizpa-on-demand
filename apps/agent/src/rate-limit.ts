/** Límite de frecuencia simple por ventana fija, compartido vía Redis. */
import { AppError } from "@chizpa/shared";
import type { Redis } from "ioredis";

/**
 * Cuenta un uso y rechaza si se supera el máximo de la ventana.
 * @param redis Conexión.
 * @param key Identificador (por ejemplo `ideas:{userId}`).
 * @param max Usos permitidos por ventana.
 * @param windowSeconds Duración de la ventana.
 * @throws AppError RATE_LIMITED si se excede.
 */
export async function hitRateLimit(redis: Redis, key: string, max: number, windowSeconds: number): Promise<void> {
  const bucket = `rl:${key}:${Math.floor(Date.now() / 1000 / windowSeconds)}`;
  const [[, count]] = (await redis.multi().incr(bucket).expire(bucket, windowSeconds).exec()) as [[null, number]];
  if (count > max) throw new AppError("RATE_LIMITED", "Demasiadas solicitudes. Espera un momento.");
}
