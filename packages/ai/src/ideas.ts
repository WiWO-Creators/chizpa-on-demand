/** Ideas de contenido para el asistente «Crear contenido». */
import { generateText, Output } from "ai";
import { z } from "zod";
import type { AiConfig } from "./config";
import { languageModel } from "./models";
import type { BrandContext } from "./text";

export const IDEA_KINDS = ["image", "video", "email", "blog"] as const;
export type IdeaKind = (typeof IDEA_KINDS)[number];
export const IDEAS_PER_REQUEST = 3;

export const ideasSchema = z.object({
  ideas: z
    .array(z.object({ title: z.string().max(60), description: z.string().max(260) }))
    .length(IDEAS_PER_REQUEST),
});
export type ContentIdea = z.infer<typeof ideasSchema>["ideas"][number];

const KIND_BRIEF: Record<IdeaKind, string> = {
  image: "imágenes para redes sociales",
  video: "videos cortos verticales",
  email: "emails de marketing",
  blog: "artículos de blog SEO",
};

/** Ideas fijas del modo `fake`, distintas según la semilla. */
function fakeIdeas(brand: BrandContext, kind: IdeaKind, seed: number): ContentIdea[] {
  return Array.from({ length: IDEAS_PER_REQUEST }, (_, i) => ({
    title: `Idea ${seed * IDEAS_PER_REQUEST + i + 1} de ${brand.name}`,
    description: `Propuesta de ${KIND_BRIEF[kind]} para ${brand.name}, centrada en un beneficio concreto del producto.`,
  }));
}

/**
 * Propone tres ideas de contenido coherentes con la marca.
 * @param config Configuración de IA.
 * @param brand Marca (nombre, idioma y resumen del Brand DNA).
 * @param kind Tipo de contenido.
 * @param seed Número de tanda, para pedir ideas distintas a las anteriores.
 * @param signal Cancelación.
 */
export async function generateContentIdeas(config: AiConfig, brand: BrandContext, kind: IdeaKind, seed = 0, signal?: AbortSignal): Promise<ContentIdea[]> {
  if (config.fake) return fakeIdeas(brand, kind, seed);
  const { output } = await generateText({
    model: languageModel(config.text),
    output: Output.object({ schema: ideasSchema }),
    system: `Marca: ${brand.name}. Idioma de salida: ${brand.language}. ${brand.summary ?? ""}`.trim(),
    prompt: `Propón ${IDEAS_PER_REQUEST} ideas distintas de ${KIND_BRIEF[kind]} (tanda ${seed + 1}). Título breve y descripción de una o dos frases.`,
    abortSignal: signal,
  });
  return output.ideas;
}

/** Idea de artículo del plan SEO. */
export interface SeoIdea {
  topic: string;
  keyword: string;
  format: string;
}

/**
 * Ideas fijas del modo `fake`, rotando los enfoques.
 * @param brand Marca.
 * @param count Cantidad.
 * @param formats Enfoques permitidos.
 */
function fakeSeoIdeas(brand: BrandContext, count: number, formats: readonly string[]): SeoIdea[] {
  return Array.from({ length: count }, (_, i) => ({
    topic: `Guía ${i + 1} de ${brand.name} para elegir mejor`,
    keyword: `${brand.name.toLowerCase()} guía ${i + 1}`,
    format: formats[i % formats.length]!,
  }));
}

/**
 * Propone temas de blog con su keyword objetivo y enfoque para el calendario
 * SEO, evitando repetir temas ya planificados.
 * @param config Configuración de IA.
 * @param brand Marca.
 * @param count Cantidad de ideas (1 a 14).
 * @param formats Enfoques permitidos (`SEO_ARTICLE_FORMATS`).
 * @param avoid Temas ya planificados.
 * @param signal Cancelación.
 */
export async function generateSeoIdeas(config: AiConfig, brand: BrandContext, count: number, formats: readonly string[], avoid: string[] = [], signal?: AbortSignal): Promise<SeoIdea[]> {
  if (config.fake) return fakeSeoIdeas(brand, count, formats);
  const schema = z.object({
    ideas: z
      .array(z.object({ topic: z.string().min(3).max(200), keyword: z.string().max(120), format: z.enum(formats as [string, ...string[]]) }))
      .length(count),
  });
  const { output } = await generateText({
    model: languageModel(config.text),
    output: Output.object({ schema }),
    system: `Marca: ${brand.name}. Idioma de salida: ${brand.language}. ${brand.summary ?? ""}`.trim(),
    prompt: [
      `Propón ${count} artículos de blog SEO distintos que esta marca pueda posicionar en Google.`,
      "Para cada uno: tema como título tentativo, una keyword long-tail realista y el enfoque.",
      avoid.length > 0 ? `No repitas estos temas: ${avoid.slice(0, 40).join("; ")}.` : "",
    ].join(" "),
    abortSignal: signal,
  });
  return output.ideas;
}
