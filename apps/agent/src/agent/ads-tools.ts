/**
 * Herramientas de Meta Ads del agente. Leen campañas y métricas, pausan o
 * reanudan (vía worker) y preparan borradores; lanzar es siempre un clic del
 * usuario en el asistente de la vista Ads.
 */
import {
  adsStatsInRange,
  createAdDraft,
  getAdAccount,
  getAdCampaign,
  getAdsConnection,
  listCampaignsWithMetrics,
  normalizeCampaignStatus,
  requireAdAccount,
} from "@chizpa/publishing";
import {
  AD_CALLS_TO_ACTION,
  AD_HEADLINE_MAX,
  AD_MAX_CREATIVES,
  AD_PRIMARY_TEXT_MAX,
  AppError,
  lastDaysRange,
  TIMEZONE_COUNTRIES,
} from "@chizpa/shared";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { approvalField, consumeApproval, requestApproval, toolCall } from "./approvals";
import type { TurnContext } from "./tools";

const MAX_DAYS = 90;
const daysSchema = z.object({ days: z.number().int().min(1).max(MAX_DAYS).default(7) });
const NOT_CONNECTED = {
  status: "not_connected",
  message: "Meta Ads no está conectado o falta elegir la cuenta publicitaria. Ofrece connect_account con meta_ads.",
} as const;

/** Monto en unidades menores → unidades de la moneda, con dos decimales. */
const toUnits = (minor: number) => Math.round(minor) / 100;

/**
 * Ejecuta y convierte los errores de dominio en un resultado legible para el modelo.
 * @param run Operación.
 * @returns Resultado o `{status:"error"}`.
 */
async function adsResult<T>(run: () => Promise<T>): Promise<T | { status: "error"; code: string; message: string }> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError) return { status: "error", code: error.code, message: error.message };
    throw error;
  }
}

/**
 * Cuenta publicitaria lista para leer, o `null` si falta conexión o cuenta.
 * @param ctx Contexto del turno.
 */
async function readyAccount(ctx: TurnContext) {
  const [connection, account] = await Promise.all([getAdsConnection(ctx.deps.db, ctx.brand.id), getAdAccount(ctx.deps.db, ctx.brand.id)]);
  return connection?.status === "connected" && account ? account : null;
}

/**
 * Tools de Meta Ads.
 * @param ctx Contexto del turno.
 */
export function adsTools(ctx: TurnContext): ToolSet {
  const { db, queues } = ctx.deps;
  return {
    list_ad_campaigns: tool({
      description: "Campañas de Meta Ads de la marca con gasto, impresiones y clics de los últimos N días (zona de la cuenta). Montos en la moneda de la cuenta.",
      inputSchema: daysSchema,
      execute: async ({ days }) => {
        const account = await readyAccount(ctx);
        if (!account) return NOT_CONNECTED;
        const range = lastDaysRange(days, account.timezone ?? "UTC");
        const campaigns = await listCampaignsWithMetrics(db, account.id, range);
        return {
          account: { name: account.name, currency: account.currency, billingVerified: account.billingVerified, hasPixel: Boolean(account.pixelId) },
          range,
          campaigns: campaigns.map((campaign) => ({
            id: campaign.id,
            name: campaign.name,
            status: normalizeCampaignStatus(campaign.status),
            dailyBudget: campaign.dailyBudget,
            spend: toUnits(campaign.spendMinor),
            impressions: campaign.impressions,
            linkClicks: campaign.linkClicks,
          })),
        };
      },
    }),
    get_ads_stats: tool({
      description: "Totales y gasto diario de Meta Ads de los últimos N días: gasto, impresiones, clics, CPC y CPM.",
      inputSchema: daysSchema,
      execute: async ({ days }) => {
        const account = await readyAccount(ctx);
        if (!account) return NOT_CONNECTED;
        const range = lastDaysRange(days, account.timezone ?? "UTC");
        const { summary, daily } = await adsStatsInRange(db, account.id, range);
        return {
          currency: account.currency,
          range,
          spend: toUnits(summary.spendMinor),
          impressions: summary.impressions,
          linkClicks: summary.linkClicks,
          cpc: summary.linkClicks > 0 ? toUnits(summary.spendMinor / summary.linkClicks) : null,
          cpm: summary.impressions > 0 ? toUnits((summary.spendMinor / summary.impressions) * 1000) : null,
          daily: daily.map((day) => ({ day: day.day, spend: toUnits(day.spendMinor), linkClicks: day.linkClicks })),
        };
      },
    }),
    update_ad_campaign_status: tool({
      description:
        "Pausa o reanuda una campaña de Meta Ads. Úsala SOLO si el usuario lo pidió explícitamente en este turno; nunca por iniciativa propia ni en tareas programadas. Pausar es inmediato; activar (gasta presupuesto) muestra una confirmación y, cuando el usuario la acepte, vuelve a llamarla con el approvalId. El cambio se aplica en segundo plano.",
      inputSchema: z.object({ campaignId: z.uuid(), status: z.enum(["active", "paused"]), ...approvalField }),
      execute: (input) =>
        adsResult(async () => {
          const { campaignId, status } = input;
          await requireAdAccount(db, ctx.brand.id);
          const campaign = await getAdCampaign(db, ctx.brand.id, campaignId);
          if (status === "active") {
            const { call, approvalId } = toolCall("update_ad_campaign_status", input);
            if (!approvalId || !(await consumeApproval(ctx, approvalId, "launch_ad", call))) {
              return requestApproval(ctx, "launch_ad", call, `Activar la campaña «${campaign.name}» de Meta Ads`);
            }
          }
          await queues.ads.add("status", { kind: "status", brandId: ctx.brand.id, campaignId, status });
          return { status: "queued", campaign: campaign.name, requested: status };
        }),
    }),
    create_ad_draft: tool({
      description:
        "Prepara un borrador de campaña de Meta Ads con creativos de la Library (ids de search_assets) y textos propuestos. No lanza nada: el usuario lo revisa y lanza desde el enlace devuelto. No inventes presupuesto: si el usuario no lo dio, déjalo vacío.",
      inputSchema: z.object({
        name: z.string().trim().max(200).default(""),
        assetIds: z.array(z.uuid()).min(1).max(AD_MAX_CREATIVES),
        primaryText: z.string().trim().max(AD_PRIMARY_TEXT_MAX).default(""),
        headline: z.string().trim().max(AD_HEADLINE_MAX).default(""),
        callToAction: z.enum(AD_CALLS_TO_ACTION).default("LEARN_MORE"),
        url: z.string().trim().max(2_000).default(""),
        dailyBudget: z.number().int().positive().max(1_000_000).nullable().default(null),
        countries: z.array(z.string().regex(/^[A-Z]{2}$/)).max(50).optional(),
      }),
      execute: (input) =>
        adsResult(async () => {
          if (!(await readyAccount(ctx))) return NOT_CONNECTED;
          const fallbackCountry = TIMEZONE_COUNTRIES[ctx.brand.timezone];
          const draft = await createAdDraft(db, ctx.brand.id, ctx.userId, {
            name: input.name,
            dailyBudget: input.dailyBudget,
            countries: input.countries ?? (fallbackCountry ? [fallbackCountry] : []),
            creatives: input.assetIds.map((assetId) => ({
              assetId,
              primaryText: input.primaryText,
              headline: input.headline,
              callToAction: input.callToAction,
              url: input.url,
            })),
          });
          return {
            status: "draft_created",
            draftId: draft.id,
            reviewUrl: `/workspace/${ctx.brand.id}/ads?draft=${draft.id}`,
            message: "Pide al usuario que abra el enlace para revisar y lanzar; el lanzamiento solo lo confirma él.",
          };
        }),
    }),
  };
}
