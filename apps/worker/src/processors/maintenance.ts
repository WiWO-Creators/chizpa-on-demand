/**
 * Tareas periódicas: reservas vencidas, grants vencidos, créditos de plan,
 * bonus diario (00:05 UTC),
 * purga de la papelera de la Library y retención de errores y eventos de producto.
 */
import { expire, grantDailyBonuses, grantDuePlanCredits, releaseStale } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import type { MaintenanceJob } from "@chizpa/jobs";
import { purgeOldObservability, retentionDaysFromEnv } from "@chizpa/observability";
import { TRASH_RETENTION_DAYS } from "@chizpa/shared";
import { and, inArray, isNotNull, lt } from "drizzle-orm";
import type { WorkerDeps } from "../deps";
import { runLabBalanceCheck, runLabReconcile } from "./lab-reconcile";

/** Cada cuánto corre cada tarea (patrón cron con segundos). */
export const MAINTENANCE_SCHEDULE: Record<MaintenanceJob["task"], string> = {
  "release-stale": "0 */5 * * * *",
  "expire-grants": "0 */15 * * * *",
  "plan-credits": "0 7 * * * *",
  "daily-bonus": "0 5 0 * * *",
  "purge-trash": "0 30 3 * * *",
  "purge-observability": "0 40 3 * * *",
  // Solo hacen algo con Lab activo (IMAGE_MODEL=lab:*); apagados no consultan nada.
  "lab-reconcile": "0 15 4 * * *",
  "lab-balance-check": "0 10 * * * *",
};

const PURGE_BATCH = 500;

/**
 * Borra definitivamente los assets que superaron la retención de la papelera,
 * por lotes, junto con sus archivos.
 * @param deps Dependencias.
 * @param now Momento de referencia.
 * @returns Cantidad borrada.
 */
export async function purgeTrash(deps: WorkerDeps, now: Date): Promise<number> {
  const { creativeAssets } = schema;
  const cutoff = new Date(now.getTime() - TRASH_RETENTION_DAYS * 86_400_000);
  let total = 0;
  for (;;) {
    const batch = await deps.db
      .select({ id: creativeAssets.id, fileKey: creativeAssets.fileKey, thumbKey: creativeAssets.thumbKey })
      .from(creativeAssets)
      .where(and(isNotNull(creativeAssets.deletedAt), lt(creativeAssets.deletedAt, cutoff)))
      .limit(PURGE_BATCH);
    if (batch.length === 0) return total;
    const keys = batch.flatMap((row) => [row.fileKey, row.thumbKey]).filter((key): key is string => Boolean(key));
    if (keys.length > 0) await deps.storage.remove(keys);
    await deps.db.delete(creativeAssets).where(inArray(creativeAssets.id, batch.map((row) => row.id)));
    total += batch.length;
  }
}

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
    case "daily-bonus":
      return grantDailyBonuses(deps.db, now);
    case "purge-trash":
      return purgeTrash(deps, now);
    case "purge-observability": {
      const { errors, events } = await purgeOldObservability(deps.db, retentionDaysFromEnv(), now);
      return errors + events;
    }
    case "lab-reconcile":
      return runLabReconcile(deps, process.env, now);
    case "lab-balance-check":
      return runLabBalanceCheck(deps);
  }
}
