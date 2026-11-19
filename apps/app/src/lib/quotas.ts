import "server-only";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { AppError } from "@chizpa/shared";
import { schema } from "@chizpa/db";
import { db } from "./db";

const { brands, invitation, member, organization, plans, subscriptions } = schema;

export type Plan = typeof plans.$inferSelect;

/** Estados de suscripción que habilitan el plan contratado. */
const ENTITLED_STATUSES = ["active", "trialing", "past_due"] as const;

export interface Quota {
  allowed: boolean;
  currentCount: number;
  /** -1 = ilimitado (mismo contrato que la API de referencia). */
  limit: number;
  planName: string;
}

/**
 * Plan vigente del equipo; sin suscripción activa aplica el plan `trial`.
 * @param teamId Equipo.
 * @returns Fila del plan.
 * @throws Error si el catálogo no está sembrado.
 */
export async function teamPlan(teamId: string): Promise<Plan> {
  const [subscribed] = await db
    .select({ plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(and(eq(subscriptions.teamId, teamId), inArray(subscriptions.status, [...ENTITLED_STATUSES])))
    .limit(1);
  if (subscribed) return subscribed.plan;
  const [trial] = await db.select().from(plans).where(eq(plans.code, "trial")).limit(1);
  if (!trial) throw new Error("Falta el plan trial: ejecuta npm run seed -w @chizpa/db");
  return trial;
}

/**
 * Construye una cuota a partir del uso y el límite del plan.
 * @param used Uso actual.
 * @param limit Límite (null = ilimitado).
 * @param planName Nombre del plan.
 */
export function buildQuota(used: number, limit: number | null, planName: string): Quota {
  return { allowed: limit === null || used < limit, currentCount: used, limit: limit ?? -1, planName };
}

/**
 * Límite efectivo: el que puso el staff manda sobre el del plan.
 * @param planLimit Límite del plan (null = ilimitado).
 * @param override Ajuste del staff: null = usar el plan, -1 = ilimitado.
 */
export function effectiveLimit(planLimit: number | null, override: number | null): number | null {
  if (override === null) return planLimit;
  return override < 0 ? null : override;
}

/**
 * Cuotas de marcas y miembros (los miembros cuentan las invitaciones pendientes).
 * @param teamId Equipo.
 */
export async function teamQuotas(teamId: string): Promise<{ brands: Quota; members: Quota }> {
  const plan = await teamPlan(teamId);
  const [overrides] = await db
    .select({ brands: organization.maxBrandsOverride, members: organization.maxMembersOverride })
    .from(organization)
    .where(eq(organization.id, teamId));
  const [brandRow] = await db
    .select({ value: count() })
    .from(brands)
    .where(and(eq(brands.teamId, teamId), isNull(brands.deletedAt)));
  const [memberRow] = await db.select({ value: count() }).from(member).where(eq(member.organizationId, teamId));
  const [inviteRow] = await db
    .select({ value: count() })
    .from(invitation)
    .where(and(eq(invitation.organizationId, teamId), eq(invitation.status, "pending")));
  const members = (memberRow?.value ?? 0) + (inviteRow?.value ?? 0);
  return {
    brands: buildQuota(brandRow?.value ?? 0, effectiveLimit(plan.maxBrands, overrides?.brands ?? null), plan.name),
    members: buildQuota(members, effectiveLimit(plan.maxMembers, overrides?.members ?? null), plan.name),
  };
}

/**
 * Lanza QUOTA_EXCEEDED si la cuota no permite otra unidad.
 * @param quota Cuota calculada.
 * @param resource Recurso para el mensaje y los detalles.
 */
export function assertQuota(quota: Quota, resource: "brands" | "members"): void {
  if (!quota.allowed) throw new AppError("QUOTA_EXCEEDED", "Alcanzaste el límite de tu plan.", { resource, ...quota });
}
