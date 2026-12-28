export const locales = ["es", "en", "pt-BR"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "es";
export const localeCookie = "NEXT_LOCALE";

/**
 * Normaliza un valor arbitrario (cookie, `Accept-Language`, columna) a un idioma soportado.
 * @param value Valor candidato, por ejemplo `pt-br` o `en-US`.
 * @returns Idioma soportado o el idioma por defecto.
 */
export function resolveLocale(value: string | null | undefined): Locale {
  if (!value) return defaultLocale;
  const lower = value.toLowerCase();
  if (lower.startsWith("pt")) return "pt-BR";
  if (lower.startsWith("en")) return "en";
  if (lower.startsWith("es")) return "es";
  return defaultLocale;
}
