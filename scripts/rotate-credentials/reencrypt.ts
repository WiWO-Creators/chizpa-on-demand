/**
 * Re-cifra las credenciales de integraciones con la versión de clave actual
 * (paso 4 de la rotación; ver docs/plataforma/runbooks/rotacion-de-secretos.md).
 *
 * Recorre `integration_accounts.credentials_enc` y `seo_connections.secret_enc`.
 * Por defecto es un ensayo (no escribe); con `--apply` actualiza por lotes.
 * Es idempotente (omite lo que ya usa la versión actual) y seguro ante
 * escrituras concurrentes: cada UPDATE exige que el valor siga siendo el leído.
 * Nunca imprime secretos, solo ids, versiones y conteos.
 *
 * Variables: `DATABASE_URL` (conexión directa) y las claves
 * `CREDENTIALS_ENCRYPTION_KEY[_V<n>]` / `CREDENTIALS_ENCRYPTION_KEY_CURRENT`
 * (deben estar TODAS las versiones que aún haya en la base).
 *
 * Uso:
 *   npx tsx scripts/rotate-credentials/reencrypt.ts [--apply] [--batch 100]
 *
 * Sale con código 1 si alguna fila no se pudo descifrar o actualizar.
 * Haz un backup antes de `--apply` (scripts/backup/backup.ts).
 */
import { parseArgs } from "node:util";
import { credentialKeysFromEnv, decryptSecret, type KeyRing, rotateSecret, sealedVersion } from "@chizpa/integrations";
import postgres from "postgres";

const DEFAULT_BATCH = 100;
const MAX_BATCH = 1_000;

/** Tablas y columnas con secretos cifrados (identificadores fijos, nunca de entrada externa). */
const TARGETS = [
  { table: "integration_accounts", column: "credentials_enc" },
  { table: "seo_connections", column: "secret_enc" },
] as const;

type Target = (typeof TARGETS)[number];
type Row = { id: string; value: string };

interface Summary {
  table: string;
  scanned: number;
  rotated: number;
  alreadyCurrent: number;
  failed: number;
}

/**
 * Lee un lote de filas con secretos que aún no usan la versión actual.
 * @param sql Conexión.
 * @param target Tabla y columna.
 * @param current Versión actual (se excluye por prefijo).
 * @param afterId Cursor: solo ids mayores (paginación estable).
 * @param limit Tamaño del lote.
 */
async function readBatch(sql: postgres.Sql, target: Target, current: number, afterId: string | null, limit: number): Promise<Row[]> {
  const { table, column } = target;
  const prefix = `v${current}:%`;
  return sql<Row[]>`
    select id::text as id, ${sql(column)} as value
    from ${sql(table)}
    where ${sql(column)} is not null
      and ${sql(column)} not like ${prefix}
      and (${afterId}::text is null or id::text > ${afterId}::text)
    order by id::text
    limit ${limit}`;
}

/**
 * Procesa una tabla: re-cifra cada fila del lote y, con `apply`, la guarda
 * solo si el valor no cambió desde la lectura.
 * @returns Conteos de la tabla.
 */
async function processTarget(sql: postgres.Sql, target: Target, ring: KeyRing, apply: boolean, batch: number): Promise<Summary> {
  const summary: Summary = { table: target.table, scanned: 0, rotated: 0, alreadyCurrent: 0, failed: 0 };
  let afterId: string | null = null;
  for (;;) {
    const rows = await readBatch(sql, target, ring.current, afterId, batch);
    if (rows.length === 0) break;
    afterId = rows[rows.length - 1]!.id;
    await sql.begin(async (tx) => {
      for (const row of rows) {
        summary.scanned += 1;
        try {
          const next = rotateSecret(row.value, ring);
          if (next === null) {
            summary.alreadyCurrent += 1;
            continue;
          }
          if (decryptSecret(next, ring) !== decryptSecret(row.value, ring)) throw new Error("La verificación del nuevo cifrado no coincide.");
          if (apply) {
            const updated = await tx`
              update ${tx(target.table)} set ${tx(target.column)} = ${next}
              where id::text = ${row.id} and ${tx(target.column)} = ${row.value}`;
            if (updated.count !== 1) throw new Error("La fila cambió durante el proceso; vuelve a ejecutar.");
          }
          summary.rotated += 1;
        } catch (error) {
          summary.failed += 1;
          const reason = error instanceof Error ? error.message : "error desconocido";
          console.error(`${target.table}.${target.column} id=${row.id} (v${sealedVersion(row.value) ?? "?"}): ${reason}`);
        }
      }
    });
  }
  return summary;
}

/** Valida `--batch`. @throws Error si no es un entero entre 1 y {@link MAX_BATCH}. */
function parseBatch(raw: string | undefined): number {
  const batch = raw === undefined ? DEFAULT_BATCH : Number(raw);
  if (!Number.isInteger(batch) || batch < 1 || batch > MAX_BATCH) throw new Error(`--batch debe ser un entero entre 1 y ${MAX_BATCH}.`);
  return batch;
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { apply: { type: "boolean", default: false }, batch: { type: "string" } } });
  const batch = parseBatch(values.batch);
  const ring = credentialKeysFromEnv(process.env);
  if (!ring) throw new Error("No hay claves de cifrado configuradas (CREDENTIALS_ENCRYPTION_KEY).");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL no está configurada.");

  console.log(`${values.apply ? "APLICANDO" : "ENSAYO (no escribe)"}: re-cifrando a la versión v${ring.current}.`);
  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => undefined });
  try {
    const results: Summary[] = [];
    for (const target of TARGETS) results.push(await processTarget(sql, target, ring, values.apply, batch));
    console.table(results);
    const failed = results.reduce((sum, r) => sum + r.failed, 0);
    if (!values.apply) console.log("Ensayo terminado. Repite con --apply para guardar los cambios.");
    return failed > 0 ? 1 : 0;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
