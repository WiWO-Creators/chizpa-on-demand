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

/** Límites por minuto de los turnos del agente (mensajes, respuestas a preguntas y aprobaciones). */
export interface MessageLimits {
  perUserPerMinute: number;
  perTeamPerMinute: number;
}

const MESSAGE_WINDOW_SECONDS = 60;
/** Las reconexiones (`/resume`) no inician turnos: se permiten más que los mensajes. */
const RESUME_FACTOR = 3;

/**
 * Cuenta un mensaje contra el límite del usuario y del equipo.
 * @param redis Conexión.
 * @param limits Máximos por minuto.
 * @param claims Usuario (`sub`) y equipo del token.
 * @throws AppError RATE_LIMITED si se excede alguno de los dos.
 */
export async function hitMessageLimits(redis: Redis, limits: MessageLimits, claims: { sub: string; teamId: string }): Promise<void> {
  await hitRateLimit(redis, `agent-msg-user:${claims.sub}`, limits.perUserPerMinute, MESSAGE_WINDOW_SECONDS);
  await hitRateLimit(redis, `agent-msg-team:${claims.teamId}`, limits.perTeamPerMinute, MESSAGE_WINDOW_SECONDS);
}

/**
 * Cuenta una reconexión al stream contra el límite del usuario.
 * @param redis Conexión.
 * @param limits Máximos por minuto.
 * @param claims Usuario del token.
 * @throws AppError RATE_LIMITED si se excede.
 */
export async function hitResumeLimit(redis: Redis, limits: MessageLimits, claims: { sub: string }): Promise<void> {
  await hitRateLimit(redis, `agent-resume:${claims.sub}`, limits.perUserPerMinute * RESUME_FACTOR, MESSAGE_WINDOW_SECONDS);
}
