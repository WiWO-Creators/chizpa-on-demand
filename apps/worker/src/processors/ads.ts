/**
 * Meta Ads: lanza los borradores confirmados por el usuario y sincroniza las
 * métricas diarias de las cuentas conectadas.
 */
import { type AdCreativeSpec, type AdLaunchSpec, SocialProviderError } from "@chizpa/integrations";
import type { AdsJob } from "@chizpa/jobs";
import {
  type AdAccountRow,
  type AdDraftRow,
  draftCampaignName,
  draftCreativeMedia,
  draftState,
  expireAdsConnection,
  failAdLaunch,
  failStuckAdLaunches,
  getAdCampaign,
  getAdDraft,
  listAdCampaigns,
  listSyncableAdAccounts,
  recordAdLaunch,
  recordCampaignDay,
  requireAdAccount,
  setLocalCampaignStatus,
} from "@chizpa/publishing";
import type { WorkerDeps } from "../deps";
import { scrapeCompetitor, syncCompetitors } from "./competitors";

/** Sincronización periódica (cron con segundos): cada 3 horas. */
export const ADS_SYNC_SCHEDULE = "0 15 */3 * * *";
/** Días hacia atrás que se vuelven a pedir: Meta ajusta métricas recientes. */
const SYNC_DAYS = 3;
/** Status HTTP del proveedor que indican credenciales vencidas. */
const AUTH_STATUSES = new Set([401, 403]);

/**
 * Procesa un job de la cola `ads`.
 * @param deps Dependencias.
 * @param job Lanzamiento o sincronización.
 * @param now Momento de referencia (inyectable en pruebas).
 */
export async function processAds(deps: WorkerDeps, job: AdsJob, now: Date = new Date()): Promise<void> {
  if (job.kind === "launch") return launchDraft(deps, job.brandId, job.draftId, now);
  if (job.kind === "status") return changeCampaignStatus(deps, job.brandId, job.campaignId, job.status);
  if (job.kind === "competitors") return scrapeCompetitor(deps, job.competitorId, now);
  if (job.kind === "competitors-sync") return syncCompetitors(deps, now);
  await failStuckAdLaunches(deps.db, now);
  await syncAccounts(deps, job.brandId, now);
}

/**
 * Lanza un borrador en `launching`: crea todo en pausa y luego lo activa. Si
 * la activación falla, la campaña queda pausada (no se pierde lo creado).
 * @param deps Dependencias.
 * @param brandId Marca.
 * @param draftId Borrador.
 * @param now Momento de referencia.
 */
async function launchDraft(deps: WorkerDeps, brandId: string, draftId: string, now: Date): Promise<void> {
  const draft = await getAdDraft(deps.db, brandId, draftId);
  if (draft.status !== "launching") return;
  try {
    const { account, connection } = await requireAdAccount(deps.db, brandId);
    const spec = await buildLaunchSpec(deps, draft, account, connection.externalAccountId!);
    const result = await deps.ads.launch(spec);
    const status = await activate(deps, result.campaignId);
    await recordAdLaunch(deps.db, draft, account, result, status);
    deps.log.info({ draftId, campaignId: result.campaignId, status }, "campaña lanzada");
  } catch (error) {
    deps.log.warn({ err: error, draftId }, "falló el lanzamiento");
    const expired = error instanceof SocialProviderError && AUTH_STATUSES.has(error.status);
    if (expired) await expireAdsConnection(deps.db, brandId);
    await failAdLaunch(deps.db, draftId, launchErrorMessage(error, expired));
    return;
  }
  await syncAccounts(deps, brandId, now);
}

/**
 * Pausa o reanuda una campaña en Meta y lo refleja localmente. Si Meta niega
 * el acceso, marca la conexión como vencida.
 * @param deps Dependencias.
 * @param brandId Marca dueña de la campaña.
 * @param campaignId Campaña local.
 * @param status Estado pedido.
 * @throws El error del proveedor (el job queda fallido y visible en la cola).
 */
async function changeCampaignStatus(deps: WorkerDeps, brandId: string, campaignId: string, status: "active" | "paused"): Promise<void> {
  await requireAdAccount(deps.db, brandId);
  const campaign = await getAdCampaign(deps.db, brandId, campaignId);
  try {
    await deps.ads.setCampaignStatus(campaign.externalId, status);
  } catch (error) {
    if (error instanceof SocialProviderError && AUTH_STATUSES.has(error.status)) await expireAdsConnection(deps.db, brandId);
    throw error;
  }
  await setLocalCampaignStatus(deps.db, campaign.id, status);
  deps.log.info({ campaignId, status }, "estado de campaña actualizado");
}

/**
 * Mensaje para el usuario según el error del lanzamiento.
 * @param error Error recibido.
 * @param expired Si la conexión perdió el acceso.
 */
function launchErrorMessage(error: unknown, expired: boolean): string {
  if (expired) return "Meta Ads perdió el acceso. Reconéctalo y vuelve a lanzar.";
  if (error instanceof SocialProviderError && error.status < 500) return `Meta rechazó la campaña: ${error.message}`;
  return "No pudimos confirmar el lanzamiento. Revisa Meta antes de reintentar.";
}

/**
 * Activa la campaña recién creada.
 * @param deps Dependencias.
 * @param campaignId Id de la campaña en Meta.
 * @returns `active`, o `paused` si Meta no la dejó activar.
 */
async function activate(deps: WorkerDeps, campaignId: string): Promise<"active" | "paused"> {
  try {
    await deps.ads.setCampaignStatus(campaignId, "active");
    return "active";
  } catch (error) {
    deps.log.warn({ err: error, campaignId }, "la campaña quedó en pausa");
    return "paused";
  }
}

/**
 * Arma el pedido de lanzamiento con URLs de lectura de cada creativo.
 * @param deps Dependencias.
 * @param draft Borrador.
 * @param account Cuenta publicitaria.
 * @param connectionId Conexión de Meta Ads en el proveedor.
 * @throws Error si falta algún creativo.
 */
async function buildLaunchSpec(deps: WorkerDeps, draft: AdDraftRow, account: AdAccountRow, connectionId: string): Promise<AdLaunchSpec> {
  const state = { ...draftState(draft), name: draftCampaignName(draft) };
  const media = new Map((await draftCreativeMedia(deps.db, draft.brandId, state)).map((entry) => [entry.assetId, entry]));
  const creatives: AdCreativeSpec[] = [];
  for (const [index, copy] of state.creatives.entries()) {
    const file = media.get(copy.assetId);
    if (!file?.fileKey) throw new Error("Falta un creativo del borrador.");
    const url = await deps.storage.url(file.fileKey);
    const thumbnailUrl = file.thumbKey ? await deps.storage.url(file.thumbKey) : null;
    creatives.push({
      name: `${state.name} · ${index + 1}`,
      headline: copy.headline,
      body: copy.primaryText,
      media: file.assetType === "video" ? { type: "video", url, thumbnailUrl } : { type: "image", url },
      linkUrl: copy.url,
      callToAction: copy.callToAction,
    });
  }
  const existing = state.structure === "existing" && state.existingCampaignId ? await getAdCampaign(deps.db, draft.brandId, state.existingCampaignId) : null;
  return {
    connectionId,
    adAccountId: account.externalId,
    name: state.name,
    adSetName: `${state.name} · ${state.countries.join(", ")}`,
    existingCampaignId: existing?.externalId ?? null,
    goal: state.optimization === "link_clicks" ? "traffic" : "conversions",
    dailyBudget: state.dailyBudget!,
    countries: state.countries,
    creatives,
    pixelId: state.optimization === "link_clicks" ? null : account.pixelId,
    idempotencyKey: `${draft.id}-${draft.updatedAt.getTime()}`,
  };
}

/**
 * Día calendario (`YYYY-MM-DD`) en una zona horaria.
 * @param date Instante.
 * @param timeZone Zona IANA (UTC si falta).
 */
export function dayInZone(date: Date, timeZone: string | null): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/**
 * Pide las métricas de los últimos días de cada cuenta. Un error en una
 * cuenta no frena a las demás.
 * @param deps Dependencias.
 * @param brandId Acota a una marca.
 * @param now Momento de referencia.
 */
async function syncAccounts(deps: WorkerDeps, brandId: string | undefined, now: Date): Promise<void> {
  for (const { account, connectionExternalId } of await listSyncableAdAccounts(deps.db, brandId)) {
    try {
      const known = (await listAdCampaigns(deps.db, account.id)).map((campaign) => ({
        externalId: campaign.externalId,
        name: campaign.name,
        status: campaign.status,
        createdAt: campaign.createdAt,
      }));
      for (let offset = SYNC_DAYS - 1; offset >= 0; offset -= 1) {
        const day = dayInZone(new Date(now.getTime() - offset * 86_400_000), account.timezone);
        const metrics = await deps.ads.dayMetrics({ connectionId: connectionExternalId, adAccountId: account.externalId, day, known });
        await recordCampaignDay(deps.db, account.id, day, metrics);
      }
    } catch (error) {
      deps.log.warn({ err: error, adAccountId: account.id }, "falló la sincronización de Meta Ads");
      if (error instanceof SocialProviderError && AUTH_STATUSES.has(error.status)) await expireAdsConnection(deps.db, account.brandId);
    }
  }
}
