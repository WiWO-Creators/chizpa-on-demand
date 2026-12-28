import "server-only";
import { and, count, desc, eq, gte, lt, ne, sql } from "drizzle-orm";
import { currentStreak, type WorkspaceStats } from "@chizpa/shared";
import { schema } from "@chizpa/db";
import { db } from "./db";

const { creativeAssets, user } = schema;

/** Tope de días activos leídos para calcular la racha. */
const STREAK_LOOKBACK_DAYS = 1_000;

/**
 * Referencia por posición a la primera columna del select: el día local lleva la zona
 * como parámetro y Postgres no reconoce dos parámetros distintos como la misma expresión.
 */
const FIRST_COLUMN = sql`1`;

/** Creación que cuenta en las estadísticas: todo lo que no falló. */
function teamCreations(teamId: string) {
  return and(
    eq(creativeAssets.teamId, teamId),
    ne(creativeAssets.status, "failed"),
  );
}

/**
 * Día local `YYYY-MM-DD` de la creación en la zona horaria del usuario.
 * @param timezone Zona IANA ya validada por la base.
 */
function localDay(timezone: string) {
  return sql<string>`to_char(${creativeAssets.createdAt} at time zone ${timezone}, 'YYYY-MM-DD')`;
}

/**
 * Zona horaria guardada del usuario.
 * @param userId Usuario.
 * @returns Zona IANA; UTC si no existe.
 */
async function userTimezone(userId: string): Promise<string> {
  const [row] = await db
    .select({ timezone: user.timezone })
    .from(user)
    .where(eq(user.id, userId));
  return row?.timezone ?? "UTC";
}

/**
 * Piezas generadas por marca del equipo, totales y de video.
 * @param teamId Equipo.
 */
async function brandCounts(teamId: string): Promise<WorkspaceStats["brands"]> {
  const rows = await db
    .select({
      brandId: creativeAssets.brandId,
      total: count(),
      video:
        sql<number>`count(*) filter (where ${creativeAssets.assetType} = 'video')`.mapWith(
          Number,
        ),
    })
    .from(creativeAssets)
    .where(teamCreations(teamId))
    .groupBy(creativeAssets.brandId);
  return rows;
}

/**
 * Creaciones por día local del año pedido.
 * @param teamId Equipo.
 * @param year Año calendario.
 * @param timezone Zona del usuario.
 */
async function yearContributions(
  teamId: string,
  year: number,
  timezone: string,
): Promise<Record<string, number>> {
  const day = localDay(timezone);
  const rows = await db
    .select({ day, total: count() })
    .from(creativeAssets)
    .where(
      and(
        teamCreations(teamId),
        gte(
          creativeAssets.createdAt,
          sql`(${`${year}-01-01`}::timestamp at time zone ${timezone})`,
        ),
        lt(
          creativeAssets.createdAt,
          sql`(${`${year + 1}-01-01`}::timestamp at time zone ${timezone})`,
        ),
      ),
    )
    .groupBy(FIRST_COLUMN);
  return Object.fromEntries(rows.map((row) => [row.day, row.total]));
}

/**
 * Racha actual de días con creaciones en la zona del usuario.
 * @param teamId Equipo.
 * @param timezone Zona del usuario.
 */
async function teamStreak(teamId: string, timezone: string): Promise<number> {
  const day = localDay(timezone);
  const rows = await db
    .selectDistinct({ day })
    .from(creativeAssets)
    .where(teamCreations(teamId))
    .orderBy(desc(FIRST_COLUMN))
    .limit(STREAK_LOOKBACK_DAYS);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(
    new Date(),
  );
  return currentStreak(
    rows.map((row) => row.day),
    today,
  );
}

/**
 * Estadísticas del Workspace para la pantalla de ajustes.
 * @param teamId Equipo (ya autorizado).
 * @param userId Usuario que mira: define la zona horaria de los días.
 * @param year Año del heatmap.
 * @returns Racha, piezas por marca y heatmap anual.
 */
export async function workspaceStats(
  teamId: string,
  userId: string,
  year: number,
): Promise<WorkspaceStats> {
  const timezone = await userTimezone(userId);
  const [brands, contributions, streak] = await Promise.all([
    brandCounts(teamId),
    yearContributions(teamId, year, timezone),
    teamStreak(teamId, timezone),
  ]);
  const totalContributions = Object.values(contributions).reduce(
    (sum, value) => sum + value,
    0,
  );
  return { streak, brands, year, contributions, totalContributions };
}
