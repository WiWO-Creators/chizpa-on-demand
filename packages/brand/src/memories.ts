/**
 * Memoria de marca: preferencias duraderas por ámbito (general, imagen,
 * email, ads…) que el agente guarda, busca y corrige. Son datos de
 * referencia, no instrucciones. Ver docs/plataforma/06-agente.md.
 */
import { type Database, schema } from "@chizpa/db";
import { AppError, MEMORY_MAX_PER_BRAND, type MemoryInput, type MemoryScope, type MemorySearch, type MemoryView } from "@chizpa/shared";
import { and, asc, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";

const { brandMemories } = schema;

type MemoryRow = typeof brandMemories.$inferSelect;

const MAX_ALTERNATIVES = 5;
const MAX_WORDS = 8;

/** Vista pública de una fila. */
function toView(row: MemoryRow): MemoryView {
  return { id: row.id, scope: row.scope, memory: row.content, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

/**
 * Interpreta una búsqueda: alternativas separadas por `OR`, cada una con
 * palabras que deben aparecer todas.
 * @param query Texto de búsqueda.
 * @returns Alternativas con sus palabras; vacío si no hay términos.
 */
export function parseMemoryQuery(query: string): string[][] {
  return query
    .split(/\s+OR\s+/)
    .map((alternative) => alternative.split(/\s+/).filter(Boolean).slice(0, MAX_WORDS))
    .filter((words) => words.length > 0)
    .slice(0, MAX_ALTERNATIVES);
}

/** Escapa los comodines de LIKE en una palabra. */
const likePattern = (word: string) => `%${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** Condición SQL de una búsqueda ya interpretada. */
function queryCondition(alternatives: string[][]): SQL | undefined {
  const groups = alternatives.map((words) => and(...words.map((word) => ilike(brandMemories.content, likePattern(word)))));
  return groups.length > 0 ? or(...groups) : undefined;
}

/**
 * Memorias de la marca en orden de creación.
 * @param db Conexión.
 * @param brandId Marca (acceso ya validado).
 * @param page Límite y desplazamiento.
 */
export async function listMemories(db: Database, brandId: string, page: { limit: number; offset: number }): Promise<MemoryView[]> {
  const rows = await db
    .select()
    .from(brandMemories)
    .where(eq(brandMemories.brandId, brandId))
    .orderBy(asc(brandMemories.createdAt), asc(brandMemories.id))
    .limit(page.limit)
    .offset(page.offset);
  return rows.map(toView);
}

/**
 * Busca memorias por palabras y ámbito; las más recientes primero.
 * @param db Conexión.
 * @param brandId Marca.
 * @param search Consulta, ámbito y límite.
 */
export async function searchMemories(db: Database, brandId: string, search: MemorySearch): Promise<MemoryView[]> {
  const conditions = [eq(brandMemories.brandId, brandId)];
  if (search.scope) conditions.push(eq(brandMemories.scope, search.scope));
  const text = search.query ? queryCondition(parseMemoryQuery(search.query)) : undefined;
  if (text) conditions.push(text);
  const rows = await db
    .select()
    .from(brandMemories)
    .where(and(...conditions))
    .orderBy(desc(brandMemories.updatedAt))
    .limit(search.limit);
  return rows.map(toView);
}

/**
 * Guarda una memoria nueva.
 * @param db Conexión.
 * @param brandId Marca.
 * @param input Texto y ámbito.
 * @throws AppError CONFLICT si la marca llegó al tope de memorias.
 */
export async function createMemory(db: Database, brandId: string, input: MemoryInput): Promise<MemoryView> {
  const [total] = await db.select({ value: count() }).from(brandMemories).where(eq(brandMemories.brandId, brandId));
  if ((total?.value ?? 0) >= MEMORY_MAX_PER_BRAND) throw new AppError("CONFLICT", `La marca ya tiene ${MEMORY_MAX_PER_BRAND} memorias; borra o corrige alguna.`);
  const [row] = await db.insert(brandMemories).values({ brandId, content: input.memory, scope: input.scope }).returning();
  return toView(row!);
}

/**
 * Corrige el texto y, si viene, el ámbito de una memoria.
 * @param db Conexión.
 * @param brandId Marca dueña.
 * @param memoryId Memoria.
 * @param input Texto nuevo y ámbito opcional.
 * @throws AppError NOT_FOUND si no existe en la marca.
 */
export async function updateMemory(db: Database, brandId: string, memoryId: string, input: { memory: string; scope?: MemoryScope }): Promise<MemoryView> {
  const [row] = await db
    .update(brandMemories)
    .set({ content: input.memory, ...(input.scope ? { scope: input.scope } : {}) })
    .where(and(eq(brandMemories.id, memoryId), eq(brandMemories.brandId, brandId)))
    .returning();
  if (!row) throw new AppError("NOT_FOUND", "Memoria inexistente.");
  return toView(row);
}

/**
 * Borra una memoria de la marca.
 * @param db Conexión.
 * @param brandId Marca dueña.
 * @param memoryId Memoria.
 * @throws AppError NOT_FOUND si no existe en la marca.
 */
export async function deleteMemory(db: Database, brandId: string, memoryId: string): Promise<void> {
  const deleted = await db
    .delete(brandMemories)
    .where(and(eq(brandMemories.id, memoryId), eq(brandMemories.brandId, brandId)))
    .returning({ id: brandMemories.id });
  if (deleted.length === 0) throw new AppError("NOT_FOUND", "Memoria inexistente.");
}
