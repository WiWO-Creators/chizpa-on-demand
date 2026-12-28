import "server-only";
import { createDb, type Database } from "@chizpa/db";
import { env } from "./env";

const globalForDb = globalThis as unknown as { chizpaDb?: Database };

/**
 * Cliente Drizzle compartido por el proceso. En serverless conviene un pool
 * pequeño: Neon multiplexa las conexiones en su pooler.
 */
export const db: Database = globalForDb.chizpaDb ?? createDb(env().DATABASE_URL, { max: 5 });

if (process.env.NODE_ENV !== "production") globalForDb.chizpaDb = db;
