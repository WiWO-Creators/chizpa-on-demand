/** Cuentas sociales conectadas de una marca (espejo local de Zernio). */
import { type Database, schema } from "@chizpa/db";
import type { SocialAccount } from "@chizpa/integrations";
import { AppError, SOCIAL_PLATFORMS, type SocialDestination, type SocialPlatform } from "@chizpa/shared";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { type BrandNotice, notifyBrands } from "./notifications";
import type { IntegrationAccountRow } from "./social-posts";

const { integrationAccounts } = schema;

/**
 * Cuentas de redes de la marca, sin credenciales.
 * @param db Conexión.
 * @param brandId Marca.
 */
export async function listSocialAccounts(db: Database, brandId: string): Promise<IntegrationAccountRow[]> {
  return db
    .select()
    .from(integrationAccounts)
    .where(and(eq(integrationAccounts.brandId, brandId), inArray(integrationAccounts.provider, [...SOCIAL_PLATFORMS])))
    .orderBy(asc(integrationAccounts.createdAt));
}

/**
 * Registra (o reconecta) la cuenta que devolvió el OAuth.
 * @param db Conexión.
 * @param brandId Marca.
 * @param account Cuenta verificada en el proveedor.
 * @throws AppError VALIDATION si la red no es una de las soportadas.
 */
export async function upsertSocialAccount(db: Database, brandId: string, account: SocialAccount): Promise<IntegrationAccountRow> {
  if (!(SOCIAL_PLATFORMS as readonly string[]).includes(account.platform)) throw new AppError("VALIDATION", "Red no soportada.");
  const values = {
    displayName: account.displayName ?? account.username,
    avatarUrl: account.avatarUrl,
    status: "connected" as const,
    settings: { username: account.username },
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(integrationAccounts)
    .values({ brandId, provider: account.platform as SocialPlatform, externalAccountId: account.id, ...values })
    // Al reconectar se conserva el destino elegido (página, organización o tablero).
    .onConflictDoUpdate({
      target: [integrationAccounts.brandId, integrationAccounts.provider, integrationAccounts.externalAccountId],
      set: { ...values, settings: sql`${integrationAccounts.settings} || ${JSON.stringify(values.settings)}::jsonb` },
    })
    .returning();
  return row!;
}

/**
 * Destino de publicación guardado en la cuenta, si lo hay.
 * @param account Cuenta.
 */
export function accountDestination(account: Pick<IntegrationAccountRow, "settings">): SocialDestination | null {
  const value = account.settings.destination as Partial<SocialDestination> | null | undefined;
  if (!value || typeof value.id !== "string" || typeof value.name !== "string") return null;
  return { id: value.id, name: value.name, detail: typeof value.detail === "string" ? value.detail : null };
}

/**
 * Guarda el destino elegido en la cuenta.
 * @param db Conexión.
 * @param accountId Cuenta propia.
 * @param destination Destino, o `null` para el perfil personal.
 */
export async function setAccountDestination(db: Database, accountId: string, destination: SocialDestination | null): Promise<IntegrationAccountRow> {
  const [row] = await db
    .update(integrationAccounts)
    .set({
      settings: sql`${integrationAccounts.settings} || ${JSON.stringify({ destination })}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(integrationAccounts.id, accountId))
    .returning();
  if (!row) throw new AppError("NOT_FOUND", "Cuenta no encontrada.");
  return row;
}

/**
 * Busca una cuenta de la marca.
 * @param db Conexión.
 * @param brandId Marca.
 * @param accountId Cuenta propia.
 * @throws AppError NOT_FOUND si no es de la marca.
 */
export async function getSocialAccount(db: Database, brandId: string, accountId: string): Promise<IntegrationAccountRow> {
  const [row] = await db
    .select()
    .from(integrationAccounts)
    .where(and(eq(integrationAccounts.id, accountId), eq(integrationAccounts.brandId, brandId)));
  if (!row) throw new AppError("NOT_FOUND", "Cuenta no encontrada.");
  return row;
}

/**
 * Borra la cuenta local; los posts quedan sin cuenta y vuelven a pedirla al aprobar.
 * @param db Conexión.
 * @param accountId Cuenta propia.
 */
export async function removeSocialAccount(db: Database, accountId: string): Promise<void> {
  await db.delete(integrationAccounts).where(eq(integrationAccounts.id, accountId));
}

/**
 * Marca la cuenta como vencida (token revocado o expirado).
 * @param db Conexión.
 * @param externalAccountId Id en Zernio.
 */
export async function expireSocialAccount(db: Database, externalAccountId: string): Promise<void> {
  const rows = await db
    .update(integrationAccounts)
    .set({ status: "expired", updatedAt: new Date() })
    .where(and(eq(integrationAccounts.externalAccountId, externalAccountId), ne(integrationAccounts.status, "expired")))
    .returning();
  await notifyBrands(db, rows.map(integrationExpiredNotice));
}

/**
 * Notificación de una integración vencida; solo se emite al cambiar de estado.
 * @param account Cuenta recién marcada como vencida.
 */
export function integrationExpiredNotice(account: IntegrationAccountRow): BrandNotice {
  return { brandId: account.brandId, kind: "integration_expired", entityId: account.id, label: account.displayName, provider: account.provider };
}
