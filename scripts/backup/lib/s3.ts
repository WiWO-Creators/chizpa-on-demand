/**
 * Sincronización de un bucket S3 compatible (R2 en producción, SeaweedFS en
 * local) hacia un directorio espejo y de vuelta a un bucket nuevo. Las claves
 * son inmutables por convención (`brands/{brand}/assets/{id}/…`), así que un
 * objeto con el mismo tamaño y ETag se considera ya copiado.
 */
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const CONCURRENCY = 8;
const INDEX_FILE = ".bucket-index.json";

export interface S3Settings {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export interface ObjectInfo {
  size: number;
  etag: string;
  contentType: string;
}
export type BucketIndex = Record<string, ObjectInfo>;

/**
 * Lee la configuración S3 de variables de entorno con un prefijo.
 * @param prefix `""` para `S3_*`; `"RESTORE_"` para `RESTORE_S3_*` (con respaldo en `S3_*`).
 * @param bucketOverride Bucket explícito (restauración a un bucket nuevo).
 * @throws Error si falta el endpoint o el bucket.
 */
export function s3SettingsFromEnv(prefix: string, bucketOverride?: string): S3Settings {
  const read = (name: string) => process.env[`${prefix}${name}`] ?? process.env[name];
  const endpoint = read("S3_ENDPOINT");
  const bucket = bucketOverride ?? read("S3_BUCKET");
  if (!endpoint || !bucket) throw new Error("Faltan S3_ENDPOINT y S3_BUCKET.");
  return { endpoint, region: read("S3_REGION") ?? "auto", bucket, accessKeyId: read("S3_ACCESS_KEY_ID"), secretAccessKey: read("S3_SECRET_ACCESS_KEY") };
}

/**
 * Valida un nombre de bucket (minúsculas, dígitos, puntos y guiones).
 * @throws Error si no cumple las reglas de S3.
 */
export function assertBucketName(name: string): string {
  if (!/^[a-z0-9][a-z0-9.-]{2,62}$/.test(name)) throw new Error(`Nombre de bucket inválido: ${name}`);
  return name;
}

/** Cliente S3 con los mismos ajustes que `@chizpa/storage` (compatible con R2). */
export function s3Client(settings: S3Settings): S3Client {
  return new S3Client({
    endpoint: settings.endpoint,
    region: settings.region,
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: { accessKeyId: settings.accessKeyId || "local", secretAccessKey: settings.secretAccessKey || "local" },
  });
}

/**
 * Ruta local segura para una clave de objeto.
 * @param root Directorio espejo.
 * @param key Clave del objeto.
 * @throws Error si la clave intenta salir del directorio.
 */
export function localPathFor(root: string, key: string): string {
  if (key.includes("\0") || key.startsWith("/") || key.split("/").includes("..")) throw new Error(`Clave de objeto no segura: ${key}`);
  const path = resolve(root, ...key.split("/"));
  if (!path.startsWith(resolve(root) + sep)) throw new Error(`Clave de objeto fuera del espejo: ${key}`);
  return path;
}

/** Recorre el bucket completo con paginación. */
async function* listObjects(client: S3Client, bucket: string): AsyncGenerator<{ key: string; size: number; etag: string }> {
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
    for (const item of page.Contents ?? []) {
      if (item.Key && !item.Key.endsWith("/")) yield { key: item.Key, size: item.Size ?? 0, etag: (item.ETag ?? "").replaceAll('"', "") };
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}

/** Ejecuta tareas con concurrencia limitada. */
async function inPool<T>(items: T[], task: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await task(item);
  }));
}

/** Índice previo del espejo, o vacío si es la primera sincronización. */
async function readIndex(mirrorDir: string): Promise<BucketIndex> {
  try {
    return JSON.parse(await readFile(join(mirrorDir, INDEX_FILE), "utf8")) as BucketIndex;
  } catch {
    return {};
  }
}

export interface MirrorResult {
  objects: number;
  bytes: number;
  downloaded: number;
  skipped: number;
  index: BucketIndex;
}

/**
 * Copia el bucket a un directorio, descargando solo lo nuevo o cambiado.
 * No borra nada del espejo: un objeto purgado del bucket sigue disponible en
 * el espejo hasta que se limpie a propósito.
 * @param client Cliente S3.
 * @param bucket Bucket de origen.
 * @param mirrorDir Directorio espejo.
 * @returns Conteos y el índice (clave -> tamaño, ETag, tipo MIME) del bucket actual.
 */
export async function mirrorBucket(client: S3Client, bucket: string, mirrorDir: string): Promise<MirrorResult> {
  await mkdir(mirrorDir, { recursive: true });
  const previous = await readIndex(mirrorDir);
  const listed: { key: string; size: number; etag: string }[] = [];
  for await (const item of listObjects(client, bucket)) listed.push(item);
  const index: BucketIndex = {};
  let downloaded = 0;
  await inPool(listed, async ({ key, size, etag }) => {
    const target = localPathFor(mirrorDir, key);
    const known = previous[key];
    const present = await stat(target).then((s) => s.size === size, () => false);
    if (present && known && known.etag === etag && known.size === size) {
      index[key] = known;
      return;
    }
    const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    await mkdir(dirname(target), { recursive: true });
    const partial = `${target}.partial`;
    await pipeline(response.Body as Readable, createWriteStream(partial));
    await rename(partial, target);
    index[key] = { size, etag, contentType: response.ContentType ?? "application/octet-stream" };
    downloaded += 1;
  });
  await writeFile(join(mirrorDir, INDEX_FILE), JSON.stringify(index));
  const bytes = Object.values(index).reduce((sum, o) => sum + o.size, 0);
  return { objects: listed.length, bytes, downloaded, skipped: listed.length - downloaded, index };
}

/**
 * Sube al bucket (creándolo si falta) los objetos de un índice desde el espejo.
 * @param client Cliente S3 del destino.
 * @param bucket Bucket destino.
 * @param mirrorDir Directorio espejo.
 * @param index Objetos a restaurar.
 * @throws Error si falta algún archivo en el espejo.
 */
export async function restoreBucket(client: S3Client, bucket: string, mirrorDir: string, index: BucketIndex): Promise<void> {
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  }
  await inPool(Object.entries(index), async ([key, info]) => {
    const source = localPathFor(mirrorDir, key);
    const size = await stat(source).then((s) => s.size, () => -1);
    if (size !== info.size) throw new Error(`Falta o difiere en el espejo: ${key}`);
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: createReadStream(source), ContentLength: info.size, ContentType: info.contentType }));
  });
}

/**
 * Compara un bucket con un índice esperado.
 * @returns Diferencias (vacía si coincide en claves, tamaños y ETags comparables).
 */
export async function compareBucket(client: S3Client, bucket: string, expected: BucketIndex): Promise<string[]> {
  const actual = new Map<string, { size: number; etag: string }>();
  for await (const item of listObjects(client, bucket)) actual.set(item.key, item);
  const problems: string[] = [];
  for (const [key, info] of Object.entries(expected)) {
    const got = actual.get(key);
    if (!got) problems.push(`falta ${key}`);
    else if (got.size !== info.size) problems.push(`tamaño distinto en ${key}`);
    else if (!info.etag.includes("-") && !got.etag.includes("-") && got.etag !== info.etag) problems.push(`ETag distinto en ${key}`);
  }
  for (const key of actual.keys()) if (!expected[key]) problems.push(`sobra ${key}`);
  return problems;
}
