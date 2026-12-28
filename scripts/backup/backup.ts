/**
 * Backup completo: dump de Postgres (formato custom, snapshot consistente) +
 * espejo incremental del bucket S3 + manifiesto con conteos por tabla.
 *
 * Variables: `DATABASE_URL` (conexión directa), `S3_ENDPOINT`, `S3_BUCKET`,
 * `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`, y opcionalmente
 * `BACKUP_DIR`, `BACKUP_KEEP_DAYS`, `PG_CONTAINER`.
 *
 * Uso:
 *   npx tsx scripts/backup/backup.ts [--out dir] [--database nombre] [--checksums]
 *     [--skip-bucket] [--pg-container nombre] [--keep-days 30]
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Manifest } from "./lib/manifest";
import { assertSafeName, connect, databaseOf, type PgSource, runPgTool, tableStats, withDatabase } from "./lib/pg";
import { mirrorBucket, s3Client, s3SettingsFromEnv } from "./lib/s3";

const DEFAULT_KEEP_DAYS = 30;
const DAY_MS = 86_400_000;
const STAMP = /^\d{8}T\d{6}Z$/;

/** Marca de tiempo UTC ordenable, apta para nombre de directorio. */
function stamp(date: Date): string {
  return date.toISOString().replaceAll(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

/** SHA-256 de un archivo, por streaming. */
async function sha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * Borra los backups más viejos que el límite (solo directorios con formato de marca de tiempo).
 * @param root Carpeta de backups.
 * @param keepDays Días a conservar.
 * @returns Cantidad de backups borrados.
 */
async function prune(root: string, keepDays: number): Promise<number> {
  const limit = Date.now() - keepDays * DAY_MS;
  let removed = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !STAMP.test(entry.name)) continue;
    const created = Date.parse(entry.name.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, "$1-$2-$3T$4:$5:$6Z"));
    if (created < limit) {
      await rm(join(root, entry.name), { recursive: true, force: true });
      removed += 1;
    }
  }
  return removed;
}

/**
 * Vuelca la base con un snapshot exportado: el dump y los conteos ven
 * exactamente el mismo instante aunque haya escrituras en curso.
 */
async function dumpDatabase(source: PgSource, database: string, file: string, withChecksums: boolean) {
  const sql = connect(source.url);
  try {
    return await sql.begin("isolation level repeatable read", async (tx) => {
      const [row] = (await tx`select pg_export_snapshot() as snapshot, current_setting('server_version') as version`) as unknown as { snapshot: string; version: string }[];
      if (!row) throw new Error("No se pudo exportar el snapshot de Postgres.");
      const tables = await tableStats(tx, withChecksums);
      await runPgTool("pg_dump", source, database, ["--format=custom", "--no-owner", "--no-acl", `--snapshot=${row.snapshot}`], { stdoutFile: file });
      return { tables, serverVersion: row.version };
    });
  } finally {
    await sql.end();
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      database: { type: "string" },
      checksums: { type: "boolean", default: false },
      "skip-bucket": { type: "boolean", default: false },
      "pg-container": { type: "string" },
      "keep-days": { type: "string" },
    },
  });
  if (!process.env.DATABASE_URL) throw new Error("Falta DATABASE_URL.");
  const baseUrl = new URL(process.env.DATABASE_URL);
  const url = values.database ? withDatabase(baseUrl, assertSafeName(values.database)) : baseUrl;
  const database = databaseOf(url);
  const source: PgSource = { url, container: values["pg-container"] ?? process.env.PG_CONTAINER ?? null };
  const root = resolve(values.out ?? process.env.BACKUP_DIR ?? "backups");
  const keepDays = Number(values["keep-days"] ?? process.env.BACKUP_KEEP_DAYS ?? DEFAULT_KEEP_DAYS);
  if (!Number.isFinite(keepDays) || keepDays < 1) throw new Error("--keep-days debe ser un número >= 1.");

  const dir = join(root, stamp(new Date()));
  await mkdir(dir, { recursive: true });
  const dumpFile = join(dir, "db.dump");

  const dumpStart = Date.now();
  const { tables, serverVersion } = await dumpDatabase(source, database, dumpFile, values.checksums);
  const dumpMs = Date.now() - dumpStart;
  const dumpBytes = (await stat(dumpFile)).size;
  console.log(`dump ok: ${database} ${(dumpBytes / 1024 / 1024).toFixed(2)} MB en ${dumpMs} ms, ${Object.keys(tables).length} tablas`);

  let bucket: Manifest["bucket"] = null;
  let bucketMs = 0;
  if (!values["skip-bucket"]) {
    const settings = s3SettingsFromEnv("");
    const start = Date.now();
    const result = await mirrorBucket(s3Client(settings), settings.bucket, join(root, "bucket-mirror"));
    bucketMs = Date.now() - start;
    await writeFile(join(dir, "bucket-index.json"), JSON.stringify(result.index));
    bucket = { name: settings.bucket, objects: result.objects, bytes: result.bytes, downloaded: result.downloaded };
    console.log(`bucket ok: ${result.objects} objetos (${result.downloaded} nuevos, ${result.skipped} ya copiados) en ${bucketMs} ms`);
  }

  const manifest: Manifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    database,
    dump: { file: "db.dump", bytes: dumpBytes, sha256: await sha256(dumpFile), serverVersion },
    tables,
    checksums: values.checksums,
    bucket,
    durationMs: { dump: dumpMs, bucket: bucketMs },
  };
  await writeFile(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const removed = await prune(root, keepDays);
  console.log(`backup listo: ${dir}${removed ? ` (${removed} backups viejos borrados)` : ""}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
