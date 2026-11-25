/** Consultas para el panel de staff: errores agrupados y analítica de producto. */
import { type Database, schema } from "@chizpa/db";
import { ERROR_APPS, ERROR_STATUSES, type ErrorApp, type ErrorStatus } from "@chizpa/db/schema";
import { and, count, desc, eq, gte, ilike, inArray, or, sql } from "drizzle-orm";

const { errorEvents, productEvents } = schema;

export const MAX_PAGE_SIZE = 100;
/** Filas máximas que se leen para calcular un funnel. */
export const FUNNEL_ROW_LIMIT = 100_000;
export const MAX_FUNNEL_STEPS = 8;
export const MAX_RANGE_DAYS = 90;

export interface ErrorGroup {
  id: string;
  fingerprint: string;
  app: ErrorApp;
  release: string | null;
  environment: string;
  name: string;
  message: string;
  count: number;
  firstSeen: Date;
  lastSeen: Date;
  status: ErrorStatus;
}

export interface ErrorGroupDetail extends ErrorGroup {
  stack: string | null;
  context: Record<string, unknown>;
}

export interface ListErrorsFilter {
  app?: ErrorApp;
  status?: ErrorStatus;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface DailyCount {
  day: string;
  name: string;
  count: number;
}

export interface FunnelStep {
  name: string;
  /** Actores únicos que llegaron a este paso, habiendo pasado por los anteriores en orden. */
  actors: number;
  /** Porcentaje respecto al primer paso (0-100). */
  percentOfFirst: number;
}

/** Escapa los comodines de LIKE en una búsqueda libre. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/**
 * Acota un rango de días al máximo permitido.
 * @param days Días pedidos.
 * @param fallback Valor si no es un entero positivo.
 */
export function clampDays(days: number | undefined, fallback: number): number {
  if (days === undefined || !Number.isInteger(days) || days <= 0) return fallback;
  return Math.min(days, MAX_RANGE_DAYS);
}

/**
 * Lista grupos de errores, los vistos más recientemente primero.
 * @param db Cliente de base de datos.
 * @param filter Filtros por app, estado y texto, y paginación.
 * @returns Página de grupos y total que cumple los filtros.
 */
export async function listErrorGroups(db: Database, filter: ListErrorsFilter = {}): Promise<{ groups: ErrorGroup[]; total: number }> {
  const search = filter.search?.trim();
  const where = and(
    filter.app && ERROR_APPS.includes(filter.app) ? eq(errorEvents.app, filter.app) : undefined,
    filter.status && ERROR_STATUSES.includes(filter.status) ? eq(errorEvents.status, filter.status) : undefined,
    search ? or(ilike(errorEvents.message, `%${escapeLike(search)}%`), ilike(errorEvents.name, `%${escapeLike(search)}%`)) : undefined,
  );
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), MAX_PAGE_SIZE);
  const groups = await db
    .select({
      id: errorEvents.id,
      fingerprint: errorEvents.fingerprint,
      app: errorEvents.app,
      release: errorEvents.release,
      environment: errorEvents.environment,
      name: errorEvents.name,
      message: errorEvents.message,
      count: errorEvents.count,
      firstSeen: errorEvents.firstSeen,
      lastSeen: errorEvents.lastSeen,
      status: errorEvents.status,
    })
    .from(errorEvents)
    .where(where)
    .orderBy(desc(errorEvents.lastSeen))
    .limit(limit)
    .offset(Math.max(filter.offset ?? 0, 0));
  const [totals] = await db.select({ total: count() }).from(errorEvents).where(where);
  return { groups, total: totals?.total ?? 0 };
}

/**
 * Detalle de un grupo, con stack y contexto de la última ocurrencia.
 * @param db Cliente de base de datos.
 * @param id Id del grupo.
 * @returns El grupo, o null si no existe.
 */
export async function getErrorGroup(db: Database, id: string): Promise<ErrorGroupDetail | null> {
  const [row] = await db.select().from(errorEvents).where(eq(errorEvents.id, id)).limit(1);
  return row ?? null;
}

/**
 * Cambia el estado de un grupo.
 * @param db Cliente de base de datos.
 * @param id Id del grupo.
 * @param status Nuevo estado.
 * @returns true si el grupo existía.
 * @throws Error si el estado no es válido.
 */
export async function setErrorStatus(db: Database, id: string, status: ErrorStatus): Promise<boolean> {
  if (!ERROR_STATUSES.includes(status)) throw new Error(`Estado inválido: ${status}`);
  const rows = await db.update(errorEvents).set({ status }).where(eq(errorEvents.id, id)).returning({ id: errorEvents.id });
  return rows.length > 0;
}

/**
 * Conteo de eventos por día (UTC) y nombre.
 * @param db Cliente de base de datos.
 * @param options Días hacia atrás y nombres a incluir (todos si se omite).
 * @param now Momento de referencia.
 * @returns Filas ordenadas por día ascendente.
 */
export async function eventCountsByDay(db: Database, options: { days?: number; names?: string[] } = {}, now = new Date()): Promise<DailyCount[]> {
  const since = new Date(now.getTime() - clampDays(options.days, 14) * 86_400_000);
  const day = sql<string>`to_char(date_trunc('day', ${productEvents.ts} at time zone 'UTC'), 'YYYY-MM-DD')`;
  const names = options.names?.length ? inArray(productEvents.name, options.names) : undefined;
  return db
    .select({ day, name: productEvents.name, count: count() })
    .from(productEvents)
    .where(and(gte(productEvents.ts, since), names))
    .groupBy(day, productEvents.name)
    .orderBy(day, productEvents.name);
}

export interface ActorEvent {
  actor: string;
  name: string;
  ts: number;
}

/**
 * Calcula un funnel: por actor, recorre sus eventos en orden cronológico y
 * avanza al siguiente paso cada vez que ve el nombre esperado.
 * @param rows Eventos de los pasos (cualquier orden).
 * @param steps Nombres de los pasos, en secuencia.
 * @returns Actores únicos y porcentaje por paso.
 */
export function computeFunnel(rows: ActorEvent[], steps: string[]): FunnelStep[] {
  const reached = new Array<number>(steps.length).fill(0);
  const byActor = new Map<string, ActorEvent[]>();
  for (const row of rows) {
    const list = byActor.get(row.actor);
    if (list) list.push(row);
    else byActor.set(row.actor, [row]);
  }
  for (const events of byActor.values()) {
    events.sort((a, b) => a.ts - b.ts);
    let step = 0;
    for (const event of events) {
      if (event.name === steps[step]) {
        reached[step] = (reached[step] ?? 0) + 1;
        step += 1;
        if (step === steps.length) break;
      }
    }
  }
  const first = reached[0] ?? 0;
  return steps.map((name, index) => {
    const actors = reached[index] ?? 0;
    return { name, actors, percentOfFirst: first > 0 ? Math.round((actors / first) * 1000) / 10 : 0 };
  });
}

/**
 * Funnel simple sobre `product_events`. El actor es el usuario, o el equipo si
 * el evento no trae usuario.
 * @param db Cliente de base de datos.
 * @param steps Nombres de evento en orden (2 a 8).
 * @param options Días hacia atrás.
 * @param now Momento de referencia.
 * @throws Error si hay menos de 2 o más de 8 pasos.
 */
export async function eventFunnel(db: Database, steps: string[], options: { days?: number } = {}, now = new Date()): Promise<FunnelStep[]> {
  if (steps.length < 2 || steps.length > MAX_FUNNEL_STEPS) throw new Error(`Un funnel necesita entre 2 y ${MAX_FUNNEL_STEPS} pasos.`);
  const since = new Date(now.getTime() - clampDays(options.days, 30) * 86_400_000);
  const rows = await db
    .select({ userId: productEvents.userId, teamId: productEvents.teamId, name: productEvents.name, ts: productEvents.ts })
    .from(productEvents)
    .where(and(gte(productEvents.ts, since), inArray(productEvents.name, steps)))
    .limit(FUNNEL_ROW_LIMIT);
  const actors: ActorEvent[] = [];
  for (const row of rows) {
    const actor = row.userId ?? row.teamId;
    if (actor) actors.push({ actor, name: row.name, ts: row.ts.getTime() });
  }
  return computeFunnel(actors, steps);
}

/**
 * Nombres de evento vistos en el rango, con su total (para armar selectores).
 * @param db Cliente de base de datos.
 * @param days Días hacia atrás.
 * @param now Momento de referencia.
 */
export async function listEventNames(db: Database, days = 30, now = new Date()): Promise<Array<{ name: string; count: number }>> {
  const since = new Date(now.getTime() - clampDays(days, 30) * 86_400_000);
  return db
    .select({ name: productEvents.name, count: count() })
    .from(productEvents)
    .where(gte(productEvents.ts, since))
    .groupBy(productEvents.name)
    .orderBy(desc(count()));
}
