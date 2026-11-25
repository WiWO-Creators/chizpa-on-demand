/** Evaluación determinista de feature flags. */
import { createHash } from "node:crypto";

export interface FlagDefinition {
  enabled: boolean;
  rolloutPercent: number;
  teamsAllowlist: string[];
}

export interface FlagContext {
  userId?: string | null;
  teamId?: string | null;
}

/**
 * Cubo 0-99 estable para un flag y un sujeto: el mismo usuario cae siempre en
 * el mismo cubo para ese flag, y cubos distintos entre flags distintos.
 * @param key Clave del flag.
 * @param subject Id de usuario (o de equipo si no hay usuario).
 * @returns Entero entre 0 y 99.
 */
export function rolloutBucket(key: string, subject: string): number {
  const digest = createHash("sha256").update(`${key}:${subject}`).digest();
  return digest.readUInt32BE(0) % 100;
}

/**
 * Decide si un flag está activo para un contexto.
 * `enabled` apaga todo; la lista de equipos fuerza el encendido; el porcentaje
 * se reparte por usuario (o por equipo si no hay usuario).
 * @param key Clave del flag.
 * @param flag Definición, o null si no existe.
 * @param context Usuario y equipo actuales.
 * @returns true si la funcionalidad debe mostrarse.
 */
export function evaluateFlag(key: string, flag: FlagDefinition | null, context: FlagContext): boolean {
  if (!flag || !flag.enabled) return false;
  if (context.teamId && flag.teamsAllowlist.includes(context.teamId)) return true;
  const percent = Math.min(100, Math.max(0, flag.rolloutPercent));
  if (percent >= 100) return true;
  if (percent <= 0) return false;
  const subject = context.userId ?? context.teamId;
  if (!subject) return false;
  return rolloutBucket(key, subject) < percent;
}
