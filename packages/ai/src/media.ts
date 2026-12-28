/**
 * Utilidades de ffmpeg/ffprobe para video. Siempre se invocan con `spawn` y un
 * arreglo de argumentos (nunca una línea de shell) sobre archivos temporales.
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Tope de salida capturada de un proceso (para mensajes de error y JSON de ffprobe). */
const MAX_OUTPUT = 64 * 1024;

export interface VideoProbe {
  width: number;
  height: number;
  durationSeconds: number;
}

/**
 * Ejecuta un binario y devuelve su stdout.
 * @param command Ruta del binario.
 * @param args Argumentos, sin interpretar por shell.
 * @param signal Cancelación.
 * @throws Error si el proceso falla o sale con código distinto de 0.
 */
export function run(command: string, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { signal, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-MAX_OUTPUT);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`${command} salió con código ${code}: ${stderr.slice(-500)}`));
    });
  });
}

/**
 * Crea un directorio temporal, ejecuta `work` y lo borra siempre.
 * @param work Trabajo que recibe la ruta del directorio.
 */
export async function withTempDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "chizpa-media-"));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Lee dimensiones y duración de un video.
 * @param ffprobe Ruta de ffprobe.
 * @param file Archivo de video.
 * @param signal Cancelación.
 * @throws Error si no hay pista de video legible.
 */
export async function probeVideoFile(ffprobe: string, file: string, signal?: AbortSignal): Promise<VideoProbe> {
  const output = await run(
    ffprobe,
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", file],
    signal,
  );
  const parsed = JSON.parse(output) as { streams?: { width?: number; height?: number }[]; format?: { duration?: string } };
  const stream = parsed.streams?.[0];
  const durationSeconds = Number(parsed.format?.duration);
  if (!stream?.width || !stream.height || !Number.isFinite(durationSeconds)) throw new Error("Video sin pista legible");
  return { width: stream.width, height: stream.height, durationSeconds };
}

/**
 * Extrae un fotograma (en el segundo indicado o el primero) como PNG.
 * @param ffmpeg Ruta de ffmpeg.
 * @param file Archivo de video.
 * @param dir Directorio temporal donde escribir el fotograma.
 * @param signal Cancelación.
 */
export async function extractFrame(ffmpeg: string, file: string, dir: string, signal?: AbortSignal): Promise<Uint8Array> {
  const out = join(dir, "frame.png");
  await run(ffmpeg, ["-y", "-v", "error", "-i", file, "-frames:v", "1", out], signal);
  return new Uint8Array(await readFile(out));
}

/**
 * Lee metadatos y un fotograma de portada de un video en memoria.
 * @param paths Rutas de ffmpeg y ffprobe.
 * @param bytes MP4 u otro contenedor soportado.
 * @param signal Cancelación.
 */
export function inspectVideo(
  paths: { ffmpegPath: string; ffprobePath: string },
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<VideoProbe & { frame: Uint8Array }> {
  return withTempDir(async (dir) => {
    const file = join(dir, "input.mp4");
    await writeFile(file, bytes);
    const probe = await probeVideoFile(paths.ffprobePath, file, signal);
    const frame = await extractFrame(paths.ffmpegPath, file, dir, signal);
    return { ...probe, frame };
  });
}
