/**
 * Ciclo común de un job de generación: idempotencia, `processing`, éxito con
 * captura de créditos o fallo definitivo con liberación. Cada intento fallido
 * registra su costo.
 * Ver docs/plataforma/07-generacion-colas.md#ciclo-de-un-job-de-generación.
 */
import { collectUsage, emptyUsage, LAB_UNAVAILABLE_MESSAGE, LabError, LabUnavailableError } from "@chizpa/ai";
import { capture, release } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import type { AssetSnapshot } from "@chizpa/shared";
import { AppError } from "@chizpa/shared";
import { eq } from "drizzle-orm";
import { notifyAsset, notifyCredits, type WorkerDeps } from "../deps";
import { recordJobCost } from "./job-cost";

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

  const usage = emptyUsage();
  let result: GenerationResult;
  try {
    ({ result } = await collectUsage(() => generate(processing!), usage));
  } catch (error) {
    // Un intento fallido también consumió proveedor: se registra antes de reintentar o fallar.
    await recordJobCost(deps, job, processing!, usage, "failed");
    throw error;
  }
  await settleCapture(deps, job.reservationId);
  await notifyAsset(deps, job, snapshotOf({ ...processing!, status: "ready" }, result));
  await notifyCredits(deps, job.teamId);
  // El costo propio se registra al final: no retrasa que el usuario vea la pieza lista.
  await recordJobCost(deps, job, processing!, usage);
}

/**
 * Un error que repetir no arregla (Lab no disponible, modelo ausente del catálogo, saldo, precio o
 * contenido rechazado): el job falla de inmediato, sin gastar los reintentos de la cola.
 * @param error Error lanzado por el generador.
 */
export function isTerminalGenerationError(error: unknown): boolean {
  return error instanceof LabError && !error.retryable;
}

/**
 * Marca el asset como fallido y devuelve los créditos (último intento). Con Lab no disponible
 * guarda y notifica el mensaje fijo `LAB_UNAVAILABLE_MESSAGE` en vez del detalle técnico.
 * @param deps Dependencias.
 * @param job Datos del job.
 * @param error Causa.
 */
export async function failGeneration(deps: WorkerDeps, job: GenerationJob, error: unknown): Promise<void> {
  const unavailable = error instanceof LabUnavailableError;
  const message = unavailable ? LAB_UNAVAILABLE_MESSAGE : error instanceof Error ? error.message.slice(0, 500) : "Error desconocido";
  const [asset] = await deps.db
    .update(creativeAssets)
    .set({ status: "failed", error: message })
    .where(eq(creativeAssets.id, job.assetId))
    .returning();
  await release(deps.db, job.reservationId).catch((releaseError: unknown) => deps.log.warn({ releaseError }, "no se pudo liberar"));
  if (asset) await notifyAsset(deps, job, snapshotOf(asset, { error: unavailable ? LAB_UNAVAILABLE_MESSAGE : "generation_failed" }));
  await notifyCredits(deps, job.teamId);
}
