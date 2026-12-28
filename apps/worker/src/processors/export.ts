/**
 * Exporta assets de la Library a un ZIP en el bucket, en streaming: cada
 * archivo se descarga, se agrega sin recomprimir y se sube por partes.
 */
import { schema } from "@chizpa/db";
import type { ExportJob } from "@chizpa/jobs";
import { exportKey } from "@chizpa/storage";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { Zip, ZipPassThrough } from "fflate";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import type { WorkerDeps } from "../deps";

const { creativeAssets, emailAssets, blogAssets } = schema;
type AssetRow = typeof creativeAssets.$inferSelect;

/** Nombre seguro y único dentro del ZIP. */
function entryName(row: AssetRow, index: number, extension: string): string {
  const base = (row.title ?? row.prompt ?? row.assetType).replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 50) || row.assetType;
  return `${String(index + 1).padStart(3, "0")}-${base}.${extension}`;
}

/**
 * Contenido de un asset para el ZIP, o `null` si no tiene nada exportable.
 * @param deps Dependencias.
 * @param row Asset listo.
 * @param index Posición, para el nombre.
 */
async function entryFor(deps: WorkerDeps, row: AssetRow, index: number): Promise<{ name: string; data: Uint8Array } | null> {
  const encoder = new TextEncoder();
  if (row.fileKey) {
    const extension = row.fileKey.split(".").pop() ?? "bin";
    return { name: entryName(row, index, extension), data: await deps.storage.get(row.fileKey) };
  }
  if (row.assetType === "email") {
    const [email] = await deps.db.select().from(emailAssets).where(eq(emailAssets.assetId, row.id));
    return email ? { name: entryName(row, index, "html"), data: encoder.encode(email.html) } : null;
  }
  if (row.assetType === "blog") {
    const [blog] = await deps.db.select().from(blogAssets).where(eq(blogAssets.assetId, row.id));
    return blog ? { name: entryName(row, index, "md"), data: encoder.encode(`# ${blog.title}\n\n${blog.bodyMd}`) } : null;
  }
  return null;
}

/**
 * Arma el ZIP y lo sube.
 * @param deps Dependencias.
 * @param exportId Id del job (nombre del archivo).
 * @param job Marca y assets.
 * @returns Clave del ZIP y cantidad de archivos incluidos.
 * @throws Error si ningún asset es exportable.
 */
export async function processExport(deps: WorkerDeps, exportId: string, job: ExportJob): Promise<{ key: string; files: number }> {
  const rows = await deps.db
    .select()
    .from(creativeAssets)
    .where(and(eq(creativeAssets.brandId, job.brandId), inArray(creativeAssets.id, job.assetIds), eq(creativeAssets.status, "ready"), isNull(creativeAssets.deletedAt)));
  if (rows.length === 0) throw new Error("No hay assets listos para exportar.");
  // La numeración del ZIP sigue el orden en que el usuario eligió los assets.
  const position = new Map(job.assetIds.map((id, index) => [id, index]));
  rows.sort((a, b) => position.get(a.id)! - position.get(b.id)!);

  const key = exportKey(job.brandId, exportId);
  const output = new PassThrough();
  const zipError = new Promise<never>((_, reject) => output.once("error", reject));
  const zip = new Zip((error, chunk, final) => {
    if (error) return void output.destroy(error);
    output.write(chunk);
    if (final) output.end();
  });
  const upload = deps.storage.putStream(key, output, "application/zip");

  let files = 0;
  for (const [index, row] of rows.entries()) {
    const entry = await entryFor(deps, row, index);
    if (!entry) continue;
    const file = new ZipPassThrough(entry.name);
    zip.add(file);
    file.push(entry.data, true);
    files += 1;
    // Respeta la contrapresión de la subida antes de descargar el siguiente.
    if (output.writableNeedDrain) await Promise.race([once(output, "drain"), zipError]);
  }
  zip.end();
  await Promise.race([upload, zipError]);
  return { key, files };
}
