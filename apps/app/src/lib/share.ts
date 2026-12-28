import "server-only";
/**
 * Enlaces públicos de solo lectura a un asset de la Library (`/share/{token}`).
 * El token es aleatorio y se revoca dejándolo en null; un asset en la papelera
 * o sin terminar no se muestra aunque tenga token.
 */
import { randomBytes } from "node:crypto";
import { schema } from "@chizpa/db";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "./db";
import { env } from "./env";
import { storage } from "./storage";

const { blogAssets, brands, creativeAssets, emailAssets } = schema;
type AssetRow = typeof creativeAssets.$inferSelect;

/** 18 bytes en base64url: 24 caracteres, 144 bits de entropía. */
const TOKEN_BYTES = 18;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24}$/;

/** Lo que ve cualquiera con el enlace: sin prompt ni datos internos. */
export interface SharedAsset {
  type: AssetRow["assetType"];
  title: string | null;
  brandName: string;
  url: string | null;
  width: number | null;
  height: number | null;
  email: { subject: string; html: string } | null;
  blog: { title: string; bodyMd: string } | null;
}

/**
 * URL pública de un token.
 * @param token Token del asset.
 */
export function shareUrl(token: string): string {
  return new URL(`/share/${token}`, env().APP_URL).toString();
}

/**
 * Activa el enlace público del asset; si ya existe lo reutiliza.
 * @param row Asset ya autorizado.
 * @returns URL pública.
 */
export async function shareAsset(row: AssetRow): Promise<string> {
  if (row.shareToken) return shareUrl(row.shareToken);
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  // Si otra petición lo activó a la vez, gana el primero y se devuelve ese.
  await db
    .update(creativeAssets)
    .set({ shareToken: token, updatedAt: new Date() })
    .where(and(eq(creativeAssets.id, row.id), isNull(creativeAssets.shareToken)));
  const [current] = await db.select({ shareToken: creativeAssets.shareToken }).from(creativeAssets).where(eq(creativeAssets.id, row.id));
  return shareUrl(current?.shareToken ?? token);
}

/**
 * Revoca el enlace público: el token anterior deja de funcionar para siempre.
 * @param row Asset ya autorizado.
 */
export async function unshareAsset(row: AssetRow): Promise<void> {
  await db.update(creativeAssets).set({ shareToken: null, updatedAt: new Date() }).where(eq(creativeAssets.id, row.id));
}

/**
 * Asset compartido por su token, listo para la vista pública.
 * @param token Segmento de la URL (sin validar).
 * @returns null si el token no es válido, fue revocado o el asset no está disponible.
 */
export async function sharedAsset(token: string): Promise<SharedAsset | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const [found] = await db
    .select({ asset: creativeAssets, brandName: brands.name })
    .from(creativeAssets)
    .innerJoin(brands, eq(brands.id, creativeAssets.brandId))
    .where(and(eq(creativeAssets.shareToken, token), isNull(creativeAssets.deletedAt), eq(creativeAssets.status, "ready"), isNull(brands.deletedAt)));
  if (!found) return null;
  return toSharedAsset(found.asset, found.brandName);
}

/**
 * Arma la vista pública con URLs firmadas y el contenido de emails y blogs.
 * @param row Asset compartido.
 * @param brandName Marca dueña.
 */
async function toSharedAsset(row: AssetRow, brandName: string): Promise<SharedAsset> {
  const [email] = row.assetType === "email" ? await db.select().from(emailAssets).where(eq(emailAssets.assetId, row.id)) : [];
  const [blog] = row.assetType === "blog" ? await db.select().from(blogAssets).where(eq(blogAssets.assetId, row.id)) : [];
  return {
    type: row.assetType,
    title: row.title ?? blog?.title ?? email?.subject ?? null,
    brandName,
    url: row.fileKey ? await storage().url(row.fileKey) : null,
    width: row.width,
    height: row.height,
    email: email ? { subject: email.subject, html: email.html } : null,
    blog: blog ? { title: blog.title, bodyMd: blog.bodyMd } : null,
  };
}
