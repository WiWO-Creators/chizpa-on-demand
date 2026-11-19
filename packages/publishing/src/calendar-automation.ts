/**
 * Uso de los calendarios de redes y blog para sugerir automatizarlos con una
 * tarea semanal (aviso «Chizpita llena tu calendario»).
 */
import { type Database, schema } from "@chizpa/db";
import { CALENDAR_AUTOMATION_TEMPLATES, type CalendarAutomationPillar, type CalendarAutomationStatus } from "@chizpa/shared";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";

const { socialPosts, seoArticles, scheduledTasks } = schema;

/** Estados en los que un post o artículo ya quedó programado (o salió). */
const SCHEDULED_POST_STATUSES = ["scheduled", "publishing", "published", "partial"] as const;
const SCHEDULED_ARTICLE_STATUSES = ["scheduled", "publishing", "published"] as const;

interface DateRange {
  first: Date | null;
  latest: Date | null;
}

/**
 * Primera fecha programada y la última que ya pasó, entre lo programado del calendario.
 * @param db Cliente.
 * @param pillar Calendario.
 * @param brandId Marca.
 * @param now Momento de referencia.
 */
async function scheduledRange(db: Database, pillar: CalendarAutomationPillar, brandId: string, now: Date): Promise<DateRange> {
  const table = pillar === "social" ? socialPosts : seoArticles;
  const statuses = pillar === "social" ? SCHEDULED_POST_STATUSES : SCHEDULED_ARTICLE_STATUSES;
  const [row] = await db
    .select({
      first: sql<Date | null>`min(${table.scheduledAt})`.mapWith((value: string | null) => (value ? new Date(value) : null)),
      latest: sql<Date | null>`max(${table.scheduledAt}) filter (where ${table.scheduledAt} <= ${now.toISOString()})`.mapWith(
        (value: string | null) => (value ? new Date(value) : null),
      ),
    })
    .from(table)
    .where(and(eq(table.brandId, brandId), inArray(table.status, [...statuses]), isNotNull(table.scheduledAt)));
  return { first: row?.first ?? null, latest: row?.latest ?? null };
}

/**
 * Indica si la marca tiene activa la tarea semanal que llena el calendario.
 * @param db Cliente.
 * @param pillar Calendario.
 * @param brandId Marca.
 */
async function hasContentTask(db: Database, pillar: CalendarAutomationPillar, brandId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: scheduledTasks.id })
    .from(scheduledTasks)
    .where(
      and(
        eq(scheduledTasks.brandId, brandId),
        eq(scheduledTasks.status, "active"),
        eq(scheduledTasks.templateId, CALENDAR_AUTOMATION_TEMPLATES[pillar]),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Uso del calendario de la marca: fechas de lo programado y si ya existe la
 * tarea semanal de contenido.
 *
 * @param db Cliente.
 * @param brandId Marca.
 * @param pillar `social` o `seo`.
 * @param now Momento de referencia (por defecto, ahora).
 * @returns Estado para decidir el aviso de automatización.
 */
export async function getCalendarAutomation(
  db: Database,
  brandId: string,
  pillar: CalendarAutomationPillar,
  now = new Date(),
): Promise<CalendarAutomationStatus> {
  const [range, hasTask] = await Promise.all([scheduledRange(db, pillar, brandId, now), hasContentTask(db, pillar, brandId)]);
  return {
    firstScheduledAt: range.first?.toISOString() ?? null,
    latestScheduledAt: range.latest?.toISOString() ?? null,
    hasScheduledPost: range.first !== null,
    hasContentTask: hasTask,
  };
}
