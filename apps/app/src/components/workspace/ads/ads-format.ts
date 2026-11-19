import { EU_EEA_COUNTRIES, TIMEZONE_COUNTRIES } from "@chizpa/shared";

/** Presets del selector de rango (días hacia atrás, incluyendo hoy). */
export const RANGE_PRESETS = { lastWeek: 7, last30: 30, last90: 90 } as const;
export type RangePreset = keyof typeof RANGE_PRESETS;

/** Países que ofrece el asistente: los de las zonas horarias conocidas y mercados grandes. */
export const AD_COUNTRY_CHOICES: readonly string[] = [
  ...new Set([...Object.values(TIMEZONE_COUNTRIES), "US", "CA", "GB", "AU", "BR", "UY", "PY", "BO", "EC", "CR", "PA", "DO", "GT"]),
].sort();

/**
 * Formatea un monto en unidades menores con la moneda de la cuenta.
 * @param minor Monto en centavos (o equivalente).
 * @param currency Código ISO 4217.
 * @param locale Locale de la interfaz.
 */
export function formatMoney(minor: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 2 }).format(minor / 100);
}

/**
 * Nombre del país en el idioma de la interfaz.
 * @param code ISO 3166-1 alfa-2.
 * @param locale Locale de la interfaz.
 */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Indica si el país está en la UE/EEE (no se puede segmentar desde el asistente). */
export function isEuCountry(code: string): boolean {
  return (EU_EEA_COUNTRIES as readonly string[]).includes(code);
}

/** Etiqueta corta `MM/DD` para el eje del gráfico. */
export function shortDay(day: string): string {
  return `${day.slice(5, 7)}/${day.slice(8, 10)}`;
}
