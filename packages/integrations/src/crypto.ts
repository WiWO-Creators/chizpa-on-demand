/**
 * Cifrado de credenciales de integraciones (AES-256-GCM) y firmas HMAC.
 * El texto cifrado lleva la versión de clave como prefijo para poder rotarla.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;
/** Variable de la clave v1 (la original); las siguientes son `CREDENTIALS_ENCRYPTION_KEY_V<n>`. */
const BASE_KEY_ENV = "CREDENTIALS_ENCRYPTION_KEY";
/** Versión con la que se cifra; por omisión, la más alta configurada. */
const CURRENT_VERSION_ENV = "CREDENTIALS_ENCRYPTION_KEY_CURRENT";
const KEY_ENV_PATTERN = /^CREDENTIALS_ENCRYPTION_KEY_V(\d+)$/;
const SEALED_VERSION_PATTERN = /^v(\d+)$/;

/** Claves por versión (base64 de 32 bytes) y la versión con la que se cifra. */
export interface KeyRing {
  current: number;
  keys: Record<number, string>;
}

/** Una sola clave (se trata como la v1) o un juego de claves rotables. */
export type EncryptionKeys = string | KeyRing;

/**
 * Decodifica una clave de cifrado (base64 de 32 bytes).
 * @param keyBase64 Clave en base64.
 * @throws Error si la clave no mide 32 bytes.
 */
function decodeKey(keyBase64: string): Buffer {
  const key = Buffer.from(keyBase64, "base64");
  if (key.length !== KEY_BYTES) throw new Error("La clave de cifrado de credenciales debe ser base64 de 32 bytes.");
  return key;
}

/** Normaliza una clave suelta (v1) a un juego de claves. */
function toRing(keys: EncryptionKeys): KeyRing {
  return typeof keys === "string" ? { current: 1, keys: { 1: keys } } : keys;
}

/**
 * Clave de una versión.
 * @throws Error si el juego no tiene esa versión.
 */
function keyFor(ring: KeyRing, version: number): Buffer {
  const key = ring.keys[version];
  if (!key) throw new Error(`Falta la clave de cifrado v${version}.`);
  return decodeKey(key);
}

/**
 * Arma el juego de claves desde el entorno: `CREDENTIALS_ENCRYPTION_KEY` es la
 * v1 y `CREDENTIALS_ENCRYPTION_KEY_V<n>` las siguientes. Se cifra con la versión
 * de `CREDENTIALS_ENCRYPTION_KEY_CURRENT` o, si falta, con la más alta; las
 * anteriores se conservan para descifrar lo ya guardado.
 * @param source Variables de entorno.
 * @returns El juego de claves, o `null` si no hay ninguna.
 * @throws Error si la versión actual no tiene clave.
 */
export function credentialKeysFromEnv(source: Record<string, string | undefined>): KeyRing | null {
  const keys: Record<number, string> = {};
  if (source[BASE_KEY_ENV]) keys[1] = source[BASE_KEY_ENV];
  for (const [name, value] of Object.entries(source)) {
    const version = KEY_ENV_PATTERN.exec(name)?.[1];
    if (version && value) keys[Number(version)] = value;
  }
  const versions = Object.keys(keys).map(Number);
  if (versions.length === 0) return null;
  const current = source[CURRENT_VERSION_ENV] ? Number(source[CURRENT_VERSION_ENV]) : Math.max(...versions);
  if (!keys[current]) throw new Error(`${CURRENT_VERSION_ENV} apunta a la versión ${current}, que no tiene clave.`);
  return { current, keys };
}

/**
 * Cifra un secreto con la versión de clave actual.
 * @param plain Texto a proteger (token, application password…).
 * @param keys Clave única (v1) o juego de claves.
 * @returns `v<n>:iv:tag:cifrado`, todo en base64url.
 * @throws Error si la clave actual no existe o no mide 32 bytes.
 */
export function encryptSecret(plain: string, keys: EncryptionKeys): string {
  const ring = toRing(keys);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyFor(ring, ring.current), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [`v${ring.current}`, iv, cipher.getAuthTag(), data].map((part) => (typeof part === "string" ? part : part.toString("base64url"))).join(":");
}

/**
 * Descifra un secreto creado con {@link encryptSecret}, con la clave de la
 * versión que indica su prefijo.
 * @param sealed Texto cifrado.
 * @param keys Clave única (v1) o juego de claves.
 * @throws Error si el formato, la versión o la autenticación no coinciden.
 */
export function decryptSecret(sealed: string, keys: EncryptionKeys): string {
  const [prefix, iv, tag, data] = sealed.split(":");
  const version = SEALED_VERSION_PATTERN.exec(prefix ?? "")?.[1];
  if (!version || !iv || !tag || data === undefined) throw new Error("Secreto cifrado inválido.");
  const decipher = createDecipheriv(ALGORITHM, keyFor(toRing(keys), Number(version)), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

/**
 * Vuelve a cifrar un secreto con la versión actual (paso de la rotación).
 * @param sealed Texto cifrado con cualquier versión conocida.
 * @param keys Juego de claves.
 * @returns El mismo secreto cifrado con la versión actual.
 */
export function reencryptSecret(sealed: string, keys: EncryptionKeys): string {
  return encryptSecret(decryptSecret(sealed, keys), keys);
}

/**
 * Versión de clave con la que se cifró un secreto.
 * @param sealed Texto cifrado.
 * @returns La versión, o `null` si no tiene el formato `v<n>:…`.
 */
export function sealedVersion(sealed: string): number | null {
  const version = SEALED_VERSION_PATTERN.exec(sealed.split(":")[0] ?? "")?.[1];
  return version ? Number(version) : null;
}

/**
 * Paso idempotente de la rotación: re-cifra solo si el secreto no usa ya la versión actual.
 * @param sealed Texto cifrado con cualquier versión conocida.
 * @param keys Juego de claves.
 * @returns El secreto cifrado con la versión actual, o `null` si ya la usaba.
 * @throws Error si el secreto no se puede descifrar con las claves dadas.
 */
export function rotateSecret(sealed: string, keys: KeyRing): string | null {
  if (sealedVersion(sealed) === keys.current) return null;
  return reencryptSecret(sealed, keys);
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
