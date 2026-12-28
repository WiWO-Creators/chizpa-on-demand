import type { Locale } from "./config";
import es from "../../messages/es.json";

export type Messages = typeof es;

/**
 * Carga el diccionario de un idioma. `es` es la fuente de verdad del tipo.
 * @param locale Idioma soportado.
 * @returns Mensajes del idioma.
 */
export async function loadMessages(locale: Locale): Promise<Messages> {
  if (locale === "en") return (await import("../../messages/en.json")).default;
  if (locale === "pt-BR") return (await import("../../messages/pt-BR.json")).default;
  return es;
}
