/**
 * Traducción de assets: emails y blogs con el modelo de texto, imágenes
 * regenerándolas con el texto traducido y videos con el doblaje de fal.
 */
import { generateText, Output } from "ai";
import type { AiConfig } from "./config";
import { languageModel } from "./models";
import { blogSchema, emailSchema, type GeneratedBlog, type GeneratedEmail } from "./text";
import { describeVideo, type GeneratedVideo, runFalVideo } from "./video";

/** Idiomas de destino: código ISO → nombre que espera el proveedor de doblaje. */
export const TRANSLATION_LANGUAGES = {
  es: "Spanish",
  en: "English",
  pt: "Portuguese",
  fr: "French",
  de: "German",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
} as const;
export type TranslationLanguage = keyof typeof TRANSLATION_LANGUAGES;
export const TRANSLATION_LANGUAGE_CODES = Object.keys(TRANSLATION_LANGUAGES) as [TranslationLanguage, ...TranslationLanguage[]];

/**
 * Indica si un código es un idioma de destino soportado.
 * @param code Código recibido.
 */
export function isTranslationLanguage(code: string): code is TranslationLanguage {
  return Object.hasOwn(TRANSLATION_LANGUAGES, code);
}

/** Etiqueta de idioma para los resultados del modo `fake`. */
function fakeTag(language: TranslationLanguage): string {
  return `[${language.toUpperCase()}]`;
}

/**
 * Instrucción para regenerar una imagen con su texto traducido.
 * @param language Idioma de destino.
 */
export function imageTranslationPrompt(language: TranslationLanguage): string {
  return `Recrea exactamente esta imagen (composición, colores, producto y tipografía) traduciendo todo el texto visible al ${TRANSLATION_LANGUAGES[language]}. No agregues ni quites elementos.`;
}

/** Instrucciones comunes para traducir copy de marketing. */
function translationSystem(language: TranslationLanguage): string {
  return `Traduce copy de marketing al ${TRANSLATION_LANGUAGES[language]} con naturalidad, conservando el tono, el formato, los enlaces y las etiquetas HTML o markdown. No agregues contenido.`;
}

/**
 * Traduce un email.
 * @param config Configuración de IA.
 * @param email Email de origen.
 * @param language Idioma de destino.
 * @param signal Cancelación.
 * @throws Error del proveedor.
 */
export async function translateEmail(config: AiConfig, email: GeneratedEmail, language: TranslationLanguage, signal?: AbortSignal): Promise<GeneratedEmail> {
  if (config.fake) return { ...email, subject: `${fakeTag(language)} ${email.subject}`.slice(0, 120) };
  const { output } = await generateText({
    model: languageModel(config.text),
    output: Output.object({ schema: emailSchema }),
    system: translationSystem(language),
    prompt: JSON.stringify(email),
    abortSignal: signal,
  });
  return output;
}

/**
 * Traduce un artículo de blog, con slug nuevo en el idioma de destino.
 * @param config Configuración de IA.
 * @param blog Artículo de origen.
 * @param language Idioma de destino.
 * @param signal Cancelación.
 * @throws Error del proveedor.
 */
export async function translateBlog(config: AiConfig, blog: GeneratedBlog, language: TranslationLanguage, signal?: AbortSignal): Promise<GeneratedBlog> {
  if (config.fake) return { ...blog, title: `${fakeTag(language)} ${blog.title}`.slice(0, 120), slug: `${blog.slug}-${language}`.slice(0, 80) };
  const { output } = await generateText({
    model: languageModel(config.text),
    output: Output.object({ schema: blogSchema }),
    system: `${translationSystem(language)} El slug va en minúsculas, sin acentos y separado por guiones.`,
    prompt: JSON.stringify(blog),
    abortSignal: signal,
  });
  return output;
}

export interface VideoTranslationInput {
  /** URL firmada del video de origen, accesible para el proveedor. */
  videoUrl: string;
  /** Descarga el original; solo se usa en el modo `fake`. */
  loadSource: () => Promise<Uint8Array>;
  language: TranslationLanguage;
}

/**
 * Dobla un video al idioma de destino (voz y lipsync).
 * @param config Configuración de IA.
 * @param input Video de origen e idioma.
 * @param signal Cancelación.
 * @throws Error del proveedor o de ffmpeg.
 */
export async function translateVideo(config: AiConfig, input: VideoTranslationInput, signal?: AbortSignal): Promise<GeneratedVideo> {
  if (config.fake) return describeVideo(config.video, await input.loadSource(), signal);
  const body = { video_url: input.videoUrl, output_language: TRANSLATION_LANGUAGES[input.language] };
  const bytes = await runFalVideo(config.video, config.video.translateModel, body, signal);
  return describeVideo(config.video, bytes, signal);
}
