/**
 * Meta Ads vía Zernio. En desarrollo y pruebas se usa un proveedor falso que
 * nunca toca cuentas publicitarias reales.
 */
import { createHash, randomUUID } from "node:crypto";
import { SocialProviderError } from "./social";

/** Cuenta publicitaria que alcanza una conexión de Meta Ads. */
export interface AdAccountInfo {
  id: string;
  name: string;
  currency: string;
  timezone: string | null;
  /** Mínimo diario en unidades enteras de `currency`. */
  minimumDailyBudget: number;
  selectable: boolean;
  unusableReason: string | null;
}

export interface AdCreativeSpec {
  name: string;
  headline: string;
  body: string;
  media: { type: "image"; url: string } | { type: "video"; url: string; thumbnailUrl: string | null };
  linkUrl: string;
  callToAction: string;
}

export interface AdLaunchSpec {
  /** Conexión `metaads` en Zernio. */
  connectionId: string;
  adAccountId: string;
  name: string;
  adSetName: string;
  /** Agrega el conjunto a esta campaña en vez de crear una nueva. */
  existingCampaignId: string | null;
  goal: "traffic" | "conversions";
  /** Unidades enteras de la moneda de la cuenta. */
  dailyBudget: number;
  countries: string[];
  creatives: AdCreativeSpec[];
  pixelId: string | null;
  /** Evita duplicar la campaña si el pedido se reintenta. */
  idempotencyKey: string;
}

export interface AdLaunchResult {
  campaignId: string;
  adSetId: string;
  adIds: string[];
}

/** Métricas de un día por campaña; montos en unidades (no centavos). */
export interface CampaignDayMetrics {
  campaignId: string;
  name: string;
  status: string;
  spend: number;
  impressions: number;
  clicks: number;
}

export interface AdsProvider {
  readonly name: "zernio" | "fake";
  listAdAccounts(connectionId: string): Promise<AdAccountInfo[]>;
  /** Crea campaña, conjunto y anuncios en pausa; activar es un paso aparte. */
  launch(spec: AdLaunchSpec): Promise<AdLaunchResult>;
  setCampaignStatus(campaignId: string, status: "active" | "paused"): Promise<void>;
  /**
   * Métricas de un día (`YYYY-MM-DD`). `known` son las campañas propias: el
   * proveedor falso las usa para inventar datos estables.
   */
  dayMetrics(input: {
    connectionId: string;
    adAccountId: string;
    day: string;
    known: { externalId: string; name: string; status: string; createdAt: Date }[];
  }): Promise<CampaignDayMetrics[]>;
}

export interface ZernioAdsOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  fetch?: typeof fetch;
}

interface ZernioTreeCampaign {
  platformCampaignId: string;
  campaignName: string;
  status: string;
  metrics?: { spend?: number; impressions?: number; clicks?: number };
}

/**
 * Cliente de la API de anuncios de Zernio (`/v1/ads/*`).
 * @param options Clave, URL base y timeout.
 */
export function createZernioAdsProvider(options: ZernioAdsOptions): AdsProvider {
  const doFetch = options.fetch ?? fetch;

  async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const response = await doFetch(`${options.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${options.apiKey}`, ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
      throw new SocialProviderError(detail?.message ?? detail?.error ?? `Zernio respondió ${response.status}`, response.status);
    }
    return (await response.json()) as T;
  }

  return {
    name: "zernio",
    async listAdAccounts(connectionId) {
      const { accounts } = await call<{ accounts: (Omit<AdAccountInfo, "timezone"> & { timezoneName?: string })[] }>(
        "GET",
        `/v1/ads/accounts?${new URLSearchParams({ accountId: connectionId })}`,
      );
      return accounts.map(({ timezoneName, ...account }) => ({ ...account, timezone: timezoneName ?? null }));
    },
    async launch(spec) {
      const result = await call<{ platformCampaignId: string; platformAdSetId: string; ads: { _id: string }[] }>(
        "POST",
        "/v1/ads/create",
        {
          accountId: spec.connectionId,
          adAccountId: spec.adAccountId,
          name: spec.name,
          adSetName: spec.adSetName,
          ...(spec.existingCampaignId ? { existingCampaignId: spec.existingCampaignId } : {}),
          goal: spec.goal,
          budgetAmount: spec.dailyBudget,
          budgetType: "daily",
          countries: spec.countries,
          status: "PAUSED",
          ...(spec.pixelId ? { tracking: { pixelId: spec.pixelId } } : {}),
          creatives: spec.creatives.map((creative) => ({
            name: creative.name,
            headline: creative.headline,
            body: creative.body,
            linkUrl: creative.linkUrl,
            callToAction: creative.callToAction,
            ...(creative.media.type === "image"
              ? { imageUrl: creative.media.url }
              : { video: { url: creative.media.url, thumbnailUrl: creative.media.thumbnailUrl ?? undefined } }),
          })),
        },
        { "Idempotency-Key": spec.idempotencyKey },
      );
      return { campaignId: result.platformCampaignId, adSetId: result.platformAdSetId, adIds: result.ads.map((ad) => ad._id) };
    },
    async setCampaignStatus(campaignId, status) {
      await call("PUT", `/v1/ads/campaigns/${encodeURIComponent(campaignId)}/status`, { status, platform: "facebook" });
    },
    async dayMetrics({ connectionId, adAccountId, day }) {
      const query = new URLSearchParams({ accountId: connectionId, adAccountId, fromDate: day, toDate: day, limit: "20" });
      const campaigns: ZernioTreeCampaign[] = [];
      for (let page = 1; page <= 50; page += 1) {
        query.set("page", String(page));
        const body = await call<{ campaigns: ZernioTreeCampaign[]; pagination?: { pages?: number } }>("GET", `/v1/ads/tree?${query}`);
        campaigns.push(...body.campaigns);
        if (page >= (body.pagination?.pages ?? 1)) break;
      }
      return campaigns.map((campaign) => ({
        campaignId: campaign.platformCampaignId,
        name: campaign.campaignName,
        status: campaign.status,
        spend: campaign.metrics?.spend ?? 0,
        impressions: campaign.metrics?.impressions ?? 0,
        clicks: campaign.metrics?.clicks ?? 0,
      }));
    },
  };
}

/**
 * Número estable en [0, 1) a partir de un texto.
 * @param seed Semilla.
 */
function unit(seed: string): number {
  return createHash("sha256").update(seed).digest().readUInt32BE(0) / 2 ** 32;
}

/**
 * Proveedor de desarrollo: una cuenta de demo en USD y métricas inventadas de
 * forma determinista para las campañas activas.
 */
export function createFakeAdsProvider(): AdsProvider {
  return {
    name: "fake",
    async listAdAccounts(connectionId) {
      const suffix = createHash("sha256").update(connectionId).digest("hex").slice(0, 10);
      return [
        {
          id: `act_${suffix}`,
          name: "Cuenta de demo",
          currency: "USD",
          timezone: "America/Santiago",
          minimumDailyBudget: 1,
          selectable: true,
          unusableReason: null,
        },
        {
          id: `act_${suffix}9`,
          name: "Cuenta sin facturación",
          currency: "USD",
          timezone: "America/Santiago",
          minimumDailyBudget: 1,
          selectable: false,
          unusableReason: "Sin método de pago",
        },
      ];
    },
    async launch(spec) {
      const id = randomUUID().replace(/-/g, "").slice(0, 15);
      return { campaignId: spec.existingCampaignId ?? `fake-c${id}`, adSetId: `fake-s${id}`, adIds: spec.creatives.map((_, index) => `fake-a${id}${index}`) };
    },
    async setCampaignStatus() {},
    async dayMetrics({ day, known }) {
      const end = new Date(`${day}T23:59:59Z`);
      return known
        .filter((campaign) => campaign.status === "active" && campaign.createdAt <= end)
        .map((campaign) => {
          const impressions = Math.round(800 + unit(`${campaign.externalId}:${day}:i`) * 4_000);
          const clicks = Math.round(impressions * (0.01 + unit(`${campaign.externalId}:${day}:c`) * 0.02));
          return {
            campaignId: campaign.externalId,
            name: campaign.name,
            status: campaign.status,
            spend: Math.round((2 + unit(`${campaign.externalId}:${day}:s`) * 8) * 100) / 100,
            impressions,
            clicks,
          };
        });
    },
  };
}
