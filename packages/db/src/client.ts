import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

/** Cliente tipado; `$client` expone el pool para cerrarlo en scripts y workers. */
export type Database = PostgresJsDatabase<typeof schema> & { $client: postgres.Sql };

type ClientOptions = {
  /** Conexiones máximas del pool. En funciones serverless conviene 1. */
  max?: number;
};

/**
 * Crea un cliente Drizzle sobre postgres.js.
 *
 * @param url Cadena de conexión (en Vercel, la del pooler de Neon).
 * @param options Tamaño del pool.
 * @returns Cliente tipado con el esquema completo.
 * @throws Error si la URL está vacía.
 */
export function createDb(url: string | undefined, options: ClientOptions = {}): Database {
  if (!url) throw new Error("DATABASE_URL no está configurada.");
  // prepare: false es obligatorio detrás del pooler de Neon (modo transacción).
  const sql = postgres(url, { max: options.max ?? 10, prepare: false });
  return drizzle(sql, { schema });
}
