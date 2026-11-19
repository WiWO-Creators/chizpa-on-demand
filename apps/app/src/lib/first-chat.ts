import type { Pillar } from "@chizpa/shared";

/** Vista del workspace que acompaña al primer chat de cada pilar. */
export const FIRST_CHAT_VIEW: Record<Pillar, string> = {
  ads: "ads",
  socials: "socials",
  seo: "seo",
  emails: "library?tab=emails",
};

const storageKey = (brandId: string) => `chizpa:first-chat:${brandId}`;

/**
 * Recuerda el pilar con el que arrancará el primer chat al terminar el onboarding.
 * Sin pilares elegidos («Aún no sé») olvida cualquier valor previo.
 * @param brandId Marca.
 * @param choice Pilares elegidos, en orden; manda el primero.
 */
export function rememberFirstChat(
  brandId: string,
  choice: readonly Pillar[],
): void {
  try {
    if (choice[0])
      window.sessionStorage.setItem(storageKey(brandId), choice[0]);
    else window.sessionStorage.removeItem(storageKey(brandId));
  } catch {
    // Sin sessionStorage (modo privado estricto) no hay primer chat guiado.
  }
}

/**
 * Pilar pendiente del primer chat, sin consumirlo.
 * @param brandId Marca.
 * @param valid Pilares aceptados (descarta valores manipulados).
 * @returns El pilar o null.
 */
export function pendingFirstChat(
  brandId: string,
  valid: readonly Pillar[],
): Pillar | null {
  try {
    const value = window.sessionStorage.getItem(storageKey(brandId));
    return valid.find((pillar) => pillar === value) ?? null;
  } catch {
    return null;
  }
}

/**
 * Marca el primer chat como iniciado para no repetirlo.
 * @param brandId Marca.
 */
export function clearFirstChat(brandId: string): void {
  try {
    window.sessionStorage.removeItem(storageKey(brandId));
  } catch {
    // Nada que limpiar si el almacenamiento no está disponible.
  }
}
