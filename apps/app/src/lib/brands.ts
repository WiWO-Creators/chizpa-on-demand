import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { AppError, isValidTimezone, type CreateBrandInput, type UpdateBrandInput } from "@chizpa/shared";
import { schema } from "@chizpa/db";
import type { Brand } from "./access";
import { db } from "./db";
import { trackEvent } from "./observability";
import { assertQuota, teamQuotas } from "./quotas";

const { brandDna, brands } = schema;

/** Paleta para el color del ícono de marcas nuevas (rota por cantidad). */
const ICON_COLORS = ["#4f00be", "#ff8400", "#e5484d", "#0f9d58", "#1a73e8", "#a23ee0"];

/**
 * Marcas activas de un equipo, por fecha de creación.
 * @param teamId Equipo.
 */
export async function listBrands(teamId: string): Promise<Brand[]> {
  return db
    .select()
    .from(brands)
    .where(and(eq(brands.teamId, teamId), isNull(brands.deletedAt)))
    .orderBy(asc(brands.createdAt));
}

/**
 * Crea una marca respetando la cuota del plan. Un lock por equipo evita que dos
 * altas simultáneas superen el límite.
 * @param teamId Equipo dueño.
 * @param userId Usuario creador.
 * @param input Nombre y web validados.
 * @param timezone Zona por defecto (la del usuario).
 * @returns Marca creada.
 * @throws AppError QUOTA_EXCEEDED si el plan no permite más marcas.
 */
export async function createBrand(teamId: string, userId: string, input: CreateBrandInput, timezone: string): Promise<Brand> {
  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`brands:${teamId}`}))`);
    const quotas = await teamQuotas(teamId);
    assertQuota(quotas.brands, "brands");
    const [brand] = await tx
      .insert(brands)
      .values({
        teamId,
        createdBy: userId,
        name: input.name,
        websiteUrl: input.websiteUrl ?? null,
        timezone: isValidTimezone(timezone) ? timezone : "America/Santiago",
        iconColor: ICON_COLORS[quotas.brands.currentCount % ICON_COLORS.length],
        onboardingStep: input.websiteUrl ? "select-pillars" : "website-url",
      })
      .returning();
    if (!brand) throw new AppError("INTERNAL", "No se pudo crear la marca.");
    await tx.insert(brandDna).values({ brandId: brand.id });
    return brand;
  });
  trackEvent("brand_created", { userId, teamId, brandId: created.id });
  return created;
}

/**
 * Actualiza campos editables de una marca.
 * @param brandId Marca (ya autorizada por el llamador).
 * @param input Campos parciales validados.
 * @returns Marca actualizada.
 * @throws AppError VALIDATION si la zona horaria no existe.
 */
export async function updateBrand(brandId: string, input: UpdateBrandInput): Promise<Brand> {
  if (input.timezone && !isValidTimezone(input.timezone)) {
    throw new AppError("VALIDATION", "Zona horaria inválida.", [{ path: "timezone", message: "Zona IANA desconocida" }]);
  }
  const [brand] = await db.update(brands).set(input).where(eq(brands.id, brandId)).returning();
  if (!brand) throw new AppError("NOT_FOUND", "Marca no encontrada.");
  return brand;
}

/**
 * Borrado lógico; la purga física la hace un job tras 30 días.
 * @param brandId Marca (ya autorizada por el llamador).
 */
export async function archiveBrand(brandId: string): Promise<void> {
  await db.update(brands).set({ deletedAt: new Date(), status: "archived" }).where(eq(brands.id, brandId));
}
