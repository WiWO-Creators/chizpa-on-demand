/**
 * Restaura un backup en una base NUEVA (y opcionalmente un bucket nuevo) y lo
 * verifica contra el manifiesto: mismos conteos por tabla (y checksums si el
 * backup los trae) y mismos objetos en el bucket. Nunca sobrescribe: si la
 * base o el bucket destino ya existen, o coinciden con los de producción,
 * se niega.
 *
 * Variables: `DATABASE_URL` (servidor destino; se cambia el nombre de la base),
 * `S3_*` o `RESTORE_S3_*` para el bucket destino, `PG_CONTAINER` opcional.
 *
 * Uso:
 *   npx tsx scripts/backup/restore.ts --backup backups/20261123T120000Z --database chizpa_restore
 *     [--bucket chizpa-restore] [--pg-container nombre]
 */
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import postgres from "postgres";
import type { Manifest } from "./lib/manifest";
import { assertSafeName, connect, diffStats, type PgSource, runPgTool, tableStats, withDatabase } from "./lib/pg";
import { assertBucketName, type BucketIndex, compareBucket, restoreBucket, s3Client, s3SettingsFromEnv } from "./lib/s3";

/** Crea la base destino; falla si ya existe. */
async function createFreshDatabase(url: URL, name: string): Promise<void> {
  const admin = postgres(withDatabase(url, "postgres").toString(), { max: 1, onnotice: () => undefined });
  try {
    const [exists] = await admin`select 1 as ok from pg_database where datname = ${name}`;
    if (exists) throw new Error(`La base ${name} ya existe: la restauración no sobrescribe. Bórrala a mano si es un ensayo.`);
    await admin.unsafe(`create database ${name}`);
  } finally {
    await admin.end();
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      backup: { type: "string" },
      database: { type: "string" },
      bucket: { type: "string" },
      "pg-container": { type: "string" },
    },
  });
  if (!values.backup || !values.database) throw new Error("Uso: --backup <directorio> --database <nombre nuevo> [--bucket <nombre nuevo>]");
  if (!process.env.DATABASE_URL) throw new Error("Falta DATABASE_URL.");
  const backupDir = resolve(values.backup);
  const manifest = JSON.parse(await readFile(join(backupDir, "manifest.json"), "utf8")) as Manifest;
  const target = assertSafeName(values.database);
  if (target === manifest.database) throw new Error("La base destino no puede ser la de origen.");

  const url = withDatabase(new URL(process.env.DATABASE_URL), target);
  const source: PgSource = { url, container: values["pg-container"] ?? process.env.PG_CONTAINER ?? null };
  const problems: string[] = [];
  const bucketSettings = values.bucket ? s3SettingsFromEnv("RESTORE_", assertBucketName(values.bucket)) : null;
  if (bucketSettings) {
    if (!manifest.bucket) throw new Error("El backup no incluye bucket.");
    if (bucketSettings.bucket === manifest.bucket.name && bucketSettings.endpoint === process.env.S3_ENDPOINT) throw new Error("El bucket destino no puede ser el de origen.");
  }

  await createFreshDatabase(url, target);
  const start = Date.now();
  await runPgTool("pg_restore", source, target, ["--no-owner", "--no-acl", "--single-transaction"], { stdinFile: join(backupDir, manifest.dump.file) });
  console.log(`pg_restore ok en ${Date.now() - start} ms`);

  const sql = connect(url);
  try {
    const actual = await tableStats(sql, manifest.checksums);
    const diffs = diffStats(manifest.tables, actual);
    const total = Object.values(actual).reduce((sum, t) => sum + t.rows, 0);
    console.log(`tablas: ${Object.keys(actual).length}, filas totales: ${total}, diferencias: ${diffs.length}`);
    problems.push(...diffs);
  } finally {
    await sql.end();
  }

  if (bucketSettings) {
    const settings = bucketSettings;
    const index = JSON.parse(await readFile(join(backupDir, "bucket-index.json"), "utf8")) as BucketIndex;
    const client = s3Client(settings);
    await restoreBucket(client, settings.bucket, join(dirname(backupDir), "bucket-mirror"), index);
    const bucketDiffs = await compareBucket(client, settings.bucket, index);
    console.log(`bucket ${settings.bucket}: ${Object.keys(index).length} objetos esperados, diferencias: ${bucketDiffs.length}`);
    problems.push(...bucketDiffs);
  }

  if (problems.length > 0) {
    console.error(`VERIFICACION FALLIDA:\n${problems.slice(0, 30).join("\n")}`);
    process.exit(2);
  }
  console.log(`restauración verificada: ${target}${values.bucket ? ` + bucket ${values.bucket}` : ""}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
