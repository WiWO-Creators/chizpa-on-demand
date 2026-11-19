import "server-only";
import { refreshDnaScore } from "@chizpa/brand";
import { schema } from "@chizpa/db";
import { AppError, type ProductInput } from "@chizpa/shared";
import { and, desc, eq } from "drizzle-orm";
import { isUuid } from "./access";
import { confirmBrandImage, imageUrl } from "./brand-dna";
import { db } from "./db";

const { brandProducts } = schema;
type ProductRow = typeof brandProducts.$inferSelect;

export interface ProductView {
  id: string;
  title: string;
  description: string | null;
  price: number | null;
  currency: string | null;
  url: string | null;
  images: { ref: string; url: string }[];
}

/**
 * Producto listo para la UI con imágenes firmadas.
 * @param row Fila de la base.
 */
async function toProductView(row: ProductRow): Promise<ProductView> {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    price: row.price === null ? null : Number(row.price),
    currency: row.currency,
    url: row.url,
    images: await Promise.all(row.images.map(async (ref) => ({ ref, url: await imageUrl(ref) }))),
  };
}

/**
 * Productos y servicios de una marca, recientes primero.
 * @param brandId Marca ya autorizada.
 */
export async function listProducts(brandId: string): Promise<ProductView[]> {
  const rows = await db.select().from(brandProducts).where(eq(brandProducts.brandId, brandId)).orderBy(desc(brandProducts.createdAt));
  return Promise.all(rows.map(toProductView));
}

/**
 * Traduce las imágenes recibidas a claves guardables: un UUID es una subida
 * nueva a confirmar; cualquier otro valor debe existir ya en el producto.
 * @param brandId Marca.
 * @param entries Imágenes enviadas por el cliente.
 * @param existing Imágenes actuales del producto (vacío al crear).
 * @throws AppError VALIDATION si una referencia no pertenece al producto.
 */
async function resolveImages(brandId: string, entries: string[], existing: string[]): Promise<string[]> {
  const resolved: string[] = [];
  for (const entry of entries) {
    if (existing.includes(entry)) resolved.push(entry);
    else if (isUuid(entry)) resolved.push(await confirmBrandImage(brandId, entry, "product"));
    else throw new AppError("VALIDATION", "Imagen de producto inválida.", [{ path: "images", message: "Referencia desconocida" }]);
  }
  return [...new Set(resolved)];
}

/**
 * Carga un producto de la marca.
 * @param brandId Marca.
 * @param productId Producto.
 * @throws AppError NOT_FOUND si no existe o es de otra marca.
 */
async function requireProduct(brandId: string, productId: string): Promise<ProductRow> {
  if (!isUuid(productId)) throw new AppError("NOT_FOUND", "Producto no encontrado.");
  const [row] = await db
    .select()
    .from(brandProducts)
    .where(and(eq(brandProducts.id, productId), eq(brandProducts.brandId, brandId)))
    .limit(1);
  if (!row) throw new AppError("NOT_FOUND", "Producto no encontrado.");
  return row;
}

/**
 * Crea un producto (título e imagen obligatorios) y recalcula el score.
 * @param brandId Marca ya autorizada.
 * @param input Datos validados.
 */
export async function createProduct(brandId: string, input: ProductInput): Promise<ProductView> {
  const images = await resolveImages(brandId, input.images, []);
  const [row] = await db
    .insert(brandProducts)
    .values({
      brandId,
      title: input.title,
      description: input.description ?? null,
      price: input.price == null ? null : String(input.price),
      currency: input.currency ?? null,
      url: input.url ?? null,
      images,
    })
    .returning();
  await refreshDnaScore(db, brandId);
  return toProductView(row!);
}

/**
 * Edita un producto.
 * @param brandId Marca ya autorizada.
 * @param productId Producto.
 * @param input Campos parciales validados.
 */
export async function updateProduct(brandId: string, productId: string, input: Partial<ProductInput>): Promise<ProductView> {
  const current = await requireProduct(brandId, productId);
  const images = input.images ? await resolveImages(brandId, input.images, current.images) : undefined;
  const [row] = await db
    .update(brandProducts)
    .set({
      title: input.title,
      description: input.description,
      price: input.price === undefined ? undefined : input.price === null ? null : String(input.price),
      currency: input.currency,
      url: input.url,
      images,
    })
    .where(eq(brandProducts.id, productId))
    .returning();
  return toProductView(row!);
}

/**
 * Borra un producto y recalcula el score.
 * @param brandId Marca ya autorizada.
 * @param productId Producto.
 */
export async function deleteProduct(brandId: string, productId: string): Promise<void> {
  await requireProduct(brandId, productId);
  await db.delete(brandProducts).where(eq(brandProducts.id, productId));
  await refreshDnaScore(db, brandId);
}
