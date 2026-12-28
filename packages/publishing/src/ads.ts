/**
 * Meta Ads de una marca: conexión, cuenta publicitaria, borradores del
 * asistente, campañas y métricas diarias. Lo comparten la app, el agente y el
 * worker (lanza campañas y sincroniza métricas).
 *
 * Borrador: editing ──launch──▶ launching ──(worker)──▶ launched | failed ──edit──▶ editing
 */
import { type Database, schema } from "@chizpa/db";
import type { AdAccountInfo, AdLaunchResult, CampaignDayMetrics, SocialAccount } from "@chizpa/integrations";
import {
  type AdCampaignStatus,
  AD_CAMPAIGN_STATUSES,
  type AdDraftState,
  adDraftStateSchema,
  type AdDraftView,
  type AdLaunchProblem,
  adLaunchProblems,
  type AdMetrics,
  type AdsRange,
  AppError,
  type SaveAdDraftInput,
} from "@chizpa/shared";
import { and, asc, between, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { integrationExpiredNotice } from "./accounts";
import { type BrandNotice, notifyBrands } from "./notifications";

const { integrationAccounts, adAccounts, adCampaigns, adDrafts, adInsightsDaily, creativeAssets } = schema;

export type AdAccountRow = typeof adAccounts.$inferSelect;
export type AdCampaignRow = typeof adCampaigns.$inferSelect;
export type AdDraftRow = typeof adDrafts.$inferSelect;
type IntegrationRow = typeof integrationAccounts.$inferSelect;

/** Nombre de la conexión de Meta Ads en el proveedor. */
const PROVIDER_PLATFORM = "metaads";
/** Tipos de asset que sirven de creativo. */
const AD_MEDIA_TYPES = ["image", "video"] as const;
/** Lanzamientos sin respuesta del worker pasan a fallidos. */
export const STUCK_LAUNCH_MS = 15 * 60_000;

/**
 * Conexión de Meta Ads de la marca (la más reciente), o `null`.
 * @param db Conexión.
 * @param brandId Marca.
 */
export async function getAdsConnection(db: Database, brandId: string): Promise<IntegrationRow | null> {
  const [row] = await db
    .select()
    .from(integrationAccounts)
    .where(and(eq(integrationAccounts.brandId, brandId), eq(integrationAccounts.provider, "meta_ads")))
    .orderBy(desc(integrationAccounts.updatedAt))
    .limit(1);
  return row ?? null;
}

/**
 * Registra la conexión de Meta Ads que devolvió el OAuth. Solo hay una por
 * marca: una reconexión con otra cuenta reemplaza la anterior.
 * @param db Conexión.
 * @param brandId Marca.
 * @param account Cuenta verificada en el proveedor.
 * @throws AppError VALIDATION si la cuenta no es de Meta Ads.
 */
export async function upsertAdsConnection(db: Database, brandId: string, account: SocialAccount): Promise<IntegrationRow> {
  if (account.platform !== PROVIDER_PLATFORM) throw new AppError("VALIDATION", "La cuenta no es de Meta Ads.");
  const current = await getAdsConnection(db, brandId);
  if (current && current.externalAccountId !== account.id) await removeAdsConnection(db, brandId);
  const values = {
      displayName: account.displayName ?? account.username,
    avatarUrl: account.avatarUrl,
    status: "connected" as const,
    settings: { username: account.username },
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(integrationAccounts)
    .values({ brandId, provider: "meta_ads", externalAccountId: account.id, ...values })
    .onConflictDoUpdate({ target: [integrationAccounts.brandId, integrationAccounts.provider, integrationAccounts.externalAccountId], set: values })
    .returning();
  return row!;
}

/**
 * Desconecta Meta Ads: borra la conexión y la cuenta publicitaria (con sus
 * campañas y métricas locales). Las campañas siguen existiendo en Meta.
 * @param db Conexión.
 * @param brandId Marca.
 */
export async function removeAdsConnection(db: Database, brandId: string): Promise<void> {
  await db.delete(adAccounts).where(eq(adAccounts.brandId, brandId));
  await db.delete(integrationAccounts).where(and(eq(integrationAccounts.brandId, brandId), eq(integrationAccounts.provider, "meta_ads")));
}

/**
 * Cuenta publicitaria elegida por la marca, o `null`.
 * @param db Conexión.
 * @param brandId Marca.
 */
export async function getAdAccount(db: Database, brandId: string): Promise<AdAccountRow | null> {
  const [row] = await db.select().from(adAccounts).where(eq(adAccounts.brandId, brandId));
  return row ?? null;
}

/**
 * Cuenta publicitaria de la marca con su conexión activa.
 * @param db Conexión.
 * @param brandId Marca.
 * @throws AppError CONFLICT si falta la conexión o la cuenta.
 */
export async function requireAdAccount(db: Database, brandId: string): Promise<{ account: AdAccountRow; connection: IntegrationRow }> {
  const [connection, account] = await Promise.all([getAdsConnection(db, brandId), getAdAccount(db, brandId)]);
  if (!connection || connection.status !== "connected" || !connection.externalAccountId) {
    throw new AppError("CONFLICT", "Conecta Meta Ads para continuar.");
  }
  if (!account) throw new AppError("CONFLICT", "Elige una cuenta publicitaria.");
  return { account, connection };
}

/**
 * Fija la cuenta publicitaria. Cambiarla descarta las campañas y métricas
 * locales de la anterior.
 * @param db Conexión.
 * @param brandId Marca.
 * @param connectionId Conexión local de Meta Ads.
 * @param info Cuenta elegida, tal como la devolvió el proveedor.
 * @throws AppError VALIDATION si la cuenta no se puede usar.
 */
export async function selectAdAccount(db: Database, brandId: string, connectionId: string, info: AdAccountInfo): Promise<AdAccountRow> {
  if (!info.selectable) throw new AppError("VALIDATION", info.unusableReason ?? "Esta cuenta publicitaria no se puede usar.");
  const values = {
    integrationAccountId: connectionId,
    externalId: info.id,
    name: info.name,
    currency: info.currency,
    timezone: info.timezone,
    minimumDailyBudget: Math.max(1, Math.ceil(info.minimumDailyBudget)),
    billingVerified: true,
    updatedAt: new Date(),
  };
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(adAccounts).where(eq(adAccounts.brandId, brandId));
    if (current && current.externalId !== info.id) await tx.delete(adAccounts).where(eq(adAccounts.id, current.id));
    const [row] = await tx
      .insert(adAccounts)
      .values({ brandId, ...values })
      .onConflictDoUpdate({ target: adAccounts.brandId, set: values })
      .returning();
    return row!;
  });
}

/**
 * Actualiza la cuenta elegida con lo que informa el proveedor ahora
 * (facturación, mínimo diario). Si ya no aparece, queda sin facturación verificada.
 * @param db Conexión.
 * @param brandId Marca.
 * @param options Cuentas que alcanza la conexión.
 */
export async function refreshAdAccount(db: Database, brandId: string, options: AdAccountInfo[]): Promise<AdAccountRow | null> {
  const current = await getAdAccount(db, brandId);
  if (!current) return null;
  const info = options.find((option) => option.id === current.externalId);
  const values = info
    ? { name: info.name, currency: info.currency, timezone: info.timezone, minimumDailyBudget: Math.max(1, Math.ceil(info.minimumDailyBudget)), billingVerified: info.selectable }
    : { billingVerified: false };
  const [row] = await db.update(adAccounts).set({ ...values, updatedAt: new Date() }).where(eq(adAccounts.id, current.id)).returning();
  return row ?? null;
}

/**
 * Normaliza el estado de campaña del proveedor (Meta usa mayúsculas y
 * variantes como `IN_PROCESS`).
 * @param status Estado crudo.
 */
export function normalizeCampaignStatus(status: string): AdCampaignStatus {
  const value = status.toLowerCase();
  if ((AD_CAMPAIGN_STATUSES as readonly string[]).includes(value)) return value as AdCampaignStatus;
  return STATUS_ALIASES[value] ?? "unknown";
}

/** Variantes de Meta que se muestran con un estado propio. */
const STATUS_ALIASES: Record<string, AdCampaignStatus> = {
  in_process: "pending_review",
  pending: "pending_review",
  pending_billing_info: "billing_required",
  disapproved: "rejected",
  campaign_paused: "paused",
  adset_paused: "paused",
};

/** Métricas sumadas en SQL. */
const metricColumns = {
  spendMinor: sql<number>`coalesce(sum(${adInsightsDaily.spendMinor}), 0)::bigint`.mapWith(Number).as("spend_minor"),
  impressions: sql<number>`coalesce(sum(${adInsightsDaily.impressions}), 0)::bigint`.mapWith(Number).as("impressions"),
  linkClicks: sql<number>`coalesce(sum(${adInsightsDaily.linkClicks}), 0)::bigint`.mapWith(Number).as("link_clicks"),
};

/**
 * Campañas de la cuenta con sus métricas del rango, las más nuevas primero.
 * @param db Conexión.
 * @param adAccountId Cuenta publicitaria local.
 * @param range Días inclusivos.
 */
export async function listCampaignsWithMetrics(
  db: Database,
  adAccountId: string,
  range: AdsRange,
): Promise<(AdCampaignRow & AdMetrics)[]> {
  const metrics = db
    .select({ campaignExternalId: adInsightsDaily.campaignExternalId, ...metricColumns })
    .from(adInsightsDaily)
    .where(and(eq(adInsightsDaily.adAccountId, adAccountId), between(adInsightsDaily.day, range.from, range.to)))
    .groupBy(adInsightsDaily.campaignExternalId)
    .as("metrics");
  const rows = await db
    .select({ campaign: adCampaigns, spendMinor: metrics.spendMinor, impressions: metrics.impressions, linkClicks: metrics.linkClicks })
    .from(adCampaigns)
    .leftJoin(metrics, eq(metrics.campaignExternalId, adCampaigns.externalId))
    .where(eq(adCampaigns.adAccountId, adAccountId))
    .orderBy(desc(adCampaigns.createdAt));
  return rows.map(({ campaign, spendMinor, impressions, linkClicks }) => ({
    ...campaign,
    spendMinor: Number(spendMinor ?? 0),
    impressions: Number(impressions ?? 0),
    linkClicks: Number(linkClicks ?? 0),
  }));
}

/**
 * Días del rango en orden (`YYYY-MM-DD`).
 * @param range Días inclusivos.
 */
export function rangeDays(range: AdsRange): string[] {
  const days: string[] = [];
  for (let time = Date.parse(range.from); time <= Date.parse(range.to); time += 86_400_000) {
    days.push(new Date(time).toISOString().slice(0, 10));
  }
  return days;
}

/**
 * Totales y serie diaria (con ceros en los días sin datos) del rango.
 * @param db Conexión.
 * @param adAccountId Cuenta publicitaria local.
 * @param range Días inclusivos.
 */
export async function adsStatsInRange(
  db: Database,
  adAccountId: string,
  range: AdsRange,
): Promise<{ summary: AdMetrics; daily: ({ day: string } & AdMetrics)[] }> {
  const rows = await db
    .select({ day: adInsightsDaily.day, ...metricColumns })
    .from(adInsightsDaily)
    .where(and(eq(adInsightsDaily.adAccountId, adAccountId), between(adInsightsDaily.day, range.from, range.to)))
    .groupBy(adInsightsDaily.day);
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const daily = rangeDays(range).map((day) => {
    const row = byDay.get(day);
    return { day, spendMinor: row?.spendMinor ?? 0, impressions: row?.impressions ?? 0, linkClicks: row?.linkClicks ?? 0 };
  });
  const summary = daily.reduce(
    (total, entry) => ({
      spendMinor: total.spendMinor + entry.spendMinor,
      impressions: total.impressions + entry.impressions,
      linkClicks: total.linkClicks + entry.linkClicks,
    }),
    { spendMinor: 0, impressions: 0, linkClicks: 0 },
  );
  return { summary, daily };
}

/**
 * Campaña de la marca.
 * @param db Conexión.
 * @param brandId Marca.
 * @param campaignId Campaña local.
 * @throws AppError NOT_FOUND si no es de la marca.
 */
export async function getAdCampaign(db: Database, brandId: string, campaignId: string): Promise<AdCampaignRow> {
  const [row] = await db
    .select({ campaign: adCampaigns })
    .from(adCampaigns)
    .innerJoin(adAccounts, eq(adAccounts.id, adCampaigns.adAccountId))
    .where(and(eq(adCampaigns.id, campaignId), eq(adAccounts.brandId, brandId)));
  if (!row) throw new AppError("NOT_FOUND", "Campaña no encontrada.");
  return row.campaign;
}

/**
 * Refleja localmente el nuevo estado tras cambiarlo en el proveedor.
 * @param db Conexión.
 * @param campaignId Campaña local.
 * @param status Estado nuevo.
 */
export async function setLocalCampaignStatus(db: Database, campaignId: string, status: "active" | "paused"): Promise<AdCampaignRow> {
  const [row] = await db.update(adCampaigns).set({ status, updatedAt: new Date() }).where(eq(adCampaigns.id, campaignId)).returning();
  if (!row) throw new AppError("NOT_FOUND", "Campaña no encontrada.");
  return row;
}

/**
 * Guarda las métricas de un día y da de alta las campañas que no se
 * conocían (creadas fuera de Chizpa). Gasto del proveedor en unidades → menores.
 * @param db Conexión.
 * @param adAccountId Cuenta publicitaria local.
 * @param day Día (`YYYY-MM-DD`).
 * @param metrics Métricas por campaña.
 */
export async function recordCampaignDay(db: Database, adAccountId: string, day: string, metrics: CampaignDayMetrics[]): Promise<void> {
  const now = new Date();
  await db.transaction(async (tx) => {
    for (const entry of metrics) {
      await tx
        .insert(adCampaigns)
        .values({ adAccountId, externalId: entry.campaignId, name: entry.name, status: normalizeCampaignStatus(entry.status) })
        .onConflictDoUpdate({
          target: [adCampaigns.adAccountId, adCampaigns.externalId],
          set: { name: entry.name, status: normalizeCampaignStatus(entry.status), updatedAt: now },
        });
      const values = { spendMinor: Math.round(entry.spend * 100), impressions: entry.impressions, linkClicks: entry.clicks, updatedAt: now };
      await tx
        .insert(adInsightsDaily)
        .values({ adAccountId, day, campaignExternalId: entry.campaignId, ...values })
        .onConflictDoUpdate({ target: [adInsightsDaily.adAccountId, adInsightsDaily.day, adInsightsDaily.campaignExternalId], set: values });
    }
    await tx.update(adAccounts).set({ lastSyncedAt: now }).where(eq(adAccounts.id, adAccountId));
  });
}

/**
 * Campañas conocidas de la cuenta (para pedir sus métricas).
 * @param db Conexión.
 * @param adAccountId Cuenta publicitaria local.
 */
export async function listAdCampaigns(db: Database, adAccountId: string): Promise<AdCampaignRow[]> {
  return db.select().from(adCampaigns).where(eq(adCampaigns.adAccountId, adAccountId)).orderBy(desc(adCampaigns.createdAt));
}

/**
 * Marca la conexión de Meta Ads como vencida (token revocado).
 * @param db Conexión.
 * @param brandId Marca.
 */
export async function expireAdsConnection(db: Database, brandId: string): Promise<void> {
  const rows = await db
    .update(integrationAccounts)
    .set({ status: "expired", updatedAt: new Date() })
    .where(and(eq(integrationAccounts.brandId, brandId), eq(integrationAccounts.provider, "meta_ads"), ne(integrationAccounts.status, "expired")))
    .returning();
  await notifyBrands(db, rows.map(integrationExpiredNotice));
}

/**
 * Cuentas publicitarias con conexión activa, para la sincronización periódica.
 * @param db Conexión.
 * @param brandId Acota a una marca.
 */
export async function listSyncableAdAccounts(db: Database, brandId?: string): Promise<{ account: AdAccountRow; connectionExternalId: string }[]> {
  const rows = await db
    .select({ account: adAccounts, connectionExternalId: integrationAccounts.externalAccountId })
    .from(adAccounts)
    .innerJoin(integrationAccounts, eq(integrationAccounts.id, adAccounts.integrationAccountId))
    .where(and(eq(integrationAccounts.status, "connected"), brandId ? eq(adAccounts.brandId, brandId) : undefined))
    .orderBy(asc(adAccounts.createdAt));
  return rows.flatMap((row) => (row.connectionExternalId ? [{ account: row.account, connectionExternalId: row.connectionExternalId }] : []));
}

/**
 * Lee el estado guardado, completando valores por defecto.
 * @param row Borrador.
 */
export function draftState(row: AdDraftRow): AdDraftState {
  const parsed = adDraftStateSchema.safeParse(row.state);
  return parsed.success ? parsed.data : adDraftStateSchema.parse({});
}

/**
 * Borrador a la vista de la interfaz.
 * @param row Borrador.
 */
export function toAdDraftView(row: AdDraftRow): AdDraftView {
  return { id: row.id, step: row.step, status: row.status, state: draftState(row), error: row.error, campaignId: row.campaignId };
}

/**
 * Crea un borrador del asistente.
 * @param db Conexión.
 * @param brandId Marca.
 * @param createdBy Usuario (o `null` si lo crea el agente sin usuario).
 * @param state Estado inicial parcial.
 */
export async function createAdDraft(db: Database, brandId: string, createdBy: string | null, state: Partial<AdDraftState> = {}): Promise<AdDraftRow> {
  const parsed = adDraftStateSchema.parse(state);
  await assertDraftAssets(db, brandId, parsed);
  const [row] = await db.insert(adDrafts).values({ brandId, createdBy, state: parsed }).returning();
  return row!;
}

/**
 * Borrador de la marca.
 * @param db Conexión.
 * @param brandId Marca.
 * @param draftId Borrador.
 * @throws AppError NOT_FOUND si no es de la marca.
 */
export async function getAdDraft(db: Database, brandId: string, draftId: string): Promise<AdDraftRow> {
  const [row] = await db.select().from(adDrafts).where(and(eq(adDrafts.id, draftId), eq(adDrafts.brandId, brandId)));
  if (!row) throw new AppError("NOT_FOUND", "Borrador no encontrado.");
  return row;
}

/**
 * Descarta un borrador que no se lanzó.
 * @param db Conexión.
 * @param brandId Marca.
 * @param draftId Borrador.
 * @throws AppError CONFLICT si ya se está lanzando o se lanzó.
 */
export async function deleteAdDraft(db: Database, brandId: string, draftId: string): Promise<void> {
  await getAdDraft(db, brandId, draftId);
  const rows = await db
    .delete(adDrafts)
    .where(and(eq(adDrafts.id, draftId), inArray(adDrafts.status, ["editing", "failed"])))
    .returning({ id: adDrafts.id });
  if (rows.length === 0) throw new AppError("CONFLICT", "La campaña ya se lanzó.");
}

/**
 * Comprueba que los creativos sean imágenes o videos listos de la marca.
 * @param db Conexión.
 * @param brandId Marca.
 * @param state Estado del asistente.
 * @throws AppError VALIDATION si alguno no sirve.
 */
async function assertDraftAssets(db: Database, brandId: string, state: AdDraftState): Promise<void> {
  const ids = [...new Set(state.creatives.map((creative) => creative.assetId))];
  if (ids.length !== state.creatives.length) throw new AppError("VALIDATION", "Hay creativos repetidos.");
  if (ids.length === 0) return;
  const rows = await db
    .select({ id: creativeAssets.id })
    .from(creativeAssets)
    .where(
      and(
        inArray(creativeAssets.id, ids),
        eq(creativeAssets.brandId, brandId),
        eq(creativeAssets.status, "ready"),
        inArray(creativeAssets.assetType, [...AD_MEDIA_TYPES]),
        sql`${creativeAssets.deletedAt} is null`,
      ),
    );
  if (rows.length !== ids.length) throw new AppError("VALIDATION", "Los creativos deben ser imágenes o videos listos.");
}

/**
 * Guarda el paso y el estado del asistente. Un borrador fallido vuelve a edición.
 * @param db Conexión.
 * @param brandId Marca.
 * @param draftId Borrador.
 * @param input Paso y estado.
 * @throws AppError CONFLICT si se está lanzando o ya se lanzó.
 */
export async function saveAdDraft(db: Database, brandId: string, draftId: string, input: SaveAdDraftInput): Promise<AdDraftRow> {
  await getAdDraft(db, brandId, draftId);
  await assertDraftAssets(db, brandId, input.state);
  const [row] = await db
    .update(adDrafts)
    .set({ step: input.step, state: input.state, status: "editing", error: null, updatedAt: new Date() })
    .where(and(eq(adDrafts.id, draftId), inArray(adDrafts.status, ["editing", "failed"])))
    .returning();
  if (!row) throw new AppError("CONFLICT", "La campaña ya se está lanzando.");
  return row;
}

/**
 * Problemas que impiden lanzar el borrador con la cuenta actual.
 * @param db Conexión.
 * @param account Cuenta publicitaria.
 * @param state Estado del asistente.
 */
export async function draftLaunchProblems(db: Database, account: AdAccountRow, state: AdDraftState): Promise<AdLaunchProblem[]> {
  const problems = adLaunchProblems(state, { minimumDailyBudget: account.minimumDailyBudget, hasPixel: Boolean(account.pixelId) });
  if (!account.billingVerified) problems.unshift("billing");
  if (state.structure !== "existing" || !state.existingCampaignId) return problems;
  const [existing] = await db
    .select({ id: adCampaigns.id })
    .from(adCampaigns)
    .where(and(eq(adCampaigns.id, state.existingCampaignId), eq(adCampaigns.adAccountId, account.id)));
  return existing ? problems : [...problems, "campaign"];
}

/**
 * Pasa el borrador a `launching` si está completo. Es atómico: dos clics
 * seguidos no lanzan dos campañas.
 * @param db Conexión.
 * @param brandId Marca.
 * @param draftId Borrador.
 * @throws AppError VALIDATION con los problemas, o CONFLICT si ya se lanzó.
 */
export async function startAdLaunch(db: Database, brandId: string, draftId: string): Promise<AdDraftRow> {
  const { account } = await requireAdAccount(db, brandId);
  const draft = await getAdDraft(db, brandId, draftId);
  const state = draftState(draft);
  await assertDraftAssets(db, brandId, state);
  const problems = await draftLaunchProblems(db, account, state);
  if (problems.length > 0) throw new AppError("VALIDATION", `Faltan datos para lanzar: ${problems.join(", ")}.`, { problems });
  const [row] = await db
    .update(adDrafts)
    .set({ status: "launching", error: null, updatedAt: new Date() })
    .where(and(eq(adDrafts.id, draftId), inArray(adDrafts.status, ["editing", "failed"])))
    .returning();
  if (!row) throw new AppError("CONFLICT", "La campaña ya se está lanzando.");
  return row;
}

/** Media de un creativo para el proveedor. */
export interface DraftCreativeMedia {
  assetId: string;
  assetType: string;
  fileKey: string | null;
  thumbKey: string | null;
}

/**
 * Archivos de los creativos del borrador, en el orden del asistente.
 * @param db Conexión.
 * @param brandId Marca.
 * @param state Estado del asistente.
 */
export async function draftCreativeMedia(db: Database, brandId: string, state: AdDraftState): Promise<DraftCreativeMedia[]> {
  const ids = state.creatives.map((creative) => creative.assetId);
  if (ids.length === 0) return [];
  const rows = await db
    .select({ assetId: creativeAssets.id, assetType: creativeAssets.assetType, fileKey: creativeAssets.fileKey, thumbKey: creativeAssets.thumbKey })
    .from(creativeAssets)
    .where(and(inArray(creativeAssets.id, ids), eq(creativeAssets.brandId, brandId)));
  const byId = new Map(rows.map((row) => [row.assetId, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}

/**
 * Nombre de la campaña del borrador. Meta lo exige: si el usuario no lo puso,
 * se usa la fecha de creación del borrador.
 * @param draft Borrador.
 */
export function draftCampaignName(draft: AdDraftRow): string {
  return draftState(draft).name || `Chizpa ${draft.createdAt.toISOString().slice(0, 10)}`;
}

/**
 * Registra la campaña creada (o el conjunto agregado a una existente) y
 * cierra el borrador.
 * @param db Conexión.
 * @param draft Borrador en `launching`.
 * @param account Cuenta publicitaria.
 * @param result Ids devueltos por el proveedor.
 * @param status Estado final de la campaña (`paused` si no se pudo activar).
 */
export async function recordAdLaunch(
  db: Database,
  draft: AdDraftRow,
  account: AdAccountRow,
  result: AdLaunchResult,
  status: "active" | "paused",
): Promise<AdCampaignRow> {
  const state = draftState(draft);
  const now = new Date();
  const campaign = await db.transaction(async (tx) => {
    const [campaign] = await tx
      .insert(adCampaigns)
      .values({
        adAccountId: account.id,
        externalId: result.campaignId,
        name: draftCampaignName(draft),
        objective: state.optimization === "link_clicks" ? "traffic" : "conversions",
        status,
        dailyBudget: state.dailyBudget,
        adSetExternalId: result.adSetId,
        adExternalIds: result.adIds,
        createdByChizpa: true,
      })
      .onConflictDoUpdate({
        target: [adCampaigns.adAccountId, adCampaigns.externalId],
        set: {
          status,
          adSetExternalId: result.adSetId,
          adExternalIds: sql`${adCampaigns.adExternalIds} || ${JSON.stringify(result.adIds)}::jsonb`,
          updatedAt: now,
        },
      })
      .returning();
    await tx.update(adDrafts).set({ status: "launched", campaignId: campaign!.id, error: null, updatedAt: now }).where(eq(adDrafts.id, draft.id));
    return campaign!;
  });
  await notifyBrands(db, [{ brandId: draft.brandId, kind: "campaign_launched", entityId: campaign.id, label: campaign.name }]);
  return campaign;
}

/**
 * Marca el lanzamiento como fallido para que el usuario corrija y reintente.
 * @param db Conexión.
 * @param draftId Borrador.
 * @param error Motivo legible.
 */
export async function failAdLaunch(db: Database, draftId: string, error: string): Promise<void> {
  const rows = await db
    .update(adDrafts)
    .set({ status: "failed", error: error.slice(0, 500), updatedAt: new Date() })
    .where(and(eq(adDrafts.id, draftId), eq(adDrafts.status, "launching")))
    .returning();
  await notifyBrands(db, rows.map(launchFailedNotice));
}

/**
 * Notificación de un lanzamiento fallido, con el nombre de la campaña.
 * @param draft Borrador ya marcado como fallido.
 */
function launchFailedNotice(draft: AdDraftRow): BrandNotice {
  return { brandId: draft.brandId, kind: "campaign_failed", entityId: draft.id, label: draftCampaignName(draft) };
}

/**
 * Lanzamientos sin respuesta del worker (caído o job perdido) pasan a fallidos.
 * @param db Conexión.
 * @param now Momento de referencia.
 * @returns Cantidad marcada.
 */
export async function failStuckAdLaunches(db: Database, now = new Date()): Promise<number> {
  const rows = await db
    .update(adDrafts)
    .set({ status: "failed", error: "No pudimos confirmar el lanzamiento. Revisa Meta antes de reintentar.", updatedAt: now })
    .where(and(eq(adDrafts.status, "launching"), sql`${adDrafts.updatedAt} < ${new Date(now.getTime() - STUCK_LAUNCH_MS)}`))
    .returning();
  await notifyBrands(db, rows.map(launchFailedNotice));
  return rows.length;
}
