/**
 * Publicación en redes sociales. En producción se usa Zernio; en desarrollo y
 * pruebas, un proveedor falso que nunca contacta redes reales.
 */
import { randomUUID } from "node:crypto";
import { fromProviderPlatform, type SocialDestination, type SocialDestinationKind, type SocialPlatform, toProviderPlatform } from "@chizpa/shared";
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

/** Filtro de analytics de posts publicados (fechas `YYYY-MM-DD`, máximo 366 días). */
export interface PostAnalyticsQuery {
  profileId: string;
  platform?: SocialPlatform;
  fromDate?: string;
  toDate?: string;
  limit: number;
}

/** Métricas de un post publicado; cada red informa un subconjunto. */
export interface PostAnalytics {
  externalPostId: string;
  platform: string;
  publishedAt: string | null;
  url: string | null;
  metrics: Record<string, number>;
}

/** Destinos disponibles de una cuenta y el elegido en el proveedor (si lo informa). */
export interface DestinationOptions {
  options: SocialDestination[];
  selectedId: string | null;
}

export interface SocialProvider {
  readonly name: "zernio" | "fake";
  /** Páginas, organizaciones o tableros a los que puede publicar la cuenta. */
  listDestinations(accountId: string, kind: SocialDestinationKind): Promise<DestinationOptions>;
  /** Elige el destino; `null` vuelve al perfil personal de LinkedIn. */
  selectDestination(accountId: string, kind: SocialDestinationKind, destination: SocialDestination | null): Promise<void>;
  /** Crea el perfil del proveedor que agrupa las cuentas de una marca. */
  createProfile(name: string, externalId: string): Promise<string>;
  /** URL de OAuth para conectar una red o Meta Ads; vuelve a `redirectUrl` con `accountId`. */
  connectUrl(input: { profileId: string; platform: ConnectablePlatform; redirectUrl: string }): Promise<string>;
  /** Cuenta del perfil, o `null` si no le pertenece. */
  getAccount(profileId: string, accountId: string): Promise<SocialAccount | null>;
  disconnect(accountId: string): Promise<void>;
  publish(request: PublishRequest): Promise<PublishResult>;
  /** Analytics de los posts del perfil, del más reciente al más antiguo. */
  postAnalytics(query: PostAnalyticsQuery): Promise<PostAnalytics[]>;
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

interface ZernioFacebookPage {
  id: string;
  name: string;
  username?: string;
  category?: string;
}

interface ZernioLinkedInOrganization {
  id: string;
  name?: string;
  localizedName?: string;
  vanityName?: string;
}

interface ZernioPinterestBoard {
  id: string;
  name: string;
  description?: string;
}

interface ZernioAnalyticsPost {
  _id: string;
  platform: string;
  publishedAt?: string;
  platformPostUrl?: string;
  analytics?: Record<string, unknown>;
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
      const providerPlatform = platform === META_ADS_PLATFORM ? platform : toProviderPlatform(platform);
      const { authUrl } = await call<{ authUrl: string }>("GET", `/v1/connect/${encodeURIComponent(providerPlatform)}?${query}`);
      return authUrl;
    },
    listDestinations(accountId, kind) {
      return zernioDestinations(call, `/v1/accounts/${encodeURIComponent(accountId)}`, kind);
    },
    async selectDestination(accountId, kind, destination) {
      const path = `/v1/accounts/${encodeURIComponent(accountId)}`;
      if (kind === "linkedin-organization") {
        await call(
          "PUT",
          `${path}/linkedin-organization`,
          destination
            ? { accountType: "organization", selectedOrganization: { id: destination.id, name: destination.name } }
            : { accountType: "personal" },
        );
        return;
      }
      if (!destination) throw new SocialProviderError("Falta el destino.", 400);
      if (kind === "facebook-page") await call("PUT", `${path}/facebook-page`, { selectedPageId: destination.id });
      else await call("PUT", `${path}/pinterest-boards`, { defaultBoardId: destination.id, defaultBoardName: destination.name });
    },
    async getAccount(profileId, accountId) {
      const { accounts } = await call<{ accounts: ZernioAccount[] }>("GET", `/v1/accounts?${new URLSearchParams({ profileId })}`);
      const account = accounts.find((entry) => entry._id === accountId);
      if (!account) return null;
      return {
        id: account._id,
        platform: fromProviderPlatform(account.platform),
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
        ...(request.media.length > 0 ? { mediaItems: request.media } : {}),
        platforms: [{ platform: toProviderPlatform(request.platform), accountId: request.accountId }],
        publishNow: true,
        metadata: request.metadata,
      });
      return toPublishResult(post);
    },
    async postAnalytics({ profileId, platform, fromDate, toDate, limit }) {
      const query = new URLSearchParams({ profileId, limit: String(limit), sortBy: "date", order: "desc" });
      if (platform) query.set("platform", toProviderPlatform(platform));
      if (fromDate) query.set("fromDate", fromDate);
      if (toDate) query.set("toDate", toDate);
      const { posts } = await call<{ posts?: ZernioAnalyticsPost[] }>("GET", `/v1/analytics?${query}`);
      return (posts ?? []).map(toPostAnalytics);
    },
  };
}

type ZernioCall = <T>(method: string, path: string, body?: unknown) => Promise<T>;

/**
 * Lee los destinos de una cuenta de Zernio según su tipo.
 * @param call Cliente autenticado.
 * @param path Ruta de la cuenta (`/v1/accounts/{id}`).
 * @param kind Página, organización o tablero.
 * @returns Opciones y el destino elegido si Zernio lo informa.
 */
async function zernioDestinations(call: ZernioCall, path: string, kind: SocialDestinationKind): Promise<DestinationOptions> {
  if (kind === "facebook-page") {
    const { pages, selectedPageId } = await call<{ pages?: ZernioFacebookPage[]; selectedPageId?: string | null }>("GET", `${path}/facebook-page`);
    return {
      options: (pages ?? []).map((page) => ({ id: page.id, name: page.name, detail: page.username ? `@${page.username}` : (page.category ?? null) })),
      selectedId: selectedPageId ?? null,
    };
  }
  if (kind === "linkedin-organization") {
    const { organizations } = await call<{ organizations?: ZernioLinkedInOrganization[] }>("GET", `${path}/linkedin-organizations`);
    return {
      options: (organizations ?? []).map((org) => ({ id: org.id, name: org.localizedName ?? org.name ?? org.vanityName ?? org.id, detail: org.vanityName ?? null })),
      selectedId: null,
    };
  }
  const { boards, defaultBoardId } = await call<{ boards?: ZernioPinterestBoard[]; defaultBoardId?: string | null }>("GET", `${path}/pinterest-boards`);
  return {
    options: (boards ?? []).map((board) => ({ id: board.id, name: board.name, detail: board.description || null })),
    selectedId: defaultBoardId ?? null,
  };
}

/** Destinos de demo del proveedor falso. */
const FAKE_DESTINATIONS: Record<SocialDestinationKind, SocialDestination[]> = {
  "facebook-page": [
    { id: "fake-page-1", name: "Página principal", detail: "@pagina_demo" },
    { id: "fake-page-2", name: "Página de la tienda", detail: "Tienda" },
  ],
  "linkedin-organization": [{ id: "fake-org-1", name: "Empresa demo", detail: "empresa-demo" }],
  "pinterest-board": [
    { id: "fake-board-1", name: "Inspiración", detail: null },
    { id: "fake-board-2", name: "Productos", detail: "Catálogo de temporada" },
  ],
};

/**
 * Traduce un post de analytics de Zernio, conservando solo métricas numéricas.
 * @param post Post con su objeto `analytics`.
 */
function toPostAnalytics(post: ZernioAnalyticsPost): PostAnalytics {
  const metrics = Object.fromEntries(
    Object.entries(post.analytics ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1])),
  );
  return { externalPostId: post._id, platform: fromProviderPlatform(post.platform), publishedAt: post.publishedAt ?? null, url: post.platformPostUrl ?? null, metrics };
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
      const platform = /^fake-([a-z0-9]+)-[0-9a-f]{8}$/.exec(accountId)?.[1];
      if (!platform) return null;
      return { id: accountId, platform, username: `demo_${platform}`, displayName: `Demo ${platform}`, avatarUrl: null, active: true };
    },
    async listDestinations(_accountId, kind) {
      return { options: FAKE_DESTINATIONS[kind], selectedId: null };
    },
    async selectDestination(_accountId, kind, destination) {
      if (!destination && kind !== "linkedin-organization") throw new SocialProviderError("Falta el destino.", 400);
      if (destination && !FAKE_DESTINATIONS[kind].some((entry) => entry.id === destination.id)) throw new SocialProviderError("Destino desconocido.", 400);
    },
    async disconnect() {},
    async publish(request) {
      return { externalPostId: `fake-post-${randomUUID()}`, status: "published", url: `https://example.com/${request.platform}/demo`, error: null };
    },
    async postAnalytics() {
      return [];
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

/** Desfase tolerado hacia el futuro entre el reloj de Zernio y el nuestro. */
const WEBHOOK_FUTURE_SKEW_MS = 5 * 60_000;

/**
 * Valida los campos `id` y `timestamp` del evento (van dentro del cuerpo firmado).
 * Zernio conserva el `timestamp` original en cada reintento, así que la ventana
 * debe cubrir su calendario de reintentos; la repetición dentro de ella la
 * frena la idempotencia por `id`.
 * @param payload Cuerpo ya verificado y parseado.
 * @param now Instante actual.
 * @param toleranceSeconds Antigüedad máxima aceptada del evento.
 * @returns El ID del evento, o el motivo del rechazo.
 */
export function checkZernioEvent(
  payload: { id?: unknown; timestamp?: unknown },
  now: Date,
  toleranceSeconds: number,
): { ok: true; eventId: string } | { ok: false; reason: "malformed" | "stale" } {
  if (typeof payload.id !== "string" || !payload.id || typeof payload.timestamp !== "string") return { ok: false, reason: "malformed" };
  const sentAt = Date.parse(payload.timestamp);
  if (Number.isNaN(sentAt)) return { ok: false, reason: "malformed" };
  const age = now.getTime() - sentAt;
  if (age > toleranceSeconds * 1000 || age < -WEBHOOK_FUTURE_SKEW_MS) return { ok: false, reason: "stale" };
  return { ok: true, eventId: payload.id };
}
