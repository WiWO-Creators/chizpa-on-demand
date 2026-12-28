/** Estadísticas del Workspace: nivel, racha, ahorro estimado y heatmap de creaciones. */
import { z } from "zod";

/** Año pedido para el heatmap. */
export const workspaceStatsQuerySchema = z.object({ year: z.coerce.number().int().min(2020).max(2100) });

/** Niveles por piezas generadas en la marca; `from` es el mínimo para alcanzarlo. */
export const WORKSPACE_LEVELS = [
  { id: "starter", emoji: "🌱", from: 0 },
  { id: "beginner", emoji: "🐾", from: 25 },
  { id: "intermediate", emoji: "⚙️", from: 75 },
  { id: "advanced", emoji: "🧠", from: 175 },
  { id: "pro", emoji: "🚀", from: 375 },
] as const;

export type WorkspaceLevel = (typeof WORKSPACE_LEVELS)[number];

/** Tarifas medias de agencia por pieza: minutos y dólares ahorrados. */
export const AGENCY_RATES = {
  image: { minutes: 30, usd: 20 },
  video: { minutes: 60, usd: 50 },
} as const;

/** Umbrales mínimos de creaciones diarias para cada intensidad del heatmap (0–4). */
export const HEATMAP_THRESHOLDS = [0, 1, 3, 6, 10] as const;

export interface BrandAssetCounts {
  brandId: string;
  total: number;
  video: number;
}

export interface WorkspaceStats {
  /** Días seguidos con al menos una creación, hasta hoy o ayer. */
  streak: number;
  brands: BrandAssetCounts[];
  year: number;
  /** Creaciones por día `YYYY-MM-DD` del año pedido. */
  contributions: Record<string, number>;
  totalContributions: number;
}

/**
 * Nivel alcanzado con cierta cantidad de piezas.
 * @param total Piezas generadas en la marca.
 * @returns El nivel más alto cuyo mínimo se cumple.
 */
export function workspaceLevel(total: number): WorkspaceLevel {
  return [...WORKSPACE_LEVELS].reverse().find((level) => total >= level.from) ?? WORKSPACE_LEVELS[0];
}

/**
 * Ahorro estimado frente a una agencia.
 * @param counts Piezas totales y de video.
 * @returns Minutos y dólares ahorrados.
 */
export function agencySavings(counts: Pick<BrandAssetCounts, "total" | "video">): { minutes: number; usd: number } {
  const video = Math.min(counts.video, counts.total);
  const other = counts.total - video;
  return {
    minutes: other * AGENCY_RATES.image.minutes + video * AGENCY_RATES.video.minutes,
    usd: other * AGENCY_RATES.image.usd + video * AGENCY_RATES.video.usd,
  };
}

/**
 * Intensidad de una celda del heatmap.
 * @param count Creaciones del día.
 * @returns Nivel de 0 a 4.
 */
export function heatmapLevel(count: number): number {
  return HEATMAP_THRESHOLDS.reduce<number>((level, min, index) => (count >= min ? index : level), 0);
}

/**
 * Racha de días consecutivos con creaciones. Si hoy aún no hay, cuenta desde ayer.
 * @param activeDays Días `YYYY-MM-DD` con al menos una creación.
 * @param today Hoy en la zona del usuario, `YYYY-MM-DD`.
 * @returns Días seguidos; 0 si no hubo actividad ni hoy ni ayer.
 */
export function currentStreak(activeDays: Iterable<string>, today: string): number {
  const days = new Set(activeDays);
  const cursor = new Date(`${today}T00:00:00Z`);
  if (!days.has(today)) cursor.setUTCDate(cursor.getUTCDate() - 1);
  let streak = 0;
  while (days.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}
