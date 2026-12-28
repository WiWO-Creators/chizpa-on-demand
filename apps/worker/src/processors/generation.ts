/**
 * Ciclo común de un job de generación: idempotencia, `processing`, éxito con
 * captura de créditos o fallo definitivo con liberación.
 * Ver docs/plataforma/07-generacion-colas.md#ciclo-de-un-job-de-generación.
 */
import { capture, release } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import type { AssetSnapshot } from "@chizpa/shared";
import { AppError } from "@chizpa/shared";
import { eq } from "drizzle-orm";
import { notifyAsset, notifyCredits, type WorkerDeps } from "../deps";

const { creativeAssets } = schema;
type AssetRow = typeof creativeAssets.$inferSelect;

/** Datos mínimos de un job de generación. */
export interface GenerationJob {
  assetId: string;
  reservationId: string;
  teamId: string;
  threadId: string | null;
  itemId: string | null;
}

/** Resultado que el generador concreto guarda y muestra. */
export type GenerationResult = Omit<AssetSnapshot, "id" | "type" | "status">;

/**
 * Snapshot del asset para el hilo.
 * @param asset Fila.
 * @param extra Campos adicionales.
 */
export function snapshotOf(asset: AssetRow, extra: Partial<AssetSnapshot> = {}): AssetSnapshot {
  return { id: asset.id, type: asset.assetType, status: asset.status, aspectRatio: asset.aspectRatio ?? undefined, title: asset.title ?? undefined, ...extra };
}

/**
 * Captura la reserva ignorando el conflicto de una reserva ya liberada por
 * vencimiento (el trabajo se entrega igual, sin cobro).
 */
async function settleCapture(deps: WorkerDeps, reservationId: string): Promise<void> {
  try {
    await capture(deps.db, reservationId);
  } catch (error) {
    if (!(error instanceof AppError && error.code === "CONFLICT")) throw error;
    deps.log.warn({ reservationId }, "reserva liberada antes de capturar");
  }
}

/**
 * Ejecuta un job de generación.
 * @param deps Dependencias.
 * @param job Datos del job.
 * @param generate Genera, sube y devuelve lo que se muestra en el hilo.
 */
export async function runGeneration(
  deps: WorkerDeps,
  job: GenerationJob,
  generate: (asset: AssetRow) => Promise<GenerationResult>,
): Promise<void> {
  const [asset] = await deps.db.select().from(creativeAssets).where(eq(creativeAssets.id, job.assetId));
  if (!asset || asset.deletedAt) {
    await release(deps.db, job.reservationId).catch(() => undefined);
    return;
  }
  if (asset.status === "ready") {
    await settleCapture(deps, job.reservationId);
    return;
  }
  const [processing] = await deps.db.update(creativeAssets).set({ status: "processing" }).where(eq(creativeAssets.id, asset.id)).returning();
  await notifyAsset(deps, job, snapshotOf(processing!));

  const result = await generate(processing!);
  await settleCapture(deps, job.reservationId);
  await notifyAsset(deps, job, snapshotOf({ ...processing!, status: "ready" }, result));
  await notifyCredits(deps, job.teamId);
}

/**
 * Marca el asset como fallido y devuelve los créditos (último intento).
 * @param deps Dependencias.
 * @param job Datos del job.
 * @param error Causa.
 */
export async function failGeneration(deps: WorkerDeps, job: GenerationJob, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message.slice(0, 500) : "Error desconocido";
  const [asset] = await deps.db
    .update(creativeAssets)
    .set({ status: "failed", error: message })
    .where(eq(creativeAssets.id, job.assetId))
    .returning();
  await release(deps.db, job.reservationId).catch((releaseError: unknown) => deps.log.warn({ releaseError }, "no se pudo liberar"));
  if (asset) await notifyAsset(deps, job, snapshotOf(asset, { error: "generation_failed" }));
  await notifyCredits(deps, job.teamId);
}
