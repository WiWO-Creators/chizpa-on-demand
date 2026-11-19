/** Generación de imágenes: proveedor real (AI SDK) o falso (sharp). */
import { openai } from "@ai-sdk/openai";
import { xai } from "@ai-sdk/xai";
import { generateImage } from "ai";
import sharp from "sharp";
import type { AiConfig } from "./config";

export const ASPECT_RATIOS = ["1:1", "4:5", "9:16", "16:9"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

const BASE_SIZE = 1024;
const FAKE_PALETTES = [
  ["#4f00be", "#ff8400"],
  ["#290063", "#ff4f7b"],
  ["#a23ee0", "#ffd166"],
];

export interface ImageInput {
  prompt: string;
  aspectRatio: AspectRatio;
  /** Imágenes de referencia (hasta 4). */
  references?: Uint8Array[];
}

export interface GeneratedImage {
  bytes: Uint8Array;
  mime: string;
  width: number;
  height: number;
}

/**
 * Dimensiones aproximadas para un aspect ratio, con el lado mayor en 1024.
 * @param ratio Aspect ratio.
 */
export function dimensionsFor(ratio: AspectRatio): { width: number; height: number } {
  const [w, h] = ratio.split(":").map(Number) as [number, number];
  return w >= h ? { width: BASE_SIZE, height: Math.round((BASE_SIZE * h) / w) } : { width: Math.round((BASE_SIZE * w) / h), height: BASE_SIZE };
}

/** Escapa texto para SVG. */
function escapeXml(text: string): string {
  return text.replace(/[<>&'"]/g, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * Imagen de muestra con degradado y el prompt, para el modo `fake`.
 * @param input Prompt y formato.
 */
export async function fakeImage(input: ImageInput): Promise<GeneratedImage> {
  const { width, height } = dimensionsFor(input.aspectRatio);
  const palette = FAKE_PALETTES[input.prompt.length % FAKE_PALETTES.length] ?? FAKE_PALETTES[0]!;
  const caption = escapeXml(input.prompt.slice(0, 60));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${palette[0]}"/><stop offset="1" stop-color="${palette[1]}"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/>
<text x="50%" y="50%" fill="#fff" font-family="sans-serif" font-size="36" text-anchor="middle">${caption}</text></svg>`;
  const bytes = await sharp(Buffer.from(svg)).png().toBuffer();
  return { bytes: new Uint8Array(bytes), mime: "image/png", width, height };
}

/**
 * Genera imágenes con el proveedor configurado.
 * @param config Configuración de IA.
 * @param input Prompt, formato y referencias.
 * @param count Cantidad (1–4).
 * @param signal Cancelación.
 * @throws Error del proveedor.
 */
export async function generateImages(config: AiConfig, input: ImageInput, count: number, signal?: AbortSignal): Promise<GeneratedImage[]> {
  if (config.fake) return Promise.all(Array.from({ length: count }, () => fakeImage(input)));
  const route = config.image;
  const model = route.provider === "openai" ? openai.image(route.model) : xai.image(route.model);
  const { images } = await generateImage({
    model,
    prompt: input.references?.length ? { text: input.prompt, images: input.references } : input.prompt,
    aspectRatio: input.aspectRatio,
    n: count,
    abortSignal: signal,
  });
  return Promise.all(
    images.map(async (image) => {
      const meta = await sharp(image.uint8Array).metadata();
      return { bytes: image.uint8Array, mime: image.mediaType, width: meta.width ?? 0, height: meta.height ?? 0 };
    }),
  );
}

/**
 * Dimensiones de una imagen.
 * @param bytes Imagen.
 * @throws Error si no es una imagen legible.
 */
export async function imageSize(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  const { width, height } = await sharp(bytes).metadata();
  if (!width || !height) throw new Error("Imagen sin dimensiones legibles");
  return { width, height };
}

/**
 * Miniatura WebP con el lado mayor acotado.
 * @param bytes Imagen original.
 * @param maxSide Lado mayor en píxeles.
 */
export async function thumbnail(bytes: Uint8Array, maxSide = 512): Promise<Uint8Array> {
  const output = await sharp(bytes).resize(maxSide, maxSide, { fit: "inside" }).webp({ quality: 80 }).toBuffer();
  return new Uint8Array(output);
}
