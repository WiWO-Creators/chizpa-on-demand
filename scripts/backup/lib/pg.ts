/**
 * Utilidades de Postgres para backup y restauración: ejecución de
 * `pg_dump`/`pg_restore` (en el host o dentro de un contenedor de podman),
 * conteo exacto de filas y checksums por tabla.
 */
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import postgres from "postgres";

const STDERR_TAIL_CHARS = 2_000;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/;

export interface PgSource {
  /** URL de conexión directa (no la del pooler: `pg_dump` necesita sesión completa). */
  url: URL;
  /** Contenedor de podman donde viven `pg_dump`/`pg_restore`; `null` = herramientas del host. */
  container: string | null;
}

export type TableStats = Record<string, { rows: number; md5?: string }>;

/**
 * Nueva URL apuntando a otra base del mismo servidor.
 * @param url URL original.
 * @param database Nombre de la base destino.
 */
export function withDatabase(url: URL, database: string): URL {
  const next = new URL(url.toString());
  next.pathname = `/${database}`;
  return next;
}

/** Nombre de la base de una URL. */
export const databaseOf = (url: URL): string => decodeURIComponent(url.pathname.slice(1));

/**
 * Valida un nombre de base o de bucket que se interpolará en SQL.
 * @throws Error si contiene caracteres fuera de `[A-Za-z0-9_]`.
 */
export function assertSafeName(name: string): string {
  if (!IDENTIFIER.test(name)) throw new Error(`Nombre inválido: ${name}`);
  return name;
}

/**
 * Comando y entorno para una herramienta de PostgreSQL. Con contenedor usa el
 * socket local del contenedor; sin él pasa la conexión por variables PG*
 * (la contraseña nunca va en los argumentos).
 */
function toolInvocation(tool: "pg_dump" | "pg_restore", source: PgSource, database: string, args: string[]) {
  const user = decodeURIComponent(source.url.username);
  if (source.container) {
    return { command: "podman", args: ["exec", "-i", source.container, tool, "-U", user, "-d", database, ...args], env: process.env };
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PGHOST: source.url.hostname,
    PGPORT: source.url.port || "5432",
    PGUSER: user,
    PGPASSWORD: decodeURIComponent(source.url.password),
    ...(source.url.searchParams.get("sslmode") ? { PGSSLMODE: source.url.searchParams.get("sslmode")! } : {}),
  };
  return { command: tool, args: ["-d", database, ...args], env };
}

/**
 * Ejecuta una herramienta conectando archivos a stdin/stdout.
 * @param tool `pg_dump` o `pg_restore`.
 * @param source Servidor de origen.
 * @param database Base sobre la que opera.
 * @param args Argumentos adicionales.
 * @param io Archivo a leer por stdin y/o a escribir con stdout.
 * @throws Error con el final de stderr si la herramienta termina con error.
 */
export async function runPgTool(tool: "pg_dump" | "pg_restore", source: PgSource, database: string, args: string[], io: { stdinFile?: string; stdoutFile?: string }): Promise<void> {
  const inv = toolInvocation(tool, source, database, args);
  const child = spawn(inv.command, inv.args, { env: inv.env, stdio: [io.stdinFile ? "pipe" : "ignore", io.stdoutFile ? "pipe" : "ignore", "pipe"] });
  let stderr = "";
  child.stderr!.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL_CHARS);
  });
  const exited = new Promise<number | null>((done, fail) => {
    child.once("error", fail);
    child.once("close", done);
  });
  const copies: Promise<void>[] = [];
  if (io.stdinFile) copies.push(pipeline(createReadStream(io.stdinFile), child.stdin!));
  if (io.stdoutFile) copies.push(pipeline(child.stdout!, createWriteStream(io.stdoutFile)));
  const [code, copied] = await Promise.all([exited, Promise.allSettled(copies)]);
  if (code !== 0) throw new Error(`${tool} terminó con código ${code}: ${stderr.trim()}`);
  const failedCopy = copied.find((result) => result.status === "rejected");
  if (failedCopy) throw (failedCopy as PromiseRejectedResult).reason;
}

/** Conexión de un solo uso para consultas de verificación. */
export function connect(url: URL) {
  return postgres(url.toString(), { max: 1, prepare: false, onnotice: () => undefined });
}

type Sql = ReturnType<typeof connect>;

/**
 * Conteo exacto de filas (y checksum opcional) de todas las tablas de usuario.
 * @param sql Conexión o transacción.
 * @param withChecksums Si es `true`, calcula un md5 independiente del orden por tabla.
 */
export async function tableStats(sql: Pick<Sql, "unsafe">, withChecksums: boolean): Promise<TableStats> {
  const tables = await sql.unsafe<{ table_schema: string; table_name: string }[]>(
    `select table_schema, table_name from information_schema.tables
     where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')
     order by 1, 2`,
  );
  const stats: TableStats = {};
  for (const { table_schema: schema, table_name: name } of tables) {
    const qualified = `"${schema.replaceAll('"', '""')}"."${name.replaceAll('"', '""')}"`;
    const [row] = await sql.unsafe<{ rows: string; md5: string | null }[]>(
      withChecksums
        ? `select count(*)::text as rows, md5(coalesce(string_agg(h, '' order by h), '')) as md5 from (select md5(t::text) as h from ${qualified} t) x`
        : `select count(*)::text as rows, null as md5 from ${qualified}`,
    );
    stats[`${schema}.${name}`] = { rows: Number(row!.rows), ...(row!.md5 ? { md5: row!.md5 } : {}) };
  }
  return stats;
}

/**
 * Compara dos conjuntos de estadísticas.
 * @returns Lista de diferencias (vacía si son idénticos).
 */
export function diffStats(expected: TableStats, actual: TableStats): string[] {
  const problems: string[] = [];
  for (const [table, want] of Object.entries(expected)) {
    const got = actual[table];
    if (!got) problems.push(`${table}: falta en la base restaurada`);
    else if (got.rows !== want.rows) problems.push(`${table}: filas ${got.rows} != ${want.rows}`);
    else if (want.md5 && got.md5 && want.md5 !== got.md5) problems.push(`${table}: checksum distinto`);
  }
  for (const table of Object.keys(actual)) if (!expected[table]) problems.push(`${table}: sobra en la base restaurada`);
  return problems;
}
