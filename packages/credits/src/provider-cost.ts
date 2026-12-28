/**
 * Costo estimado del proveedor por job de generación (base del panel de margen).
 * Los precios son estimaciones configurables, no facturas: se ajustan con
 * `PROVIDER_PRICING_JSON` sin tocar el código y deben revisarse contra las
 * tarifas oficiales de cada proveedor.
 */
import { type Database, schema } from "@chizpa/db";
import { eq, isNull } from "drizzle-orm";

/** Millonésimas de dólar por dólar. */
export const MICROS_PER_USD = 1_000_000;

/** Precio de tokens de un modelo, en USD por millón. */
export interface TokenPrice {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

/** Tabla de precios: tokens por modelo y unidades (imagen o segundo de video) por operación. */
export interface ProviderPricing {
  /** Precio de un modelo por su id; `default` se usa si no figura. */
  tokens: Record<string, TokenPrice> & { default: TokenPrice };
  /** USD por unidad para una operación exacta (`video_broll`…); tiene prioridad sobre las categorías. */
  unitUsd: Record<string, number>;
  /** USD por imagen generada. */
  imageUsd: number;
  /** USD por segundo de video (o por video si la operación se cobra por pieza). */
  videoSecondUsd: number;
}

/** Precios por defecto (estimaciones, ver el encabezado). */
export const DEFAULT_PROVIDER_PRICING: ProviderPricing = {
  tokens: { default: { inputPerMillionUsd: 1, outputPerMillionUsd: 4 } },
  unitUsd: {},
  imageUsd: 0.04,
  videoSecondUsd: 0.15,
};

/** Operaciones de crédito que generan una imagen. */
const IMAGE_OPERATION = /^(image_|social_media_|chat_image|chat_edit|influencer_|asset_clone)/;
/** Operaciones de crédito que generan o transforman video. */
const VIDEO_OPERATION = /^video_/;
/** Operaciones de crédito de video que se cobran por pieza y no por segundo. */
const PER_PIECE_VIDEO = new Set(["video_image_to_video", "video_add_subtitles"]);

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Lee la tabla de precios; `PROVIDER_PRICING_JSON` sobrescribe campos sueltos
 * (por ejemplo `{"imageUsd":0.02,"tokens":{"grok-4.3":{"inputPerMillionUsd":1.25,"outputPerMillionUsd":2.5}}}`).
 * @param env Variables de entorno (por defecto `process.env`).
 * @returns Precios combinados con los valores por defecto.
 * @throws Error si el JSON es inválido o trae precios negativos o no numéricos.
 */
export function providerPricing(env: Record<string, string | undefined> = process.env): ProviderPricing {
  const raw = env.PROVIDER_PRICING_JSON?.trim();
  if (!raw) return DEFAULT_PROVIDER_PRICING;
  let override: Partial<ProviderPricing>;
  try {
    override = JSON.parse(raw) as Partial<ProviderPricing>;
  } catch {
    throw new Error("PROVIDER_PRICING_JSON no es un JSON válido");
  }
  const tokens = { ...DEFAULT_PROVIDER_PRICING.tokens, ...override.tokens };
  const unitUsd = { ...DEFAULT_PROVIDER_PRICING.unitUsd, ...override.unitUsd };
  const prices = [...Object.values(tokens).flatMap((p) => [p?.inputPerMillionUsd, p?.outputPerMillionUsd]), ...Object.values(unitUsd), override.imageUsd ?? 0, override.videoSecondUsd ?? 0];
  if (!prices.every(isNumber)) throw new Error("PROVIDER_PRICING_JSON tiene precios inválidos (deben ser números no negativos)");
  return { tokens, unitUsd, imageUsd: override.imageUsd ?? DEFAULT_PROVIDER_PRICING.imageUsd, videoSecondUsd: override.videoSecondUsd ?? DEFAULT_PROVIDER_PRICING.videoSecondUsd };
}

/**
 * Unidades que factura el proveedor por un job.
 * @param operation Operación de crédito.
 * @param params `generation_params` del asset (para la duración del video).
 * @returns Segundos de video si se cobra por segundo; 1 en los demás casos.
 */
export function providerUnits(operation: string, params: Record<string, unknown> | null): number {
  if (!VIDEO_OPERATION.test(operation) || PER_PIECE_VIDEO.has(operation)) return 1;
  const seconds = Number(params?.durationSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 1;
}

/** Entrada del cálculo de costo de un job. */
export interface CostInput {
  operation: string;
  units: number;
  inputTokens: number;
  outputTokens: number;
  /** Id del modelo de texto usado, para elegir su precio de tokens. */
  model: string | null;
  /** Costo real facturado por un proveedor externo (Lab), en millonésimas de dólar; reemplaza el precio por unidad estimado. */
  externalCostMicros?: number;
}

/**
 * Costo estimado de un job en millonésimas de dólar.
 * @param input Operación, unidades y tokens consumidos.
 * @param pricing Tabla de precios (por defecto la del entorno).
 * @returns Entero ≥ 0.
 */
export function estimateCostMicros(input: CostInput, pricing: ProviderPricing = DEFAULT_PROVIDER_PRICING): number {
  const token = (input.model ? pricing.tokens[input.model] : undefined) ?? pricing.tokens.default;
  const tokensUsd = (input.inputTokens * token.inputPerMillionUsd + input.outputTokens * token.outputPerMillionUsd) / 1_000_000;
  const exact = pricing.unitUsd[input.operation];
  let unitUsd = 0;
  if (input.externalCostMicros !== undefined) unitUsd = input.externalCostMicros / MICROS_PER_USD;
  else if (exact !== undefined) unitUsd = exact * input.units;
  else if (VIDEO_OPERATION.test(input.operation)) unitUsd = pricing.videoSecondUsd * input.units;
  else if (IMAGE_OPERATION.test(input.operation)) unitUsd = pricing.imageUsd * input.units;
  return Math.round((tokensUsd + unitUsd) * MICROS_PER_USD);
}

/** Datos de un costo propio sin cobro al usuario (por ejemplo la revisión de una imagen). */
export interface SupportCostRecord extends CostInput {
  teamId: string;
  brandId: string;
  assetId: string;
  provider: string;
}

/**
 * Registra un costo propio de un asset (sin reserva de créditos) una sola vez
 * por asset y operación: un reintento no suma de nuevo.
 * @param db Conexión.
 * @param record Costo medido.
 * @param pricing Tabla de precios.
 * @returns Costo estimado en millonésimas de dólar.
 */
export async function recordSupportCost(db: Database, record: SupportCostRecord, pricing: ProviderPricing = DEFAULT_PROVIDER_PRICING): Promise<number> {
  const costMicros = estimateCostMicros(record, pricing);
  await db
    .insert(schema.providerCosts)
    .values({
      reservationId: null,
      teamId: record.teamId,
      brandId: record.brandId,
      assetId: record.assetId,
      operation: record.operation,
      provider: record.provider,
      model: record.model,
      units: record.units,
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      costMicros,
      creditsHundredths: 0,
    })
    .onConflictDoNothing({ target: [schema.providerCosts.assetId, schema.providerCosts.operation], where: isNull(schema.providerCosts.reservationId) });
  return costMicros;
}

/** Datos de un job terminado para registrar su costo. */
export interface ProviderCostRecord extends CostInput {
  reservationId: string;
  teamId: string;
  brandId: string | null;
  assetId: string | null;
  provider: string;
  creditsHundredths: number;
  /** Resultado del intento; por defecto `succeeded`. Un `failed` no registra créditos cobrados. */
  outcome?: schema.ProviderCostOutcome;
  /** Job del proveedor externo (Lab) que originó el costo; permite reconciliarlo con su ledger. */
  externalJobId?: string;
  /** Cobro del proveedor externo en milésimas de su crédito (`chargedMilli`). */
  externalCostMilli?: number;
}

/**
 * Registra el costo de un intento del job. El éxito se guarda una sola vez por
 * reserva (un reintento o un job duplicado no suma de nuevo); cada intento
 * fallido se guarda aparte, sin créditos, porque consumió proveedor igualmente.
 * @param db Conexión.
 * @param record Intento terminado.
 * @param pricing Tabla de precios.
 * @returns Costo registrado en millonésimas de dólar.
 */
export async function recordProviderCost(db: Database, record: ProviderCostRecord, pricing: ProviderPricing = DEFAULT_PROVIDER_PRICING): Promise<number> {
  const costMicros = estimateCostMicros(record, pricing);
  const outcome = record.outcome ?? "succeeded";
  const insert = db
    .insert(schema.providerCosts)
    .values({
      reservationId: record.reservationId,
      teamId: record.teamId,
      brandId: record.brandId,
      assetId: record.assetId,
      operation: record.operation,
      provider: record.provider,
      model: record.model,
      units: record.units,
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      costMicros,
      creditsHundredths: outcome === "failed" ? 0 : record.creditsHundredths,
      outcome,
      externalJobId: record.externalJobId ?? null,
      externalCostMilli: record.externalCostMilli ?? null,
    });
  if (outcome === "failed") await insert;
  else await insert.onConflictDoNothing({ target: schema.providerCosts.reservationId, where: eq(schema.providerCosts.outcome, "succeeded") });
  return costMicros;
}
