/**
 * Conversión entre lo que el usuario ingresa al conectar su blog, lo que se
 * guarda (configuración pública + secreto cifrado) y el destino que usa el
 * worker para publicar.
 */
import { type BlogDestination, decryptSecret, encryptSecret, type EncryptionKeys, type SiteGrant } from "@chizpa/integrations";
import type { SeoConnectionInput, SeoProvider } from "@chizpa/shared";
import { randomBytes } from "node:crypto";
import type { SeoConnectionRow } from "./seo-articles";

/** Valores a persistir de una conexión. */
export interface SealedSeoConnection {
  provider: SeoProvider;
  config: Record<string, unknown>;
  secretEnc: string | null;
  canAutoPublish: boolean;
}

/** Conexión sin secretos, apta para el navegador. */
export interface PublicSeoConnection {
  provider: SeoProvider;
  /** Sitio, tienda o URL destino, para mostrar. */
  target: string;
  /** Clave de lectura del destino `custom`. */
  publishKey: string | null;
  lastError: string | null;
  connectedAt: string;
  /** Conectada por OAuth (WordPress.com o app de Shopify). */
  oauth: boolean;
  /** Shopify sin blog elegido: no se puede publicar todavía. */
  needsBlog: boolean;
}

const randomToken = (bytes: number) => randomBytes(bytes).toString("base64url");

/**
 * Prepara una conexión para guardarla: separa el secreto y lo cifra. El webhook
 * sin secreto recibe uno generado y `custom` conserva su clave si ya existía.
 * @param input Datos validados del formulario.
 * @param key Clave de cifrado (`CREDENTIALS_ENCRYPTION_KEY`).
 * @param existing Conexión anterior de la marca.
 * @returns Valores a guardar y el secreto del webhook en claro (solo para mostrarlo una vez).
 */
export function sealSeoConnection(
  input: SeoConnectionInput,
  key: EncryptionKeys,
  existing: SeoConnectionRow | null,
): { sealed: SealedSeoConnection; webhookSecret: string | null } {
  const base = { provider: input.provider, canAutoPublish: true };
  switch (input.provider) {
    case "wordpress":
      return {
        sealed: { ...base, config: { siteUrl: input.siteUrl, username: input.username }, secretEnc: encryptSecret(input.appPassword, key) },
        webhookSecret: null,
      };
    case "shopify":
      return {
        sealed: { ...base, config: { shopDomain: input.shopDomain, blogId: input.blogId }, secretEnc: encryptSecret(input.accessToken, key) },
        webhookSecret: null,
      };
    case "webhook": {
      const secret = input.secret ?? randomToken(24);
      return { sealed: { ...base, config: { url: input.url }, secretEnc: encryptSecret(secret, key) }, webhookSecret: input.secret ? null : secret };
    }
    case "custom": {
      const previous = existing?.provider === "custom" ? existing.config.publishKey : undefined;
      const publishKey = typeof previous === "string" ? previous : randomToken(18);
      return { sealed: { ...base, config: { blogPageUrl: input.blogPageUrl, publishKey }, secretEnc: null }, webhookSecret: null };
    }
  }
}

/**
 * Prepara una conexión obtenida por OAuth (WordPress.com o Shopify). Shopify
 * queda sin blog hasta que el usuario elija uno.
 * @param grant Credenciales devueltas por el proveedor.
 * @param key Clave de cifrado (`CREDENTIALS_ENCRYPTION_KEY`).
 * @param blogId Blog de Shopify, si ya se conoce.
 */
export function sealSeoOAuthConnection(grant: SiteGrant, key: EncryptionKeys, blogId: string | null = null): SealedSeoConnection {
  const secretEnc = encryptSecret(grant.accessToken, key);
  if (grant.platform === "wordpress") {
    return { provider: "wordpress", config: { mode: "oauth", siteUrl: grant.siteUrl, siteId: grant.siteId }, secretEnc, canAutoPublish: true };
  }
  return { provider: "shopify", config: { mode: "oauth", shopDomain: grant.shopDomain, blogId }, secretEnc, canAutoPublish: true };
}

/** Conexión hecha por OAuth (WordPress.com o app de Shopify). */
export const isOAuthConnection = (row: SeoConnectionRow) => row.config.mode === "oauth";

/** Shopify conectado por OAuth que todavía no tiene blog destino. */
export const needsShopifyBlog = (row: SeoConnectionRow) =>
  row.provider === "shopify" && (typeof row.config.blogId !== "string" || !row.config.blogId);

/**
 * Texto de configuración guardado, o error si falta.
 * @throws Error si la conexión está incompleta.
 */
function configText(row: SeoConnectionRow, field: string): string {
  const value = row.config[field];
  if (typeof value !== "string" || !value) throw new Error(`La conexión del blog no tiene ${field}.`);
  return value;
}

/**
 * Secreto descifrado de la conexión.
 * @throws Error si no hay secreto o no se puede descifrar.
 */
function openSecret(row: SeoConnectionRow, key: EncryptionKeys): string {
  if (!row.secretEnc) throw new Error("La conexión del blog no tiene credenciales.");
  return decryptSecret(row.secretEnc, key);
}

/**
 * Destino listo para publicar a partir de la conexión guardada.
 * @param row Conexión.
 * @param key Clave de cifrado.
 * @throws Error si la conexión está incompleta o el secreto no descifra.
 */
export function seoDestination(row: SeoConnectionRow, key: EncryptionKeys): BlogDestination {
  switch (row.provider) {
    case "wordpress":
      if (isOAuthConnection(row)) {
        return { provider: "wordpress-com", siteId: configText(row, "siteId"), siteUrl: configText(row, "siteUrl"), accessToken: openSecret(row, key) };
      }
      return { provider: "wordpress", siteUrl: configText(row, "siteUrl"), username: configText(row, "username"), appPassword: openSecret(row, key) };
    case "shopify":
      if (needsShopifyBlog(row)) throw new Error("Elige el blog de Shopify en Integraciones.");
      return { provider: "shopify", shopDomain: configText(row, "shopDomain"), blogId: configText(row, "blogId"), accessToken: openSecret(row, key) };
    case "webhook":
      return { provider: "webhook", url: configText(row, "url"), secret: openSecret(row, key) };
    case "custom":
      return { provider: "custom", blogPageUrl: configText(row, "blogPageUrl") };
  }
}

const TARGET_FIELD: Record<SeoProvider, string> = { wordpress: "siteUrl", shopify: "shopDomain", webhook: "url", custom: "blogPageUrl" };

/**
 * Vista pública de la conexión (sin secretos).
 * @param row Conexión guardada.
 */
export function publicSeoConnection(row: SeoConnectionRow): PublicSeoConnection {
  const { publishKey, lastError } = row.config;
  return {
    provider: row.provider,
    target: String(row.config[TARGET_FIELD[row.provider]] ?? ""),
    publishKey: typeof publishKey === "string" ? publishKey : null,
    lastError: typeof lastError === "string" ? lastError : null,
    connectedAt: row.updatedAt.toISOString(),
    oauth: isOAuthConnection(row),
    needsBlog: needsShopifyBlog(row),
  };
}
