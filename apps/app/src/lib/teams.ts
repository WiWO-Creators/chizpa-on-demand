import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import { HUNDREDTHS, billingPolicy, grant } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import { db } from "./db";
import { REFERRAL_ALPHABET, parseReferralCode } from "./referral-code";

const { member, organization, referrals, user } = schema;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Genera un slug único legible a partir de un nombre.
 * @param name Nombre base.
 * @returns Slug con sufijo aleatorio corto.
 */
export function teamSlug(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${base || "equipo"}-${randomBytes(3).toString("hex")}`;
}

/**
 * Código de referido corto, sin caracteres ambiguos.
 * @returns Código de 8 caracteres.
 */
export function referralCode(): string {
  return Array.from(randomBytes(8), (byte) => REFERRAL_ALPHABET[byte % REFERRAL_ALPHABET.length]).join("");
}

/**
 * Devuelve el primer equipo del usuario y, si no tiene ninguno, crea su equipo
 * personal como owner. Un lock por usuario evita duplicados en sesiones simultáneas.
 * Si el registro llegó con un código de referido válido, el equipo nuevo queda
 * vinculado al que invitó (el premio se entrega con la primera factura pagada).
 * @param userId Usuario.
 * @param teamNameFor Construye el nombre del equipo (traducido) a partir del nombre del usuario.
 * @param referredBy Código de referido crudo (cookie), si existe.
 * @returns ID del equipo.
 * @throws Error si el usuario no existe.
 */
export async function ensureTeam(
  userId: string,
  teamNameFor: (userName: string) => Promise<string>,
  referredBy?: string | null,
): Promise<string> {
  const existing = await firstTeamId(userId);
  if (existing) return existing;
  const { teamId, created } = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`team:${userId}`}))`);
    const [again] = await tx.select({ id: member.organizationId }).from(member).where(eq(member.userId, userId)).limit(1);
    if (again) return { teamId: again.id, created: false };
    const [owner] = await tx.select({ name: user.name }).from(user).where(eq(user.id, userId));
    if (!owner) throw new Error(`Usuario ${userId} no existe`);
    const id = randomUUID();
    await tx.insert(organization).values({
      id,
      name: await teamNameFor(owner.name),
      slug: teamSlug(owner.name),
      referralCode: referralCode(),
    });
    await tx.insert(member).values({ id: randomUUID(), organizationId: id, userId, role: "owner" });
    await linkReferral(tx, id, parseReferralCode(referredBy));
    return { teamId: id, created: true };
  });
  if (created) await grantTrial(teamId, userId);
  return teamId;
}

/**
 * Vincula un equipo recién creado con el equipo dueño del código de referido.
 * Un código desconocido se ignora: el registro nunca falla por esto.
 * @param tx Transacción de la creación del equipo.
 * @param referredTeamId Equipo nuevo.
 * @param code Código ya validado, o null.
 */
async function linkReferral(tx: Transaction, referredTeamId: string, code: string | null): Promise<void> {
  if (!code) return;
  const [referrer] = await tx.select({ id: organization.id }).from(organization).where(eq(organization.referralCode, code));
  if (!referrer || referrer.id === referredTeamId) return;
  await tx.insert(referrals).values({ referrerTeamId: referrer.id, referredTeamId }).onConflictDoNothing();
}

/**
 * Créditos del día de prueba para un equipo nuevo (idempotente por equipo).
 * @param teamId Equipo recién creado.
 * @param userId Dueño.
 */
async function grantTrial(teamId: string, userId: string): Promise<void> {
  await grant(db, {
    teamId,
    source: "trial",
    amountHundredths: billingPolicy.trialCredits * HUNDREDTHS,
    ref: "trial",
    expiresAt: new Date(Date.now() + billingPolicy.trialHours * 3_600_000),
    userId,
  });
}

/**
 * Primer equipo del usuario por antigüedad de membresía.
 * @param userId ID del usuario.
 * @returns ID del equipo o null si no pertenece a ninguno.
 */
export async function firstTeamId(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt))
    .limit(1);
  return row?.id ?? null;
}
