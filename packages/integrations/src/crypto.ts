/**
 * Cifrado de credenciales de integraciones (AES-256-GCM) y firmas HMAC.
 * El texto cifrado lleva la versión de clave como prefijo para poder rotarla.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const KEY_VERSION = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

/**
 * Decodifica la clave de cifrado (base64 de 32 bytes).
 * @param keyBase64 `CREDENTIALS_ENCRYPTION_KEY`.
 * @throws Error si la clave no mide 32 bytes.
 */
function decodeKey(keyBase64: string): Buffer {
  const key = Buffer.from(keyBase64, "base64");
  if (key.length !== KEY_BYTES) throw new Error("CREDENTIALS_ENCRYPTION_KEY debe ser base64 de 32 bytes.");
  return key;
}

/**
 * Cifra un secreto.
 * @param plain Texto a proteger (token, application password…).
 * @param keyBase64 Clave de cifrado.
 * @returns `v1:iv:tag:cifrado`, todo en base64url.
 */
export function encryptSecret(plain: string, keyBase64: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, decodeKey(keyBase64), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [KEY_VERSION, iv, cipher.getAuthTag(), data].map((part) => (typeof part === "string" ? part : part.toString("base64url"))).join(":");
}

/**
 * Descifra un secreto creado con {@link encryptSecret}.
 * @param sealed Texto cifrado.
 * @param keyBase64 Clave de cifrado.
 * @throws Error si el formato, la versión o la autenticación no coinciden.
 */
export function decryptSecret(sealed: string, keyBase64: string): string {
  const [version, iv, tag, data] = sealed.split(":");
  if (version !== KEY_VERSION || !iv || !tag || data === undefined) throw new Error("Secreto cifrado inválido.");
  const decipher = createDecipheriv(ALGORITHM, decodeKey(keyBase64), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

/**
 * Firma HMAC-SHA256 en hexadecimal.
 * @param payload Contenido firmado.
 * @param secret Secreto compartido.
 */
export function hmacHex(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/**
 * Compara una firma recibida con la esperada en tiempo constante.
 * @param payload Contenido recibido.
 * @param signature Firma hexadecimal recibida.
 * @param secret Secreto compartido.
 */
export function verifyHmac(payload: string, signature: string, secret: string): boolean {
  const expected = Buffer.from(hmacHex(payload, secret), "hex");
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
