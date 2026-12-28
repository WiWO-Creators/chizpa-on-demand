import "server-only";
/**
 * Panel de staff: búsqueda de equipos, ajustes auditados de créditos y cuotas
 * e impersonación con motivo. Todo pasa por `requireStaff`.
 */
import { adjust, balanceOf, fromHundredths, HUNDREDTHS } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import { AppError } from "@chizpa/shared";
import { and, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { isUuid } from "./access";
import type { Session } from "./auth";
import { db } from "./db";
import { teamPlan, teamQuotas } from "./quotas";
import type { StaffTeamDetail, TeamSearchResult } from "./staff-types";

const { activityLogs, creditTransactions, member, organization, user } = schema;

/** Rol del plugin admin que identifica al staff. */
export const STAFF_ROLE = "admin";
const SEARCH_LIMIT = 20;
const HISTORY_LIMIT = 10;
/** Tope por ajuste, para evitar errores de tipeo con ceros de más. */
const MAX_ADJUST_CREDITS = 100_000;
const MAX_QUOTA = 1_000;

export const teamSearchSchema = z.object({ q: z.string().trim().min(2).max(100) });

export const creditAdjustSchema = z.object({
  credits: z
    .number()
    .refine((value) => value !== 0 && Math.abs(value) <= MAX_ADJUST_CREDITS, { message: "Monto fuera de rango." })
    .refine((value) => Number.isInteger(value * HUNDREDTHS), { message: "Máximo dos decimales." }),
  reason: z.string().trim().min(5).max(500),
});
export type CreditAdjustInput = z.infer<typeof creditAdjustSchema>;

/** null = usar el plan; -1 = ilimitado. */
const quotaOverride = z.number().int().min(-1).max(MAX_QUOTA).nullable();
export const quotaOverrideSchema = z.object({
  maxBrands: quotaOverride,
  maxMembers: quotaOverride,
  reason: z.string().trim().min(5).max(500),
});
export type QuotaOverrideInput = z.infer<typeof quotaOverrideSchema>;

export const impersonateSchema = z.object({
  userId: z.string().min(1).max(100),
  reason: z.string().trim().min(5).max(500),
});

/**
 * Si la sesión es de staff actuando como sí mismo (no impersonando).
 * @param session Sesión actual o null.
 */
export function isStaffSession(session: Session | null): boolean {
  return session?.user.role === STAFF_ROLE && !session.session.impersonatedBy;
}

/**
 * Exige staff. Responde NOT_FOUND para no revelar que el panel existe.
 * @param session Sesión autenticada.
 * @throws AppError NOT_FOUND si no es staff o está impersonando.
 */
export function requireStaff(session: Session): void {
  if (!isStaffSession(session)) throw new AppError("NOT_FOUND", "No encontrado.");
}

/**
 * Valida el id de equipo de la ruta.
 * @param value Segmento de la URL.
 * @returns El mismo id.
 * @throws AppError NOT_FOUND si no es un UUID.
 */
export function parseTeamId(value: string): string {
  if (!isUuid(value)) throw new AppError("NOT_FOUND", "Equipo no encontrado.");
  return value;
}

/**
 * Busca equipos por nombre, slug o email de un miembro.
 * @param q Texto ya validado.
 */
export async function searchTeams(q: string): Promise<TeamSearchResult[]> {
  const pattern = `%${q.replace(/[%_\\]/g, (char) => `\\${char}`)}%`;
  const matches = db
    .selectDistinct({ id: organization.id })
    .from(organization)
    .leftJoin(member, eq(member.organizationId, organization.id))
    .leftJoin(user, eq(user.id, member.userId))
    .where(or(ilike(organization.name, pattern), ilike(organization.slug, pattern), ilike(user.email, pattern)));
  const rows = await db
    .select({ id: organization.id, name: organization.name, slug: organization.slug, ownerEmail: user.email })
    .from(organization)
    .leftJoin(member, and(eq(member.organizationId, organization.id), eq(member.role, "owner")))
    .leftJoin(user, eq(user.id, member.userId))
    .where(inArray(organization.id, matches))
    .orderBy(desc(organization.createdAt))
    .limit(SEARCH_LIMIT);
  return rows;
}

/**
 * Ficha del equipo para el panel.
 * @param teamId Equipo.
 * @throws AppError NOT_FOUND si no existe.
 */
export async function staffTeamDetail(teamId: string): Promise<StaffTeamDetail> {
  const [team] = await db.select().from(organization).where(eq(organization.id, teamId));
  if (!team) throw new AppError("NOT_FOUND", "Equipo no encontrado.");
  const [plan, quotas, balance, members, history] = await Promise.all([
    teamPlan(teamId),
    teamQuotas(teamId),
    balanceOf(db, teamId),
    db
      .select({ userId: user.id, name: user.name, email: user.email, role: member.role, userRole: user.role })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(eq(member.organizationId, teamId))
      .orderBy(member.createdAt),
    db
      .select()
      .from(creditTransactions)
      .where(and(eq(creditTransactions.teamId, teamId), inArray(creditTransactions.type, ["grant", "adjust"])))
      .orderBy(desc(creditTransactions.createdAt))
      .limit(HISTORY_LIMIT),
  ]);
  return {
    id: team.id,
    name: team.name,
    planName: plan.name,
    createdAt: team.createdAt.toISOString(),
    credits: { available: fromHundredths(balance.availableHundredths), reserved: fromHundredths(balance.reservedHundredths) },
    quotas,
    overrides: { maxBrands: team.maxBrandsOverride, maxMembers: team.maxMembersOverride },
    members: members.map(({ userRole, ...row }) => ({ ...row, isStaff: userRole === STAFF_ROLE })),
    history: history.map((row) => ({
      id: row.id,
      type: row.type,
      credits: fromHundredths(row.amountHundredths),
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

/**
 * Suma o descuenta créditos; queda en el ledger con autor y motivo.
 * @param staffId Staff que ajusta.
 * @param teamId Equipo.
 * @param input Monto en créditos y motivo.
 * @throws AppError CREDITS_INSUFFICIENT si el descuento supera el disponible.
 */
export async function adjustTeamCredits(staffId: string, teamId: string, input: CreditAdjustInput): Promise<void> {
  await assertTeamExists(teamId);
  await adjust(db, { teamId, amountHundredths: Math.round(input.credits * HUNDREDTHS), reason: `[staff] ${input.reason}`, staffId });
}

/**
 * Cambia los límites del equipo y deja el antes/después en la actividad.
 * @param staffId Staff que ajusta.
 * @param teamId Equipo.
 * @param input Límites nuevos y motivo.
 */
export async function setTeamQuotaOverrides(staffId: string, teamId: string, input: QuotaOverrideInput): Promise<void> {
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({ maxBrands: organization.maxBrandsOverride, maxMembers: organization.maxMembersOverride })
      .from(organization)
      .where(eq(organization.id, teamId))
      .for("update");
    if (!before) throw new AppError("NOT_FOUND", "Equipo no encontrado.");
    await tx
      .update(organization)
      .set({ maxBrandsOverride: input.maxBrands, maxMembersOverride: input.maxMembers })
      .where(eq(organization.id, teamId));
    await tx.insert(activityLogs).values({
      teamId,
      userId: staffId,
      action: "staff.quotas_updated",
      subjectType: "team",
      subjectId: teamId,
      meta: { before, after: { maxBrands: input.maxBrands, maxMembers: input.maxMembers }, reason: input.reason },
    });
  });
}

/**
 * Valida que el usuario a impersonar exista y no sea staff.
 * @param userId Usuario objetivo.
 * @throws AppError NOT_FOUND si no existe; FORBIDDEN si es staff.
 */
export async function assertImpersonable(userId: string): Promise<void> {
  const [target] = await db.select({ role: user.role }).from(user).where(eq(user.id, userId));
  if (!target) throw new AppError("NOT_FOUND", "Usuario no encontrado.");
  if (target.role === STAFF_ROLE) throw new AppError("FORBIDDEN", "No se puede impersonar a otro miembro del staff.");
}

/**
 * @param teamId Equipo.
 * @throws AppError NOT_FOUND si no existe.
 */
async function assertTeamExists(teamId: string): Promise<void> {
  const [team] = await db.select({ id: organization.id }).from(organization).where(eq(organization.id, teamId));
  if (!team) throw new AppError("NOT_FOUND", "Equipo no encontrado.");
}
