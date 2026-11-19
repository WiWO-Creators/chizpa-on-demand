import { z } from "zod";

/** Vistas del workspace (segmento `[view]` de la ruta). */
export const workspaceViews = [
  "socials",
  "ads",
  "seo",
  "library",
  "scheduled-tasks",
  "competitors",
  "integrations",
  "products-and-services",
  "brand-dna",
] as const;
export type WorkspaceView = (typeof workspaceViews)[number];

export const pillars = ["ads", "socials", "emails", "seo"] as const;
export type Pillar = (typeof pillars)[number];

export const contentLanguages = ["es", "en", "pt-BR", "fr", "de", "it"] as const;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color hexadecimal inválido");

/**
 * Normaliza una URL escrita por el usuario (agrega https:// si falta).
 * @param value Texto ingresado.
 * @returns URL absoluta o el texto original si no es normalizable.
 */
export function normalizeWebsiteUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/**
 * Nombre provisorio de una marca creada desde su web («cafeana.cl» → «Cafeana»).
 * El research lo reemplaza por el nombre real si el usuario no lo cambió.
 * @param url URL absoluta.
 */
export function defaultBrandName(url: string): string {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const label = host.split(".")[0] ?? host;
  return (label.charAt(0).toUpperCase() + label.slice(1)).slice(0, 80);
}

export const websiteUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .transform(normalizeWebsiteUrl)
  .pipe(z.url({ protocol: /^https?$/, hostname: z.regexes.domain }));

export const createBrandSchema = z.object({
  name: z.string().trim().min(1).max(80),
  websiteUrl: websiteUrlSchema.optional(),
});
export type CreateBrandInput = z.infer<typeof createBrandSchema>;

export const updateBrandSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(2000).nullable(),
    websiteUrl: websiteUrlSchema.nullable(),
    contentLanguage: z.enum(contentLanguages),
    timezone: z.string().min(1).max(64),
    iconColor: hexColor,
  })
  .partial();
export type UpdateBrandInput = z.infer<typeof updateBrandSchema>;

/**
 * Indica si una zona IANA es válida en este runtime.
 * @param timezone Zona, por ejemplo `America/Santiago`.
 */
export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}
