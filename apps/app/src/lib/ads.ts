import "server-only";
import { type AdsProvider, adsProviderFromEnv } from "@chizpa/integrations";
import {
  type AdAccountRow,
  type AdCampaignRow,
  getAdAccount,
  getAdsConnection,
  normalizeCampaignStatus,
} from "@chizpa/publishing";
import {
  type AdAccountView,
  type AdCampaignView,
  type AdMetrics,
  type AdsRange,
  adsRangeSchema,
  type AdsStatusView,
  AppError,
} from "@chizpa/shared";
import { parseWith } from "./api";
import { isUuid } from "./access";
import { db } from "./db";
import { env } from "./env";

let cachedProvider: AdsProvider | undefined;

/** Proveedor de Meta Ads configurado (falso salvo `ADS_PROVIDER=zernio`). */
export function adsProvider(): AdsProvider {
  cachedProvider ??= adsProviderFromEnv(env());
  return cachedProvider;
}

/**
 * Cuenta publicitaria a la vista de la interfaz.
 * @param row Fila de `ad_accounts`.
 */
export function toAdAccountView(row: AdAccountRow): AdAccountView {
  return {
    id: row.id,
    externalId: row.externalId,
    name: row.name,
    currency: row.currency,
    timezone: row.timezone,
    minimumDailyBudget: row.minimumDailyBudget,
    billingVerified: row.billingVerified,
    pixelId: row.pixelId,
  };
}

/**
 * Campaña con métricas a la vista de la interfaz.
 * @param row Campaña con métricas del rango.
 */
export function toCampaignView(row: AdCampaignRow & AdMetrics): AdCampaignView {
  return {
    id: row.id,
    externalId: row.externalId,
    name: row.name,
    status: normalizeCampaignStatus(row.status),
    dailyBudget: row.dailyBudget,
    createdByChizpa: row.createdByChizpa,
    createdAt: row.createdAt.toISOString(),
    spendMinor: row.spendMinor,
    impressions: row.impressions,
    linkClicks: row.linkClicks,
  };
}

/**
 * Conexión y cuenta publicitaria de la marca.
 * @param brandId Marca.
 */
export async function adsStatus(brandId: string): Promise<AdsStatusView> {
  const [connection, account] = await Promise.all([getAdsConnection(db, brandId), getAdAccount(db, brandId)]);
  return {
    connection: connection ? { id: connection.id, status: connection.status, displayName: connection.displayName } : null,
    adAccount: account ? toAdAccountView(account) : null,
  };
}

/**
 * Rango `from`/`to` de la query.
 * @param params Query de la petición.
 * @throws AppError VALIDATION si falta o es inválido.
 */
export function rangeFromQuery(params: URLSearchParams): AdsRange {
  return parseWith(adsRangeSchema, { from: params.get("from"), to: params.get("to") });
}

/**
 * Valida un id de la URL.
 * @param id Valor recibido.
 * @param label Qué se buscaba, para el mensaje.
 * @throws AppError NOT_FOUND si no es un UUID.
 */
export function requireId(id: string, label: string): string {
  if (!isUuid(id)) throw new AppError("NOT_FOUND", `${label} no encontrado.`);
  return id;
}
