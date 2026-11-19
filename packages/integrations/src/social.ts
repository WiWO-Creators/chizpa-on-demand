/**
 * Publicación en redes sociales. En producción se usa Zernio; en desarrollo y
 * pruebas, un proveedor falso que nunca contacta redes reales.
 */
import { randomUUID } from "node:crypto";
import type { SocialPlatform } from "@chizpa/shared";
import { verifyHmac } from "./crypto";

/** Nombre de Zernio para la conexión de Meta Ads. */
export const META_ADS_PLATFORM = "metaads";
export type ConnectablePlatform = SocialPlatform | typeof META_ADS_PLATFORM;

/** Cuenta conectada en el proveedor. */
export interface SocialAccount {
  id: string;
  platform: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  active: boolean;
}

export interface PublishRequest {
  accountId: string;
  platform: SocialPlatform;
  caption: string;
  media: { type: "image" | "video"; url: string }[];
  /** Se devuelve en los webhooks para ubicar el post propio. */
  metadata: Record<string, string>;
}

export interface PublishResult {
  externalPostId: string;
  /** `publishing` cuando el proveedor confirma por webhook. */
  status: "published" | "publishing" | "failed";
  url: string | null;
  error: string | null;
}

export interface SocialProvider {
  readonly name: "zernio" | "fake";
  /** Crea el perfil del proveedor que agrupa las cuentas de una marca. */
  createProfile(name: string, externalId: string): Promise<string>;
  /** URL de OAuth para conectar una red o Meta Ads; vuelve a `redirectUrl` con `accountId`. */
  connectUrl(input: { profileId: string; platform: ConnectablePlatform; redirectUrl: string }): Promise<string>;
  /** Cuenta del perfil, o `null` si no le pertenece. */
  getAccount(profileId: string, accountId: string): Promise<SocialAccount | null>;
  disconnect(accountId: string): Promise<void>;
  publish(request: PublishRequest): Promise<PublishResult>;
}

/** Error del proveedor con el status HTTP recibido. */
export class SocialProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "SocialProviderError";
  }
}

export interface ZernioOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  fetch?: typeof fetch;
}

interface ZernioAccount {
  _id: string;
  platform: string;
  username?: string;
  displayName?: string;
  profilePicture?: string;
  isActive?: boolean;
}

interface ZernioPost {
  _id: string;
  status: string;
  platforms?: { status?: string; platformPostId?: string; platformPostUrl?: string; publishedUrl?: string; error?: string }[];
}

/**
 * Cliente HTTP mínimo de Zernio.
 * @param options Clave, URL base y timeout.
 */
export function createZernioProvider(options: ZernioOptions): SocialProvider {
  const doFetch = options.fetch ?? fetch;

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await doFetch(`${options.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${options.apiKey}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new SocialProviderError(detail?.error ?? `Zernio respondió ${response.status}`, response.status);
    }
    return (await response.json()) as T;
  }

  return {
    name: "zernio",
    async createProfile(name, externalId) {
      const { profile } = await call<{ profile: { _id: string } }>("POST", "/v1/profiles", { name, externalId });
      return profile._id;
    },
    async connectUrl({ profileId, platform, redirectUrl }) {
      const query = new URLSearchParams({ profileId, redirect_url: redirectUrl });
      const { authUrl } = await call<{ authUrl: string }>("GET", `/v1/connect/${platform}?${query}`);
      return authUrl;
    },
    async getAccount(profileId, accountId) {
      const { accounts } = await call<{ accounts: ZernioAccount[] }>("GET", `/v1/accounts?${new URLSearchParams({ profileId })}`);
      const account = accounts.find((entry) => entry._id === accountId);
      if (!account) return null;
      return {
        id: account._id,
        platform: account.platform,
        username: account.username ?? "",
        displayName: account.displayName ?? null,
        avatarUrl: account.profilePicture ?? null,
        active: account.isActive !== false,
      };
    },
    async disconnect(accountId) {
      try {
        await call("DELETE", `/v1/accounts/${encodeURIComponent(accountId)}`);
      } catch (error) {
        // Ya desconectada en Zernio: no hay nada más que hacer.
        if (!(error instanceof SocialProviderError && error.status === 404)) throw error;
      }
    },
    async publish(request) {
      const { post } = await call<{ post: ZernioPost }>("POST", "/v1/posts", {
        content: request.caption,
        mediaItems: request.media,
        platforms: [{ platform: request.platform, accountId: request.accountId }],
        publishNow: true,
        metadata: request.metadata,
      });
      return toPublishResult(post);
    },
  };
}

/**
 * Traduce la respuesta de Zernio al resultado propio.
 * @param post Post creado.
 */
function toPublishResult(post: ZernioPost): PublishResult {
  const target = post.platforms?.[0];
  const status = target?.status ?? post.status;
  return {
    externalPostId: post._id,
    status: status === "published" ? "published" : status === "failed" ? "failed" : "publishing",
    url: target?.platformPostUrl ?? target?.publishedUrl ?? null,
    error: target?.error ?? null,
  };
}

/**
 * Proveedor de desarrollo: conecta cuentas de demo y "publica" sin salir del
 * proceso. El id de cuenta codifica la red para no necesitar estado.
 */
export function createFakeSocialProvider(): SocialProvider {
  return {
    name: "fake",
    async createProfile() {
      return `fake-profile-${randomUUID()}`;
    },
    async connectUrl({ profileId, platform, redirectUrl }) {
      const url = new URL(redirectUrl);
      url.searchParams.set("connected", platform);
      url.searchParams.set("profileId", profileId);
      url.searchParams.set("accountId", `fake-${platform}-${randomUUID().slice(0, 8)}`);
      url.searchParams.set("username", `demo_${platform}`);
      return url.toString();
    },
    async getAccount(_profileId, accountId) {
      const platform = /^fake-([a-z]+)-[0-9a-f]{8}$/.exec(accountId)?.[1];
      if (!platform) return null;
      return { id: accountId, platform, username: `demo_${platform}`, displayName: `Demo ${platform}`, avatarUrl: null, active: true };
    },
    async disconnect() {},
    async publish(request) {
      return { externalPostId: `fake-post-${randomUUID()}`, status: "published", url: `https://example.com/${request.platform}/demo`, error: null };
    },
  };
}

/**
 * Verifica la firma `X-Zernio-Signature` (HMAC-SHA256 del cuerpo crudo).
 * @param rawBody Cuerpo sin parsear.
 * @param signature Cabecera recibida.
 * @param secret `ZERNIO_WEBHOOK_SECRET`.
 */
export function verifyZernioSignature(rawBody: string, signature: string | null, secret: string): boolean {
  return Boolean(signature) && verifyHmac(rawBody, signature!, secret);
}
