import "server-only";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { AppError, isValidTimezone } from "@chizpa/shared";
import { schema } from "@chizpa/db";
import { locales } from "@/i18n/config";
import type { TeamSummary } from "./account-types";
import { db } from "./db";

const { member, organization, user, userUiState } = schema;

export const updateMeSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    locale: z.enum(locales),
    timezone: z.string().min(1).max(64),
  })
  .partial();
export type UpdateMeInput = z.infer<typeof updateMeSchema>;

export const uiStateSchema = z.record(z.string().max(64), z.json()).refine((value) => JSON.stringify(value).length <= 16_000, {
  message: "Estado de UI demasiado grande",
});

export type { TeamSummary };

/**
 * Equipos del usuario con su rol.
 * @param userId Usuario.
 */
export async function listTeams(userId: string): Promise<TeamSummary[]> {
  return db
    .select({ id: organization.id, name: organization.name, role: member.role })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt));
}

/**
 * Estado de UI persistido (modales vistos, última marca, paneles).
 * @param userId Usuario.
 */
export async function getUiState(userId: string): Promise<Record<string, unknown>> {
  const [row] = await db.select({ state: userUiState.state }).from(userUiState).where(eq(userUiState.userId, userId));
  return row?.state ?? {};
}

/**
 * Fusiona claves en el estado de UI del usuario.
 * @param userId Usuario.
 * @param patch Claves a escribir.
 * @returns Estado resultante.
 */
export async function mergeUiState(userId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const next = { ...(await getUiState(userId)), ...patch };
  await db
    .insert(userUiState)
    .values({ userId, state: next })
    .onConflictDoUpdate({ target: userUiState.userId, set: { state: next, updatedAt: new Date() } });
  return next;
}

/**
 * Actualiza el perfil del usuario.
 * @param userId Usuario.
 * @param input Campos validados.
 * @throws AppError VALIDATION si la zona horaria no existe.
 */
export async function updateMe(userId: string, input: UpdateMeInput) {
  if (input.timezone && !isValidTimezone(input.timezone)) {
    throw new AppError("VALIDATION", "Zona horaria inválida.", [{ path: "timezone", message: "Zona IANA desconocida" }]);
  }
  const [row] = await db.update(user).set(input).where(eq(user.id, userId)).returning();
  return row;
}
