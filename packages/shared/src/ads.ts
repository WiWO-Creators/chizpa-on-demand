import { z } from "zod";

/** Límites del anuncio (los de Meta y los del asistente de Holo). */
export const AD_PRIMARY_TEXT_MAX = 500;
export const AD_HEADLINE_MAX = 255;
export const AD_MAX_CREATIVES = 5;
/** Rango máximo de las estadísticas, en días. */
export const ADS_MAX_RANGE_DAYS = 366;

export const AD_CALLS_TO_ACTION = [
  "LEARN_MORE",
  "SHOP_NOW",
  "SIGN_UP",
  "BOOK_NOW",
  "CONTACT_US",
  "GET_OFFER",
  "GET_QUOTE",
  "SUBSCRIBE",
  "WATCH_MORE",
  "DOWNLOAD",
] as const;
export type AdCallToAction = (typeof AD_CALLS_TO_ACTION)[number];

/** Optimización del conjunto: clics al sitio o un evento del pixel. */
export const AD_OPTIMIZATIONS = ["link_clicks", "lead", "purchase", "complete_registration"] as const;
export type AdOptimization = (typeof AD_OPTIMIZATIONS)[number];

export const AD_CAMPAIGN_STATUSES = [
  "active",
  "paused",
  "pending_review",
  "rejected",
  "with_issues",
  "billing_required",
  "completed",
  "archived",
  "deleted",
  "unknown",
] as const;
export type AdCampaignStatus = (typeof AD_CAMPAIGN_STATUSES)[number];

/**
 * Países de la UE/EEE: Meta exige beneficiario y pagador (DSA) para mostrar
 * anuncios ahí, así que el asistente los excluye.
 */
export const EU_EEA_COUNTRIES = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT",
  "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO",
] as const;

/** País por defecto según la zona horaria de la marca (el asistente lo deja editar). */
export const TIMEZONE_COUNTRIES: Record<string, string> = {
  "America/Santiago": "CL",
  "America/Argentina/Buenos_Aires": "AR",
  "America/Bogota": "CO",
  "America/Lima": "PE",
  "America/Mexico_City": "MX",
  "America/Monterrey": "MX",
  "America/Tijuana": "MX",
  "America/Caracas": "VE",
  "America/Guayaquil": "EC",
  "America/La_Paz": "BO",
  "America/Asuncion": "PY",
  "America/Montevideo": "UY",
  "America/Costa_Rica": "CR",
  "America/Panama": "PA",
  "America/Guatemala": "GT",
  "America/El_Salvador": "SV",
  "America/Tegucigalpa": "HN",
  "America/Managua": "NI",
  "America/Santo_Domingo": "DO",
  "America/Puerto_Rico": "PR",
  "America/Sao_Paulo": "BR",
  "America/New_York": "US",
  "America/Chicago": "US",
  "America/Denver": "US",
  "America/Los_Angeles": "US",
  "America/Toronto": "CA",
  "Europe/London": "GB",
};

const countryCode = z.string().regex(/^[A-Z]{2}$/, "País inválido");
const day = z.iso.date();

/** Rango de días (inclusivo) en la zona de la cuenta publicitaria. */
export const adsRangeSchema = z
  .object({ from: day, to: day })
  .refine(({ from, to }) => to >= from, { message: "Rango inválido", path: ["to"] })
  .refine(({ from, to }) => Date.parse(to) - Date.parse(from) <= ADS_MAX_RANGE_DAYS * 86_400_000, {
    message: "Rango demasiado largo",
    path: ["to"],
  });
export type AdsRange = z.infer<typeof adsRangeSchema>;

/**
 * Rango de los últimos `days` días (incluido hoy) en una zona horaria.
 * @param days Días incluidos (al menos 1).
 * @param timeZone Zona IANA (la de la cuenta publicitaria).
 * @param now Instante de referencia.
 * @returns Rango `YYYY-MM-DD` inclusivo.
 */
export function lastDaysRange(days: number, timeZone: string, now = new Date()): AdsRange {
  const to = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const from = new Date(`${to}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - (Math.max(1, days) - 1));
  return { from: from.toISOString().slice(0, 10), to };
}

/** Texto de un anuncio; uno por creativo (variante). */
export const adCopySchema = z.object({
  assetId: z.uuid(),
  primaryText: z.string().trim().max(AD_PRIMARY_TEXT_MAX).default(""),
  headline: z.string().trim().max(AD_HEADLINE_MAX).default(""),
  callToAction: z.enum(AD_CALLS_TO_ACTION).default("LEARN_MORE"),
  url: z.string().trim().max(2_000).default(""),
});
export type AdCopy = z.infer<typeof adCopySchema>;

/** Estado del asistente de campaña; se guarda en cada paso. */
export const adDraftStateSchema = z.object({
  structure: z.enum(["recommended", "existing"]).default("recommended"),
  existingCampaignId: z.uuid().nullable().default(null),
  name: z.string().trim().max(200).default(""),
  creatives: z.array(adCopySchema).max(AD_MAX_CREATIVES).default([]),
  /** Presupuesto diario en unidades enteras de la moneda de la cuenta. */
  dailyBudget: z.number().int().positive().max(1_000_000).nullable().default(null),
  countries: z.array(countryCode).max(250).default([]),
  optimization: z.enum(AD_OPTIMIZATIONS).default("link_clicks"),
});
export type AdDraftState = z.infer<typeof adDraftStateSchema>;

export const saveAdDraftSchema = z.object({
  step: z.number().int().min(1).max(5),
  state: adDraftStateSchema,
});
export type SaveAdDraftInput = z.infer<typeof saveAdDraftSchema>;

/** Pausa o reanuda una campaña. */
export const adCampaignStatusSchema = z.object({ status: z.enum(["active", "paused"]) });

/** Selección de la cuenta publicitaria entre las que alcanza la conexión. */
export const selectAdAccountSchema = z.object({ adAccountId: z.string().trim().min(1).max(64) });

/** Cuenta publicitaria tal como la ve la interfaz. */
export interface AdAccountView {
  id: string;
  externalId: string;
  name: string | null;
  currency: string;
  timezone: string | null;
  minimumDailyBudget: number;
  billingVerified: boolean;
  pixelId: string | null;
}

/** Cuenta que ofrece la conexión, para elegir. */
export interface AdAccountOption {
  id: string;
  name: string;
  currency: string;
  timezone: string | null;
  minimumDailyBudget: number;
  selectable: boolean;
  unusableReason: string | null;
}

/** Estado de Meta Ads de la marca. */
export interface AdsStatusView {
  connection: { id: string; status: "connected" | "expired" | "error" | "disconnected"; displayName: string | null } | null;
  adAccount: AdAccountView | null;
}

/** Métricas sumadas de un rango; montos en unidades menores. */
export interface AdMetrics {
  spendMinor: number;
  impressions: number;
  linkClicks: number;
}

export interface AdCampaignView extends AdMetrics {
  id: string;
  externalId: string;
  name: string;
  status: AdCampaignStatus;
  dailyBudget: number | null;
  createdByChizpa: boolean;
  createdAt: string;
}

export interface AdsStatsView {
  currency: string;
  summary: AdMetrics;
  daily: ({ day: string } & AdMetrics)[];
}

export type AdDraftStatus = "editing" | "launching" | "launched" | "failed";

export interface AdDraftView {
  id: string;
  step: number;
  status: AdDraftStatus;
  state: AdDraftState;
  error: string | null;
  campaignId: string | null;
}

/**
 * Valida que el borrador esté completo para lanzar.
 * @param state Estado del asistente.
 * @param account Mínimo diario de la cuenta (unidades enteras) y si tiene pixel.
 * @returns Lista de problemas (vacía si se puede lanzar).
 */
export function adLaunchProblems(
  state: AdDraftState,
  { minimumDailyBudget, hasPixel }: { minimumDailyBudget: number; hasPixel: boolean },
): AdLaunchProblem[] {
  const problems: AdLaunchProblem[] = [];
  if (state.structure === "existing" && !state.existingCampaignId) problems.push("campaign");
  if (state.creatives.length === 0) problems.push("creatives");
  const incomplete = state.creatives.some(
    (creative) => !creative.primaryText || !creative.headline || !/^https:\/\/[^\s]+\.[^\s]+/.test(creative.url),
  );
  if (incomplete) problems.push("copy");
  if (!state.dailyBudget || state.dailyBudget < minimumDailyBudget) problems.push("budget");
  if (state.countries.length === 0) problems.push("countries");
  if (state.countries.some((code) => (EU_EEA_COUNTRIES as readonly string[]).includes(code))) problems.push("euCountries");
  if (state.optimization !== "link_clicks" && !hasPixel) problems.push("pixel");
  return problems;
}

export type AdLaunchProblem = "billing" | "campaign" | "creatives" | "copy" | "budget" | "countries" | "euCountries" | "pixel";
