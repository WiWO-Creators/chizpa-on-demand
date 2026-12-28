/** Generación de imágenes: proveedor real (AI SDK) o falso (sharp). */
import { generateImage } from "ai";
import sharp from "sharp";
import type { AiConfig } from "./config";
import { createLabClient, generateLabImages, type LabConfig, type LabReference, LabUnavailableError, labConfig } from "./lab";
import { assertEnv, createImageModel, type Provider, usesDirectImages } from "./providers";
import { recordExternalCost } from "./usage";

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
  /** Solo Lab: base estable de la `Idempotency-Key` (la reserva de créditos); sin ella se genera una aleatoria. */
  idempotencyKey?: string;
  /** Solo Lab: referencia propia del pedido (el asset), visible en el uso de Lab. */
  externalRef?: string;
  /** Solo Lab: precio máximo en millicréditos de Lab que respeta el margen; ver `labMaxPriceMilli`. */
  maxLabPriceMilli?: number;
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
 * Proporción que se pide a un proveedor cuando no acepta la deseada: se genera con la cercana y se
 * recorta al centro. xAI y Lab no admiten 4:5 (el formato de feed por defecto).
 */
const SUBSTITUTE_RATIOS: Partial<Record<Provider, Partial<Record<AspectRatio, `${number}:${number}`>>>> = {
  xai: { "4:5": "3:4" },
  lab: { "4:5": "3:4" },
};

/**
 * Proporción a pedir al proveedor para obtener `ratio`.
 * @param provider Proveedor de imagen.
 * @param ratio Proporción deseada.
 */
export function requestedRatio(provider: Provider, ratio: AspectRatio): `${number}:${number}` {
  return SUBSTITUTE_RATIOS[provider]?.[ratio] ?? ratio;
}

/**
 * Recorta una imagen al centro hasta la proporción indicada (sin reescalar).
 * @param bytes Imagen original.
 * @param ratio Proporción final.
 * @throws Error si la imagen no tiene dimensiones legibles.
 */
export async function cropToRatio(bytes: Uint8Array, ratio: AspectRatio): Promise<Uint8Array> {
  const { width: sourceWidth, height: sourceHeight } = await imageSize(bytes);
  const [w, h] = ratio.split(":").map(Number) as [number, number];
  const target = w / h;
  const width = sourceWidth / sourceHeight > target ? Math.round(sourceHeight * target) : sourceWidth;
  const height = sourceWidth / sourceHeight > target ? sourceHeight : Math.round(sourceWidth / target);
  const cropped = await sharp(bytes)
    .extract({ left: Math.floor((sourceWidth - width) / 2), top: Math.floor((sourceHeight - height) / 2), width, height })
    .toBuffer();
  return new Uint8Array(cropped);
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
  const { provider, model } = config.image;
  const requested = requestedRatio(provider, input.aspectRatio);
  if (usesDirectImages(provider)) return finishImages(await generateWithLab(model, input, requested, count, signal), requested, input.aspectRatio);
  const { images } = await generateImage({
    model: createImageModel(provider, model),
    prompt: input.references?.length ? { text: input.prompt, images: input.references } : input.prompt,
    aspectRatio: requested,
    n: count,
    abortSignal: signal,
  });
  return finishImages(images.map((image) => ({ bytes: image.uint8Array, mime: image.mediaType })), requested, input.aspectRatio);
}

/**
 * Recorta a la proporción deseada (si se pidió otra) y mide cada imagen.
 * @param images Imágenes del proveedor.
 * @param requested Proporción pedida al proveedor.
 * @param wanted Proporción final.
 */
function finishImages(images: { bytes: Uint8Array; mime: string }[], requested: string, wanted: AspectRatio): Promise<GeneratedImage[]> {
  return Promise.all(
    images.map(async (image) => {
      const bytes = requested === wanted ? image.bytes : await cropToRatio(image.bytes, wanted);
      const meta = await sharp(bytes).metadata();
      return { bytes, mime: image.mime, width: meta.width ?? 0, height: meta.height ?? 0 };
    }),
  );
}

const LAB_MIMES: Record<string, LabReference["mimeType"]> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };

/**
 * Referencias en el formato de Lab: base64 puro y MIME aceptado (jpeg, png o webp); lo demás se pasa a PNG.
 * @param references Imágenes de referencia.
 */
async function labReferences(references: Uint8Array[] = []): Promise<LabReference[]> {
  return Promise.all(
    references.map(async (bytes) => {
      const mimeType = LAB_MIMES[(await sharp(bytes).metadata()).format ?? ""];
      const data = mimeType ? bytes : new Uint8Array(await sharp(bytes).png().toBuffer());
      return { data: Buffer.from(data).toString("base64"), mimeType: mimeType ?? "image/png" };
    }),
  );
}

/**
 * Configuración de Lab del entorno; sin ella no hay otro proveedor al que recurrir.
 * @throws LabUnavailableError si faltan `LAB_API_URL`/`LAB_API_KEY` o son inválidas.
 */
function configuredLab(): LabConfig {
  try {
    assertEnv("lab", process.env);
    return labConfig();
  } catch (error) {
    throw new LabUnavailableError({ reason: error instanceof Error ? error.message : "Lab sin configurar", code: "not_configured", cause: error });
  }
}

/**
 * Genera con WiwoLab: llave de idempotencia derivada de la reserva, guardia de margen y, al
 * entregar, el cobro de Lab queda en el colector de uso para `provider_costs`.
 * @param model Modelo de Lab (`seedream-5.0`…).
 * @param input Pedido.
 * @param ratio Proporción que se pide a Lab.
 * @param count Cantidad.
 * @param signal Cancelación.
 * @throws LabError ante cualquier fallo de Lab (ver `lab.ts`); `LabUnavailableError` si Lab no está
 *   configurado o no responde.
 */
async function generateWithLab(model: string, input: ImageInput, ratio: string, count: number, signal?: AbortSignal): Promise<{ bytes: Uint8Array; mime: string }[]> {
  const config = configuredLab();
  const result = await generateLabImages(
    createLabClient(config),
    { model, prompt: input.prompt, count, aspectRatio: ratio, externalRef: input.externalRef, references: await labReferences(input.references), idempotencyKey: input.idempotencyKey, maxPriceMilli: input.maxLabPriceMilli },
    config,
    signal,
  );
  if (result.chargedMilli !== null) recordExternalCost(result.chargedMilli, result.jobId);
  return result.images;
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
