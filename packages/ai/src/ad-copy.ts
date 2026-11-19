/** Textos de anuncios de Meta para el asistente de campañas. */
import { generateText, Output } from "ai";
import { z } from "zod";
import type { AiConfig } from "./config";
import { languageModel } from "./models";
import type { BrandContext } from "./text";

export const AD_COPY_FIELDS = ["primaryText", "headline"] as const;
export type AdCopyField = (typeof AD_COPY_FIELDS)[number];

const BRIEF: Record<AdCopyField, string> = {
  primaryText: "el texto principal (dos o tres frases que despierten interés y terminen con una invitación a actuar)",
  headline: "el titular (menos de 40 caracteres, directo y concreto)",
};

const copySchema = z.object({ text: z.string().min(1) });

/** Variantes fijas del modo `fake`, distintas según la semilla. */
function fakeCopy(brand: BrandContext, field: AdCopyField, seed: number): string {
  if (field === "headline") return `${brand.name}: oferta ${seed + 1}`;
  return `Descubre lo nuevo de ${brand.name}. Calidad que se nota desde el primer día. Variante ${seed + 1}: compra hoy.`;
}

/**
 * Propone el texto principal o el titular de un anuncio.
 * @param config Configuración de IA.
 * @param brand Marca (nombre, idioma y resumen del Brand DNA).
 * @param field Campo a generar.
 * @param input Texto actual (para no repetirlo), semilla de variación y máximo de caracteres de Meta.
 * @param signal Cancelación.
 * @returns Texto recortado al máximo.
 */
export async function generateAdCopy(
  config: AiConfig,
  brand: BrandContext,
  field: AdCopyField,
  input: { current: string; seed: number; limit: number },
  signal?: AbortSignal,
): Promise<string> {
  const { limit } = input;
  if (config.fake) return fakeCopy(brand, field, input.seed).slice(0, limit);
  const { output } = await generateText({
    model: languageModel(config.text),
    output: Output.object({ schema: copySchema }),
    system: `Eres redactor de anuncios de Meta. Marca: ${brand.name}. Idioma de salida: ${brand.language}. ${brand.summary ?? ""}`.trim(),
    prompt: [
      `Escribe ${BRIEF[field]} de un anuncio de Facebook e Instagram. Máximo ${limit} caracteres, sin hashtags.`,
      input.current ? `Debe ser distinto de: «${input.current}».` : "",
      `Variante ${input.seed + 1}.`,
    ]
      .filter(Boolean)
      .join(" "),
    abortSignal: signal,
  });
  return output.text.trim().slice(0, limit);
}
