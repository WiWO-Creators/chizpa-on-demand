/** Cookie que recuerda el código de referido entre la visita y el registro. */
export const REFERRAL_COOKIE = "chizpa_ref";
/** Días que vale la atribución de un referido. */
export const REFERRAL_COOKIE_DAYS = 30;
/** Alfabeto de los códigos: sin 0/O ni 1/I para que se puedan dictar. */
export const REFERRAL_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const REFERRAL_PATTERN = new RegExp(`^[${REFERRAL_ALPHABET}]{8}$`);

/**
 * Normaliza un código de referido recibido por URL o cookie.
 * @param value Valor crudo.
 * @returns El código en mayúsculas, o null si no tiene el formato esperado.
 */
export function parseReferralCode(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase();
  return code && REFERRAL_PATTERN.test(code) ? code : null;
}
