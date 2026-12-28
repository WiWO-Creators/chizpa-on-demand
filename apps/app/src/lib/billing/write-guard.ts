import "server-only";
import { type AnyColumn, and, eq, isNull } from "drizzle-orm";
import { assertTeamWritable } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import { db } from "../db";
import { isUuid } from "../access";
import type { Session } from "../auth";
import { isStaffSession } from "../staff";
import type { WriteTarget } from "./write-policy";

const { brands, creativeAssets, member, uploads } = schema;

/**
 * Equipo del recurso, solo si la persona es miembro: a quien no lo es no se le
 * revela el estado del plan (la ruta responderá NOT_FOUND por su cuenta).
 * @param userId Usuario de la sesión.
 * @param target Recurso de la URL.
 * @returns Id del equipo o null.
 */
async function memberTeamOf(userId: string, target: WriteTarget): Promise<string | null> {
  if (target.kind === "team") {
    const [row] = await db
      .select({ teamId: member.organizationId })
      .from(member)
      .where(and(eq(member.userId, userId), eq(member.organizationId, target.id)))
      .limit(1);
    return row?.teamId ?? null;
  }
  if (!isUuid(target.id)) return null;
  const joinMember = (teamColumn: AnyColumn) => and(eq(member.organizationId, teamColumn), eq(member.userId, userId));
  if (target.kind === "brand") {
    const [row] = await db
      .select({ teamId: brands.teamId })
      .from(brands)
      .innerJoin(member, joinMember(brands.teamId))
      .where(and(eq(brands.id, target.id), isNull(brands.deletedAt)))
      .limit(1);
    return row?.teamId ?? null;
  }
  if (target.kind === "asset") {
    const [row] = await db
      .select({ teamId: creativeAssets.teamId })
      .from(creativeAssets)
      .innerJoin(member, joinMember(creativeAssets.teamId))
      .where(eq(creativeAssets.id, target.id))
      .limit(1);
    return row?.teamId ?? null;
  }
  const [row] = await db
    .select({ teamId: uploads.teamId })
    .from(uploads)
    .innerJoin(member, joinMember(uploads.teamId))
    .where(eq(uploads.id, target.id))
    .limit(1);
  return row?.teamId ?? null;
}

/**
 * Staff y quien lo impersona nunca quedan bloqueados: necesitan operar la cuenta tal cual.
 * @param session Sesión autenticada.
 */
function bypassesReadOnly(session: Session): boolean {
  return isStaffSession(session) || Boolean(session.session.impersonatedBy);
}

/**
 * Exige que el equipo tenga acceso completo antes de una mutación.
 * @param session Sesión autenticada.
 * @param teamId Equipo sobre el que se escribe.
 * @throws AppError SUBSCRIPTION_READ_ONLY si el plan está cancelado, pausado o impago más allá de la gracia.
 */
export async function requireWritableTeam(session: Session, teamId: string): Promise<void> {
  if (bypassesReadOnly(session)) return;
  await assertTeamWritable(db, teamId);
}

/**
 * Candado central de `authed`: deduce el equipo de los parámetros de la URL y
 * aplica `requireWritableTeam`. Sin recurso reconocible no hace nada: esas
 * rutas (p. ej. crear marca) llaman a `requireWritableTeam` por su cuenta.
 * @param session Sesión autenticada.
 * @param target Recurso de la URL o null.
 * @throws AppError SUBSCRIPTION_READ_ONLY.
 */
export async function requireWritableForTarget(session: Session, target: WriteTarget | null): Promise<void> {
  if (!target || bypassesReadOnly(session)) return;
  const teamId = await memberTeamOf(session.user.id, target);
  if (teamId) await assertTeamWritable(db, teamId);
}
