/** Registro del costo estimado del proveedor de cada intento de un job de generación. */
import { type LlmUsage, labCostMicros, labPricing, resolveLabCreditUsd } from "@chizpa/ai";
import { providerPricing, providerUnits, recordProviderCost } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import { eq } from "drizzle-orm";
import type { WorkerDeps } from "../deps";

const { creditReservations } = schema;
type ProviderCostOutcome = schema.ProviderCostOutcome;

/** Proveedor de video, que no pasa por el AI SDK. */
const VIDEO_PROVIDER = "fal";
/** Proveedor de imágenes WiwoLab (costo real informado por su API). */
const LAB_PROVIDER = "lab";

/** Fila del asset que interesa para estimar el costo. */
interface CostAsset {
  id: string;
  brandId: string;
  assetType: string;
  generationParams: Record<string, unknown> | null;
}

/**
 * Proveedor y modelo que atendieron el job: el modelo de texto medido, o la
 * ruta configurada de imagen o video.
 * @param deps Dependencias.
 * @param asset Asset generado.
 * @param usage Uso de modelos de lenguaje medido durante el job.
 */
function servedBy(deps: WorkerDeps, asset: CostAsset, usage: LlmUsage): { provider: string; model: string | null } {
  if (deps.ai.fake) return { provider: "fake", model: null };
  if (usage.externalCostMilli !== undefined) return { provider: LAB_PROVIDER, model: deps.ai.image.model };
  if (usage.calls > 0) return { provider: usage.provider ?? deps.ai.text.provider, model: usage.model };
  if (asset.assetType === "image") return { provider: deps.ai.image.provider, model: deps.ai.image.model };
  if (asset.assetType === "video") return { provider: VIDEO_PROVIDER, model: null };
  return { provider: deps.ai.text.provider, model: deps.ai.text.model };
}

/**
 * Guarda el costo estimado del proveedor del job. Nunca falla el job: si no se
 * puede registrar (precios mal configurados, base caída) lo avisa en el log y
 * el asset se entrega igual.
 * @param deps Dependencias.
 * @param job Job completado (reserva y equipo).
 * @param asset Asset generado.
 * @param usage Tokens medidos durante la generación.
 * @param outcome `failed` para un intento fallido: cuenta solo los tokens medidos
 *   (el proveedor no entregó imagen o video facturable) y no registra créditos.
 */
export async function recordJobCost(deps: WorkerDeps, job: { reservationId: string; teamId: string }, asset: CostAsset, usage: LlmUsage, outcome: ProviderCostOutcome = "succeeded"): Promise<void> {
  try {
    const [reservation] = await deps.db.select({ operation: creditReservations.operation, amount: creditReservations.amountHundredths }).from(creditReservations).where(eq(creditReservations.id, job.reservationId));
    if (!reservation) return;
    const { provider, model } = servedBy(deps, asset, usage);
    const units = outcome === "failed" ? 0 : providerUnits(reservation.operation, asset.generationParams);
    const measured = provider === "fake" ? { units: 0, inputTokens: 0, outputTokens: 0 } : { units, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
    // Lab informa lo que cobró: ese costo real reemplaza la estimación por imagen y su job queda anotado para reconciliar.
    const external =
      provider === LAB_PROVIDER && usage.externalCostMilli !== undefined
        ? { externalCostMicros: labCostMicros(usage.externalCostMilli, await resolveLabCreditUsd(labPricing(), model)), externalCostMilli: usage.externalCostMilli, externalJobId: usage.externalJobId }
        : {};
    await recordProviderCost(
      deps.db,
      { reservationId: job.reservationId, teamId: job.teamId, brandId: asset.brandId, assetId: asset.id, operation: reservation.operation, provider, model, creditsHundredths: reservation.amount, outcome, ...measured, ...external },
      providerPricing(),
    );
  } catch (error) {
    deps.log.warn({ err: error, reservationId: job.reservationId }, "no se pudo registrar el costo del proveedor");
  }
}
