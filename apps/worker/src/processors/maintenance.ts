/** Tareas periódicas de créditos: reservas vencidas, grants vencidos y créditos de plan. */
import { expire, grantDuePlanCredits, releaseStale } from "@chizpa/credits";
import type { MaintenanceJob } from "@chizpa/jobs";
import type { WorkerDeps } from "../deps";

/** Cada cuánto corre cada tarea (patrón cron con segundos). */
export const MAINTENANCE_SCHEDULE: Record<MaintenanceJob["task"], string> = {
  "release-stale": "0 */5 * * * *",
  "expire-grants": "0 */15 * * * *",
  "plan-credits": "0 7 * * * *",
};

/**
 * Ejecuta una tarea de mantenimiento.
 * @param deps Dependencias.
 * @param job Tarea.
 * @returns Cantidad afectada, para el log.
 */
export async function processMaintenance(deps: WorkerDeps, job: MaintenanceJob): Promise<number> {
  const now = new Date();
  switch (job.task) {
    case "release-stale":
      return releaseStale(deps.db, now);
    case "expire-grants":
      return expire(deps.db, now);
    case "plan-credits":
      return grantDuePlanCredits(deps.db, now);
  }
}
