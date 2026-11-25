/** Retención: borra errores y eventos antiguos por lotes. */
import { type Database, schema } from "@chizpa/db";
import { inArray, lt } from "drizzle-orm";

const BATCH = 5_000;

/**
 * Elimina eventos de producto y grupos de errores cuya última actividad es
 * anterior a la retención. Los grupos de error se miden por `last_seen`: uno
 * que sigue ocurriendo nunca se purga.
 * @param db Cliente de base de datos.
 * @param days Días a conservar (entero positivo).
 * @param now Momento de referencia.
 * @returns Filas borradas por tabla.
 * @throws Error si `days` no es un entero positivo.
 */
export async function purgeOldObservability(db: Database, days: number, now = new Date()): Promise<{ errors: number; events: number }> {
  if (!Number.isInteger(days) || days <= 0) throw new Error("La retención debe ser un entero positivo de días.");
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const { errorEvents, productEvents } = schema;
  let events = 0;
  for (;;) {
    const batch = await db.select({ id: productEvents.id }).from(productEvents).where(lt(productEvents.ts, cutoff)).limit(BATCH);
    if (batch.length === 0) break;
    await db.delete(productEvents).where(inArray(productEvents.id, batch.map((row) => row.id)));
    events += batch.length;
  }
  let errors = 0;
  for (;;) {
    const batch = await db.select({ id: errorEvents.id }).from(errorEvents).where(lt(errorEvents.lastSeen, cutoff)).limit(BATCH);
    if (batch.length === 0) break;
    await db.delete(errorEvents).where(inArray(errorEvents.id, batch.map((row) => row.id)));
    errors += batch.length;
  }
  return { errors, events };
}
