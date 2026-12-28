/** Persistencia de grupos de errores en Postgres. */
import { type Database, schema } from "@chizpa/db";
import type { ErrorApp } from "@chizpa/db/schema";
import { and, eq, sql } from "drizzle-orm";

export interface ErrorRecord {
  fingerprint: string;
  app: ErrorApp;
  release: string | undefined;
  environment: string;
  name: string;
  message: string;
  stack: string | undefined;
  context: Record<string, unknown>;
  /** Ocurrencias que esta escritura suma (1 + las omitidas por rate-limit). */
  occurrences: number;
}

export interface UpsertResult {
  /** Primera vez que se ve esta huella en esta app. */
  isNew: boolean;
  /** Estaba `resolved` y volvió a ocurrir (queda `open`). */
  reopened: boolean;
  count: number;
}

export interface ErrorStore {
  upsertError(record: ErrorRecord): Promise<UpsertResult>;
}

/**
 * Store sobre Drizzle. Lee el estado previo y hace un upsert atómico por
 * (fingerprint, app): suma el contador, refresca la última ocurrencia y
 * reabre el grupo si estaba resuelto (un grupo ignorado sigue ignorado).
 * @param db Cliente de base de datos.
 * @returns Store de errores.
 */
export function createDbErrorStore(db: Database): ErrorStore {
  const { errorEvents } = schema;
  return {
    async upsertError(record) {
      const [previous] = await db
        .select({ status: errorEvents.status })
        .from(errorEvents)
        .where(and(eq(errorEvents.fingerprint, record.fingerprint), eq(errorEvents.app, record.app)))
        .limit(1);
      const [row] = await db
        .insert(errorEvents)
        .values({
          fingerprint: record.fingerprint,
          app: record.app,
          release: record.release,
          environment: record.environment,
          name: record.name,
          message: record.message,
          stack: record.stack,
          context: record.context,
          count: record.occurrences,
        })
        .onConflictDoUpdate({
          target: [errorEvents.fingerprint, errorEvents.app],
          set: {
            count: sql`${errorEvents.count} + ${record.occurrences}`,
            lastSeen: sql`now()`,
            release: record.release ?? null,
            environment: record.environment,
            message: record.message,
            stack: record.stack ?? null,
            context: record.context,
            status: sql`case when ${errorEvents.status} = 'resolved' then 'open' else ${errorEvents.status} end`,
          },
        })
        .returning({ count: errorEvents.count });
      return { isNew: !previous, reopened: previous?.status === "resolved", count: row?.count ?? record.occurrences };
    },
  };
}
