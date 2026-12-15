/**
 * Generación de video: proveedor real (cola asíncrona de fal) o falso (ffmpeg
 * sobre una imagen de muestra). Devuelve el MP4 y una portada WebP.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { AiConfig, VideoConfig } from "./config";
import { fakeImage } from "./images";
import { inspectVideo, run, withTempDir } from "./media";

export const VIDEO_ASPECT_RATIOS = ["1:1", "9:16", "16:9"] as const;
export type VideoAspectRatio = (typeof VIDEO_ASPECT_RATIOS)[number];
export const VIDEO_DURATIONS = [5, 10] as const;
export type VideoDuration = (typeof VIDEO_DURATIONS)[number];

const FAL_QUEUE_URL = "https://queue.fal.run";
/** Tope de tamaño de un video descargado del proveedor. */
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const POSTER_WIDTH = 720;
const FAKE_FPS = 6;

export interface VideoInput {
  prompt: string;
  aspectRatio: VideoAspectRatio;
  durationSeconds: VideoDuration;
  /** Imagen inicial (image-to-video). */
  image?: Uint8Array;
  /** Imagen final: el video transiciona de `image` a esta. Requiere `image`. */
  lastImage?: Uint8Array;
}

export interface GeneratedVideo {
  bytes: Uint8Array;
  mime: "video/mp4";
  width: number;
  height: number;
  durationSeconds: number;
  /** Portada en WebP. */
  poster: Uint8Array;
}

interface FalQueued {
  status_url: string;
  response_url: string;
}

/**
 * Convierte un fotograma en portada WebP.
 * @param frame Imagen de origen.
 */
async function toPoster(frame: Uint8Array): Promise<Uint8Array> {
  const poster = await sharp(frame).resize({ width: POSTER_WIDTH, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  return new Uint8Array(poster);
}

/**
 * Video de muestra para el modo `fake`: la imagen falsa (o la imagen inicial)
 * fija durante la duración pedida, en H.264 apto para web.
 * @param config Rutas de ffmpeg.
 * @param input Prompt, formato, duración e imagen opcional.
 * @param signal Cancelación.
 */
export async function fakeVideo(
  config: VideoConfig,
  input: Pick<VideoInput, "prompt" | "aspectRatio"> & { durationSeconds: number },
  signal?: AbortSignal,
): Promise<GeneratedVideo> {
  const still = await fakeImage({ prompt: input.prompt, aspectRatio: input.aspectRatio });
  return withTempDir(async (dir) => {
    const source = join(dir, "still.png");
    const out = join(dir, "out.mp4");
    await writeFile(source, still.bytes);
    await run(
      config.ffmpegPath,
      ["-y", "-v", "error", "-loop", "1", "-framerate", String(FAKE_FPS), "-i", source, "-t", String(input.durationSeconds),
        "-c:v", "libx264", "-preset", "ultrafast", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out],
      signal,
    );
    return {
      bytes: new Uint8Array(await readFile(out)),
      mime: "video/mp4",
      width: still.width,
      height: still.height,
      durationSeconds: input.durationSeconds,
      poster: await toPoster(still.bytes),
    };
  });
}

/**
 * Cuerpo de la petición a fal según el modo (texto o imagen inicial).
 * @param input Datos del video.
 */
export function falVideoBody(input: VideoInput): Record<string, unknown> {
  const body: Record<string, unknown> = { prompt: input.prompt, duration: String(input.durationSeconds) };
  if (input.image) body.image_url = dataUri(input.image);
  else body.aspect_ratio = input.aspectRatio;
  if (input.image && input.lastImage) body.tail_image_url = dataUri(input.lastImage);
  return body;
}

/** Imagen como data URI PNG para fal. */
function dataUri(bytes: Uint8Array): string {
  return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
}

/** Modelo de fal según las imágenes de entrada. */
function videoModel(config: VideoConfig, input: VideoInput): string {
  if (input.image && input.lastImage) return config.framesModel;
  return input.image ? config.imageModel : config.textModel;
}

/**
 * Llama a fal con la clave del proveedor y devuelve el JSON.
 * @param key Clave de fal.
 * @param url URL absoluta de fal.
 * @param init Opciones de fetch.
 * @throws Error si la respuesta no es 2xx.
 */
async function falJson<T>(key: string, url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" } });
  if (!response.ok) throw new Error(`fal respondió ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return (await response.json()) as T;
}

/**
 * Espera a que la petición encolada termine.
 * @param config Configuración de video.
 * @param key Clave de fal.
 * @param queued URLs de estado y resultado.
 * @param signal Cancelación.
 * @throws Error si fal falla o se supera `timeoutMs`.
 */
async function waitForFal(config: VideoConfig, key: string, queued: FalQueued, signal?: AbortSignal): Promise<void> {
  const deadline = Date.now() + config.timeoutMs;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    const { status } = await falJson<{ status: string }>(key, queued.status_url, { method: "GET", signal });
    if (status === "COMPLETED") return;
    if (status !== "IN_QUEUE" && status !== "IN_PROGRESS") throw new Error(`fal devolvió el estado ${status}`);
    await new Promise((resolve) => setTimeout(resolve, config.pollMs));
  }
  throw new Error("El proveedor de video superó el tiempo máximo");
}

/**
 * Descarga el MP4 resultante con tope de tamaño.
 * @param url URL HTTPS del video.
 * @param signal Cancelación.
 * @throws Error si la URL no es HTTPS, falla o excede el tope.
 */
async function downloadVideo(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  if (new URL(url).protocol !== "https:") throw new Error("URL de video no segura");
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Descarga de video falló: ${response.status}`);
  const length = Number(response.headers.get("content-length"));
  if (length > MAX_VIDEO_BYTES) throw new Error("Video demasiado grande");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_VIDEO_BYTES) throw new Error("Video demasiado grande");
  return bytes;
}

/**
 * Ejecuta un modelo de video en la cola de fal y devuelve el MP4.
 * @param config Configuración de video.
 * @param model Id del modelo en fal.
 * @param body Entrada del modelo.
 * @param signal Cancelación.
 * @throws Error si falta `FAL_KEY` o el proveedor falla.
 */
export async function runFalVideo(config: VideoConfig, model: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<Uint8Array> {
  const key = config.falKey;
  if (!key) throw new Error("FAL_KEY no está configurada");
  const queued = await falJson<FalQueued>(key, `${FAL_QUEUE_URL}/${model}`, { method: "POST", body: JSON.stringify(body), signal });
  await waitForFal(config, key, queued, signal);
  const result = await falJson<{ video?: { url?: string } }>(key, queued.response_url, { method: "GET", signal });
  if (!result.video?.url) throw new Error("fal no devolvió un video");
  return downloadVideo(result.video.url, signal);
}

const GOOGLE_API_URL = "https://generativelanguage.googleapis.com/v1beta";
/** Duración Veo (4, 6 u 8 s) más cercana a las que ofrece Chizpa. */
const VEO_DURATIONS: Record<VideoDuration, number> = { 5: 6, 10: 8 };

/**
 * Cuerpo de la petición a Veo (Gemini API). Veo solo admite 16:9 y 9:16: el 1:1 se genera en 16:9.
 * @param input Datos del video.
 */
export function veoVideoBody(input: VideoInput): Record<string, unknown> {
  const instance: Record<string, unknown> = { prompt: input.prompt };
  if (input.image) instance.image = { inlineData: { mimeType: "image/png", data: Buffer.from(input.image).toString("base64") } };
  if (input.image && input.lastImage) instance.lastFrame = { inlineData: { mimeType: "image/png", data: Buffer.from(input.lastImage).toString("base64") } };
  const lastFrame = Boolean(input.image && input.lastImage);
  return {
    instances: [instance],
    parameters: { aspectRatio: input.aspectRatio === "9:16" ? "9:16" : "16:9", durationSeconds: lastFrame ? 8 : VEO_DURATIONS[input.durationSeconds] },
  };
}

/**
 * Llama a la Gemini API con la clave de Google y devuelve el JSON.
 * @param key Clave de Google.
 * @param url URL absoluta.
 * @param init Opciones de fetch.
 * @throws Error si la respuesta no es 2xx.
 */
async function googleJson<T>(key: string, url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "x-goog-api-key": key, "Content-Type": "application/json" } });
  if (!response.ok) throw new Error(`Google respondió ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return (await response.json()) as T;
}

interface VeoOperation {
  name: string;
  done?: boolean;
  error?: { message?: string };
  response?: { generateVideoResponse?: { generatedSamples?: { video?: { uri?: string } }[]; raiMediaFilteredReasons?: string[] } };
}

/**
 * Genera un video con Veo (operación asíncrona de la Gemini API) y devuelve el MP4.
 * @param config Configuración de video.
 * @param input Datos del video.
 * @param signal Cancelación.
 * @throws Error si falta la clave, el proveedor falla, filtra el contenido o se supera `timeoutMs`.
 */
export async function runVeoVideo(config: VideoConfig, input: VideoInput, signal?: AbortSignal): Promise<Uint8Array> {
  const key = config.googleKey;
  if (!key) throw new Error("Falta la clave de Google (GOOGLE_GENERATIVE_AI_API_KEY o GEMINI_API_KEY)");
  const started = await googleJson<VeoOperation>(key, `${GOOGLE_API_URL}/models/${config.googleModel}:predictLongRunning`, {
    method: "POST",
    body: JSON.stringify(veoVideoBody(input)),
    signal,
  });
  const deadline = Date.now() + config.timeoutMs;
  let operation = started;
  while (!operation.done) {
    if (Date.now() >= deadline) throw new Error("El proveedor de video superó el tiempo máximo");
    signal?.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, config.pollMs));
    operation = await googleJson<VeoOperation>(key, `${GOOGLE_API_URL}/${started.name}`, { method: "GET", signal });
  }
  if (operation.error) throw new Error(`Veo falló: ${operation.error.message ?? "error desconocido"}`);
  const generated = operation.response?.generateVideoResponse;
  const uri = generated?.generatedSamples?.[0]?.video?.uri;
  if (!uri) throw new Error(`Veo no devolvió un video${generated?.raiMediaFilteredReasons?.length ? `: ${generated.raiMediaFilteredReasons[0]}` : ""}`);
  return downloadGoogleVideo(key, uri, signal);
}

/**
 * Descarga el MP4 de Veo con la clave y tope de tamaño.
 * @param key Clave de Google.
 * @param uri URI HTTPS devuelta por la operación.
 * @param signal Cancelación.
 * @throws Error si la URI no es HTTPS de Google, falla o excede el tope.
 */
async function downloadGoogleVideo(key: string, uri: string, signal?: AbortSignal): Promise<Uint8Array> {
  const url = new URL(uri);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".googleapis.com")) throw new Error("URL de video no segura");
  const response = await fetch(url, { headers: { "x-goog-api-key": key }, signal });
  if (!response.ok) throw new Error(`Descarga de video falló: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_VIDEO_BYTES) throw new Error("Video demasiado grande");
  return bytes;
}

/**
 * Completa un MP4 con sus metadatos y portada.
 * @param config Rutas de ffmpeg.
 * @param bytes MP4 descargado.
 * @param signal Cancelación.
 */
export async function describeVideo(config: VideoConfig, bytes: Uint8Array, signal?: AbortSignal): Promise<GeneratedVideo> {
  const { width, height, durationSeconds, frame } = await inspectVideo(config, bytes, signal);
  return { bytes, mime: "video/mp4", width, height, durationSeconds, poster: await toPoster(frame) };
}

/**
 * Genera un video con el proveedor configurado.
 * @param config Configuración de IA.
 * @param input Prompt, formato, duración e imagen inicial opcional.
 * @param signal Cancelación.
 * @throws Error del proveedor o de ffmpeg.
 */
export async function generateVideo(config: AiConfig, input: VideoInput, signal?: AbortSignal): Promise<GeneratedVideo> {
  if (config.fake) return fakeVideo(config.video, input, signal);
  const useVeo = !config.video.falKey && Boolean(config.video.googleKey);
  const bytes = useVeo
    ? await runVeoVideo(config.video, input, signal)
    : await runFalVideo(config.video, videoModel(config.video, input), falVideoBody(input), signal);
  return describeVideo(config.video, bytes, signal);
}

export interface CaptionsInput {
  /** URL firmada del video de origen, accesible para el proveedor. */
  videoUrl: string;
  /** Descarga el original; solo se usa en el modo `fake`. */
  loadSource: () => Promise<Uint8Array>;
  /** Idioma hablado (ISO 639-1). */
  language: string;
}

/**
 * Agrega subtítulos automáticos (transcripción quemada en el video).
 * @param config Configuración de IA.
 * @param input Video de origen e idioma.
 * @param signal Cancelación.
 * @throws Error del proveedor o de ffmpeg.
 */
export async function captionVideo(config: AiConfig, input: CaptionsInput, signal?: AbortSignal): Promise<GeneratedVideo> {
  if (config.fake) return describeVideo(config.video, await input.loadSource(), signal);
  const body = { video_url: input.videoUrl, language: input.language };
  const bytes = await runFalVideo(config.video, config.video.captionsModel, body, signal);
  return describeVideo(config.video, bytes, signal);
}
