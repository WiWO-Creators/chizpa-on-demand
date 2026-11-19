/** Generación de emails y artículos de blog con salida estructurada. */
import { generateText, Output } from "ai";
import { z } from "zod";
import type { AiConfig } from "./config";
import { languageModel } from "./models";

export const emailSchema = z.object({
  subject: z.string().max(120),
  preheader: z.string().max(160),
  html: z.string(),
});
export type GeneratedEmail = z.infer<typeof emailSchema>;

export const blogSchema = z.object({
  title: z.string().max(120),
  metaTitle: z.string().max(70),
  metaDescription: z.string().max(170),
  slug: z.string().regex(/^[a-z0-9-]+$/),
  bodyMd: z.string(),
});
export type GeneratedBlog = z.infer<typeof blogSchema>;

/** Contexto de marca que se agrega al prompt. */
export interface BrandContext {
  name: string;
  language: string;
  summary?: string;
}

/**
 * Convierte un texto en slug.
 * @param text Título.
 */
export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

/** Instrucciones comunes de marca. */
function brandPreamble(brand: BrandContext): string {
  return `Marca: ${brand.name}. Idioma de salida: ${brand.language}. ${brand.summary ?? ""}`.trim();
}

/**
 * Genera un email de marketing.
 * @param config Configuración de IA.
 * @param brand Marca.
 * @param request Pedido del usuario.
 * @param signal Cancelación.
 */
export async function generateEmail(config: AiConfig, brand: BrandContext, request: string, signal?: AbortSignal): Promise<GeneratedEmail> {
  if (config.fake) {
    return {
      subject: `${brand.name}: ${request.slice(0, 60)}`,
      preheader: "Una novedad pensada para ti",
      html: `<h1>${brand.name}</h1><p>${request}</p><p><a href="#">Ver más</a></p>`,
    };
  }
  const { output } = await generateText({
    model: languageModel(config.text),
    output: Output.object({ schema: emailSchema }),
    system: `${brandPreamble(brand)} Escribe emails de marketing en HTML simple con estilos inline, sin scripts.`,
    prompt: request,
    abortSignal: signal,
  });
  return output;
}

/** Prefijo del asunto revisado en el modo `fake`. */
const FAKE_REVISION_TAG = "[Revisado]";

/**
 * Revisa un email existente según las instrucciones del usuario, conservando
 * lo que no se pide cambiar.
 * @param config Configuración de IA.
 * @param brand Marca.
 * @param email Email de origen.
 * @param instructions Cambios pedidos.
 * @param signal Cancelación.
 * @throws Error del proveedor.
 */
export async function reviseEmail(
  config: AiConfig,
  brand: BrandContext,
  email: GeneratedEmail,
  instructions: string,
  signal?: AbortSignal,
): Promise<GeneratedEmail> {
  if (config.fake) return { ...email, subject: `${FAKE_REVISION_TAG} ${email.subject}`.slice(0, 120) };
  const { output } = await generateText({
    model: languageModel(config.text),
    output: Output.object({ schema: emailSchema }),
    system: `${brandPreamble(brand)} Revisa el email de marketing que recibes aplicando solo los cambios pedidos. Conserva el resto del contenido, la estructura, los enlaces y los estilos inline; sin scripts.`,
    prompt: JSON.stringify({ email, instructions }),
    abortSignal: signal,
  });
  return output;
}

/**
 * Genera un artículo de blog en markdown.
 * @param config Configuración de IA.
 * @param brand Marca.
 * @param request Tema o brief.
 * @param signal Cancelación.
 */
export async function generateBlog(config: AiConfig, brand: BrandContext, request: string, signal?: AbortSignal): Promise<GeneratedBlog> {
  if (config.fake) {
    const title = request.slice(0, 80);
    return {
      title,
      metaTitle: title.slice(0, 70),
      metaDescription: `Artículo de ${brand.name} sobre ${title}`.slice(0, 170),
      slug: slugify(title) || "articulo",
      bodyMd: `# ${title}\n\n${request}\n\n## Conclusión\n\nGracias por leer.`,
    };
  }
  const { output } = await generateText({
    model: languageModel(config.text),
    output: Output.object({ schema: blogSchema }),
    system: `${brandPreamble(brand)} Escribe artículos SEO de 800 a 1.200 palabras en markdown, con H2 y conclusión.`,
    prompt: request,
    abortSignal: signal,
  });
  return output;
}
