/**
 * AI UGC: video vertical u horizontal de una persona hablando a cámara con
 * audio, opcionalmente sosteniendo el producto de una imagen de referencia.
 */
import type { AiConfig } from "./config";
import { describeVideo, fakeVideo, type GeneratedVideo, runFalVideo } from "./video";

export interface UgcInput {
  /** Descripción física del actor (en inglés, va directo al modelo). */
  actor: string;
  /** Lo que dice el actor, palabra por palabra. */
  script: string;
  aspectRatio: "9:16" | "16:9";
  durationSeconds: number;
  /** Imagen del producto que el actor muestra. */
  product?: Uint8Array;
}

/**
 * Prompt de estilo UGC: selfie casero, luz natural y el guion literal.
 * @param input Actor, guion y si aparece el producto.
 */
export function ugcPrompt(input: Pick<UgcInput, "actor" | "script" | "product">): string {
  const product = input.product ? " holding the product from the reference image up to the camera," : "";
  const script = input.script.replace(/"/g, "'");
  return `Authentic UGC-style selfie video filmed on a phone: ${input.actor},${product} looking into the camera in a cozy home setting with natural light. They speak clearly and naturally, saying exactly: "${script}". No subtitles, no music.`;
}

/**
 * Cuerpo de la petición al modelo de UGC.
 * @param input Datos del video.
 */
export function falUgcBody(input: UgcInput): Record<string, unknown> {
  const body: Record<string, unknown> = { prompt: ugcPrompt(input), aspect_ratio: input.aspectRatio, duration: `${input.durationSeconds}s`, generate_audio: true };
  if (input.product) body.image_url = `data:image/png;base64,${Buffer.from(input.product).toString("base64")}`;
  return body;
}

/**
 * Genera un video AI UGC.
 * @param config Configuración de IA.
 * @param input Actor, guion, formato, duración y producto opcional.
 * @param signal Cancelación.
 * @throws Error del proveedor o de ffmpeg.
 */
export async function generateUgcVideo(config: AiConfig, input: UgcInput, signal?: AbortSignal): Promise<GeneratedVideo> {
  if (config.fake) return fakeVideo(config.video, { prompt: input.script, aspectRatio: input.aspectRatio, durationSeconds: input.durationSeconds }, signal);
  const model = input.product ? config.video.ugcImageModel : config.video.ugcModel;
  const bytes = await runFalVideo(config.video, model, falUgcBody(input), signal);
  return describeVideo(config.video, bytes, signal);
}
