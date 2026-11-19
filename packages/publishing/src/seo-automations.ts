/**
 * Automatizaciones del calendario SEO: ideas cada lunes para la semana
 * siguiente, redacción de las ideas cercanas y aprobación de lo escrito.
 */
import { type Database, schema } from "@chizpa/db";
import { AppError, type SeoAutomationsInput } from "@chizpa/shared";
import { and, asc, count, eq, gt, gte, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import { nextCronRun } from "./scheduled-tasks";
import { getSeoConnection } from "./seo-articles";
import { needsShopifyBlog } from "./seo-connection";

const { seoArticles, seoPlans, brands, member } = schema;

/** Automatizaciones guardadas de la marca. */
export type SeoAutomations = SeoAutomationsInput;

/** Marca cuya pasada semanal de ideas quedó tomada. */
export interface WeeklyIdeaRun {
  brandId: string;
  timezone: string;
  postsPerWeek: number;
}

/** Idea que la automatización debe escribir. */
export interface AutoWriteCandidate {
  articleId: string;
  brandId: string;
  teamId: string;
  userId: string;
}

const DAY_MS = 86_400_000;
const DAYS_PER_WEEK = 7;
/** Una pasada por semana: margen para no repetir el mismo lunes. */
const WEEKLY_RUN_GAP_MS = 6 * DAY_MS;
/** Se escriben las ideas que se publican dentro de este plazo. */
export const AUTO_WRITE_HORIZON_MS = DAYS_PER_WEEK * DAY_MS;
/** Lunes de la semana siguiente a las 10:00 de la marca. */
const NEXT_WEEK_START_CRON = "0 10 * * 1";
const DAILY_PUBLISH_CRON = "0 10 * * *";

/**
 * Automatizaciones de la marca.
 * @returns `null` si todavía no configuró el calendario.
 */
export async function getSeoAutomations(db: Database, brandId: string): Promise<SeoAutomations | null> {
  const [plan] = await db
    .select({ postsPerWeek: seoPlans.postsPerWeek, autoIdeas: seoPlans.autoIdeas, autoWrite: seoPlans.autoWrite, autoApprove: seoPlans.autoApprove })
    .from(seoPlans)
    .where(eq(seoPlans.brandId, brandId));
  return plan ?? null;
}

/**
 * Indica si la marca tiene un blog al que se puede publicar sin pasos pendientes.
 * @param db Base.
 * @param brandId Marca.
 */
async function hasPublishableBlog(db: Database, brandId: string): Promise<boolean> {
  const connection = await getSeoConnection(db, brandId);
  return connection !== null && !needsShopifyBlog(connection);
}

/**
 * Guarda las automatizaciones y, si se activa la aprobación, programa los
 * borradores que ya estaban escritos.
 * @param userId Quien las configura; a su nombre se reservan los créditos.
 * @returns Automatizaciones y cantidad de artículos programados al guardar.
 * @throws AppError VALIDATION (`needsSetup`) sin calendario; ACCOUNT_REQUIRED si
 * se pide aprobar sin un blog conectado.
 */
export async function saveSeoAutomations(
  db: Database,
  brandId: string,
  userId: string,
  input: SeoAutomationsInput,
): Promise<{ automations: SeoAutomations; scheduled: number }> {
  if (!(await getSeoAutomations(db, brandId))) {
    throw new AppError("VALIDATION", "Configura tu calendario SEO antes de las automatizaciones.", { reason: "needsSetup" });
  }
  if (input.autoApprove && !(await hasPublishableBlog(db, brandId))) {
    throw new AppError("ACCOUNT_REQUIRED", "Conecta tu blog para aprobar y publicar solo.", { provider: "seo" });
  }
  await db
    .update(seoPlans)
    .set({ ...input, automationsBy: userId, updatedAt: new Date() })
    .where(eq(seoPlans.brandId, brandId));
  const scheduled = input.autoApprove ? await autoApproveDrafts(db, brandId) : 0;
  return { automations: input, scheduled };
}

/**
 * Programa en su fecha los borradores escritos si la marca tiene la
 * aprobación automática y un blog listo. Los vencidos quedan en borrador.
 * @param articleId Limita a un artículo (el que se acaba de escribir).
 * @param now Momento actual.
 * @returns Artículos programados.
 */
export async function autoApproveDrafts(db: Database, brandId: string, articleId?: string, now = new Date()): Promise<number> {
  const plan = await getSeoAutomations(db, brandId);
  if (!plan?.autoApprove || !(await hasPublishableBlog(db, brandId))) return 0;
  const rows = await db
    .update(seoArticles)
    .set({ status: "scheduled", error: null, updatedAt: now })
    .where(
      and(
        eq(seoArticles.brandId, brandId),
        eq(seoArticles.status, "draft"),
        isNotNull(seoArticles.blogAssetId),
        gt(seoArticles.scheduledAt, now),
        articleId ? eq(seoArticles.id, articleId) : undefined,
      ),
    )
    .returning({ id: seoArticles.id });
  return rows.length;
}

/**
 * Indica si en la zona de la marca es lunes.
 * @param timeZone Zona IANA.
 * @param now Momento actual.
 */
export function isLocalMonday(timeZone: string, now: Date): boolean {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone }).format(now) === "Mon";
}

/**
 * Fechas de la semana siguiente (de lunes a domingo a las 10:00 de la marca)
 * repartidas según el ritmo semanal.
 * @param timeZone Zona de la marca.
 * @param postsPerWeek Artículos por semana.
 * @param now Momento actual (un lunes).
 * @returns `postsPerWeek` fechas en orden.
 */
export function nextWeekSlots(timeZone: string, postsPerWeek: number, now: Date): Date[] {
  const days = [nextCronRun(NEXT_WEEK_START_CRON, timeZone, new Date(now.getTime() + DAY_MS))];
  while (days.length < DAYS_PER_WEEK) days.push(nextCronRun(DAILY_PUBLISH_CRON, timeZone, days.at(-1)!));
  return Array.from({ length: postsPerWeek }, (_, i) => days[Math.floor((i * DAYS_PER_WEEK) / postsPerWeek)]!);
}

/**
 * Fechas de la semana siguiente que todavía no tienen artículo: si el plan
 * inicial ya la cubrió, no se agregan ideas de más.
 * @param run Marca, zona y ritmo.
 * @param now Momento de la pasada.
 */
export async function freeWeeklySlots(db: Database, run: WeeklyIdeaRun, now: Date): Promise<Date[]> {
  const slots = nextWeekSlots(run.timezone, run.postsPerWeek, now);
  const weekEnd = new Date(slots[0]!.getTime() + DAYS_PER_WEEK * DAY_MS);
  const [row] = await db
    .select({ total: count() })
    .from(seoArticles)
    .where(and(eq(seoArticles.brandId, run.brandId), gte(seoArticles.scheduledAt, slots[0]!), lt(seoArticles.scheduledAt, weekEnd)));
  return slots.slice(row?.total ?? 0);
}

/**
 * Toma las marcas con ideas automáticas cuyo lunes local llegó y que no
 * corrieron esta semana. La marca queda tomada aunque la generación falle,
 * para no gastar en reintentos cada pasada.
 * @param now Momento de la pasada.
 */
export async function claimWeeklyIdeaRuns(db: Database, now: Date): Promise<WeeklyIdeaRun[]> {
  const cutoff = new Date(now.getTime() - WEEKLY_RUN_GAP_MS);
  const notThisWeek = or(isNull(seoPlans.ideasRunAt), lt(seoPlans.ideasRunAt, cutoff));
  const candidates = await db
    .select({ brandId: seoPlans.brandId, timezone: brands.timezone, postsPerWeek: seoPlans.postsPerWeek })
    .from(seoPlans)
    .innerJoin(brands, eq(brands.id, seoPlans.brandId))
    .where(and(eq(seoPlans.autoIdeas, true), isNull(brands.deletedAt), notThisWeek));
  const due = candidates.filter((plan) => isLocalMonday(plan.timezone, now));
  if (due.length === 0) return [];
  const claimed = await db
    .update(seoPlans)
    .set({ ideasRunAt: now })
    .where(and(inArray(seoPlans.brandId, due.map((plan) => plan.brandId)), notThisWeek))
    .returning({ brandId: seoPlans.brandId });
  return due.filter((plan) => claimed.some((row) => row.brandId === plan.brandId));
}

/**
 * Ideas por escribir con la redacción automática: se publican en los próximos
 * siete días, no fallaron antes y quien configuró la automatización sigue en el equipo.
 * @param now Momento de la pasada.
 * @param limit Máximo por pasada.
 */
export async function dueAutoWrites(db: Database, now: Date, limit: number): Promise<AutoWriteCandidate[]> {
  const rows = await db
    .select({ articleId: seoArticles.id, brandId: seoArticles.brandId, teamId: brands.teamId, userId: seoPlans.automationsBy })
    .from(seoArticles)
    .innerJoin(seoPlans, eq(seoPlans.brandId, seoArticles.brandId))
    .innerJoin(brands, eq(brands.id, seoArticles.brandId))
    .innerJoin(member, and(eq(member.organizationId, brands.teamId), eq(member.userId, seoPlans.automationsBy)))
    .where(
      and(
        eq(seoPlans.autoWrite, true),
        isNull(brands.deletedAt),
        eq(seoArticles.status, "idea"),
        isNull(seoArticles.error),
        gt(seoArticles.scheduledAt, now),
        lt(seoArticles.scheduledAt, new Date(now.getTime() + AUTO_WRITE_HORIZON_MS)),
      ),
    )
    .orderBy(asc(seoArticles.scheduledAt))
    .limit(limit);
  return rows.map((row) => ({ ...row, userId: row.userId! }));
}
