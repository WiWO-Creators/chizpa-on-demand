/** Resumen compacto del Brand DNA para los prompts. */

/** Campos del Brand DNA que aportan al prompt (todos opcionales). */
export interface BrandDnaFields {
  toneOfVoice?: string | null;
  slogan?: string | null;
  mission?: string | null;
  whatYouSell?: string | null;
  idealCustomer?: string | null;
  targetAudience?: string | null;
  differentiator?: string | null;
  useEmojis?: boolean;
  values?: string[];
  keywords?: string[];
  keywordsToAvoid?: string[];
  uniqueSellingPoints?: string[];
  painPoints?: string[];
}

const MAX_SUMMARY_CHARS = 2_000;

const LABELS: [keyof BrandDnaFields, string][] = [
  ["whatYouSell", "Qué vende"],
  ["slogan", "Slogan"],
  ["mission", "Misión"],
  ["toneOfVoice", "Tono"],
  ["idealCustomer", "Cliente ideal"],
  ["targetAudience", "Audiencia"],
  ["differentiator", "Diferenciador"],
  ["values", "Valores"],
  ["uniqueSellingPoints", "Puntos únicos"],
  ["painPoints", "Dolores"],
  ["keywords", "Palabras clave"],
  ["keywordsToAvoid", "Evitar"],
];

/**
 * Arma líneas `Etiqueta: valor` con los campos presentes.
 * @param dna Brand DNA (o `null` si la marca no tiene).
 * @returns Resumen de hasta 2.000 caracteres, vacío si no hay datos.
 */
export function summarizeBrandDna(dna: BrandDnaFields | null | undefined): string {
  if (!dna) return "";
  const lines = LABELS.flatMap(([key, label]) => {
    const value = dna[key];
    const text = Array.isArray(value) ? value.join(", ") : typeof value === "string" ? value.trim() : "";
    return text ? [`${label}: ${text}`] : [];
  });
  if (dna.useEmojis === false) lines.push("No usar emojis.");
  return lines.join("\n").slice(0, MAX_SUMMARY_CHARS);
}
