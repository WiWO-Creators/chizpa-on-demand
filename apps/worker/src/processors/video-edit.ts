/** Edición local de video con ffmpeg (sin proveedor externo): recorte entre dos segundos. */
import { run, withTempDir } from "@chizpa/ai";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Recorta un video conservando el tramo [start, end] y lo recodifica a MP4
 * H.264/AAC (corte exacto, no solo por keyframes).
 * @param ffmpeg Ruta de ffmpeg.
 * @param bytes Video de origen.
 * @param startSeconds Inicio del tramo, en segundos (>= 0).
 * @param endSeconds Fin del tramo, en segundos (> inicio).
 * @param signal Cancelación.
 * @returns MP4 recortado.
 * @throws RangeError si el tramo es inválido; Error si ffmpeg falla.
 */
export async function trimVideoBytes(ffmpeg: string, bytes: Uint8Array, startSeconds: number, endSeconds: number, signal?: AbortSignal): Promise<Uint8Array> {
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0 || endSeconds <= startSeconds) {
    throw new RangeError("El tramo a conservar es inválido.");
  }
  return withTempDir(async (dir) => {
    const input = join(dir, "input.mp4");
    const output = join(dir, "trimmed.mp4");
    await writeFile(input, bytes);
    const args = [
      "-y", "-v", "error",
      "-i", input,
      "-ss", String(startSeconds),
      "-t", String(endSeconds - startSeconds),
      "-c:v", "libx264", "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-movflags", "+faststart",
      output,
    ];
    await run(ffmpeg, args, signal);
    return new Uint8Array(await readFile(output));
  });
}
