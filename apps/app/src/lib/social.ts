import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { schema } from "@chizpa/db";
import {
  type ConnectablePlatform,
  META_ADS_PLATFORM,
  type SocialProvider,
  socialProviderFromEnv,
} from "@chizpa/integrations";
import {
  accountDestination,
  getSocialAccount,
  type IntegrationAccountRow,
  type PostWithRelations,
  setAccountDestination,
} from "@chizpa/publishing";
import {
  AppError,
  destinationKindOf,
  SOCIAL_PLATFORMS,
  type SocialDestination,
  type SocialPlatform,
} from "@chizpa/shared";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { env } from "./env";
import { storage } from "./storage";

/** Vigencia del `state` del OAuth social. */
const CONNECT_STATE_TTL_MS = 15 * 60_000;

let cachedProvider: SocialProvider | undefined;

/** Proveedor social configurado (falso salvo `SOCIAL_PROVIDER=zernio`). */
export function socialProvider(): SocialProvider {
  cachedProvider ??= socialProviderFromEnv(env());
  return cachedProvider;
}

/** Cuenta social visible en la UI (sin credenciales). */
export interface SocialAccountView {
  id: string;
  platform: SocialPlatform;
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;
  status: IntegrationAccountRow["status"];
  /** Página, organización o tablero donde publica; `null` = la propia cuenta. */
  destination: SocialDestination | null;
  /** Falta elegir la página de Facebook o el tablero de Pinterest. */
  needsDestination: boolean;
}

/**
 * Indica si la red no puede publicar sin destino (LinkedIn usa el perfil personal).
 * @param platform Red.
 */
function requiresDestination(platform: string): boolean {
  const kind = destinationKindOf(platform);
  return kind !== null && kind !== "linkedin-organization";
}

/** Post del calendario con URLs de media. */
export interface SocialPostView {
  id: string;
  platform: SocialPlatform;
  postType: string;
  caption: string;
  status: string;
  scheduledAt: string | null;
  publishedAt: string | null;
  externalUrl: string | null;
  error: string | null;
  account: SocialAccountView | null;
  media: {
    assetId: string;
    type: string;
    url: string | null;
    thumbUrl: string | null;
  }[];
}

/**
 * Vista de una cuenta conectada.
 * @param row Cuenta.
 */
export function toAccountView(row: IntegrationAccountRow): SocialAccountView {
  const username =
    typeof row.settings.username === "string" ? row.settings.username : null;
  const destination = accountDestination(row);
  return {
    id: row.id,
    platform: row.provider as SocialPlatform,
    displayName: row.displayName,
    username,
    avatarUrl: row.avatarUrl,
    status: row.status,
    destination,
    needsDestination: !destination && requiresDestination(row.provider),
  };
}

/**
 * Destinos de una cuenta de la marca, con el elegido.
 * @param brandId Marca ya autorizada.
 * @param accountId Cuenta propia.
 * @throws AppError NOT_FOUND si no es de la marca o su red no usa destino.
 */
export async function listAccountDestinations(
  brandId: string,
  accountId: string,
) {
  const { account, kind, options } = await loadDestinations(brandId, accountId);
  return {
    kind,
    options,
    selectedId: accountDestination(account)?.id ?? null,
  };
}

/**
 * Cuenta, tipo de destino y opciones vigentes en el proveedor.
 * @param brandId Marca ya autorizada.
 * @param accountId Cuenta propia.
 * @throws AppError NOT_FOUND si no es de la marca o su red no usa destino.
 */
async function loadDestinations(brandId: string, accountId: string) {
  const account = await getSocialAccount(db, brandId, accountId);
  const kind = destinationKindOf(account.provider);
  const externalId = account.externalAccountId;
  if (!kind || !externalId)
    throw new AppError("NOT_FOUND", "Esta red no usa destinos.");
  const { options } = await socialProvider().listDestinations(externalId, kind);
  return { account, externalId, kind, options };
}

/**
 * Elige el destino de una cuenta en el proveedor y lo guarda.
 * @param brandId Marca ya autorizada.
 * @param accountId Cuenta propia.
 * @param destinationId Destino de la lista, o `null` para el perfil personal de LinkedIn.
 * @throws AppError NOT_FOUND si la cuenta no es de la marca; VALIDATION si el destino no está en la lista.
 */
export async function chooseAccountDestination(
  brandId: string,
  accountId: string,
  destinationId: string | null,
): Promise<SocialAccountView> {
  const { account, externalId, kind, options } = await loadDestinations(
    brandId,
    accountId,
  );
  const destination =
    destinationId === null
      ? null
      : options.find((option) => option.id === destinationId);
  if (
    destination === undefined ||
    (destination === null && kind !== "linkedin-organization")
  )
    throw new AppError("VALIDATION", "Elige un destino de la lista.");
  await socialProvider().selectDestination(externalId, kind, destination);
  return toAccountView(
    await setAccountDestination(db, account.id, destination),
  );
}

/**
 * Tras el OAuth, toma el destino que ya eligió el proveedor o, si hay uno
 * solo, lo elige. Un fallo aquí no invalida la conexión: el usuario elige luego.
 * @param account Cuenta recién conectada.
 * @returns `true` si todavía falta elegir el destino.
 */
export async function settleDestination(
  account: IntegrationAccountRow,
): Promise<boolean> {
  const kind = destinationKindOf(account.provider);
  if (!kind || !account.externalAccountId || accountDestination(account))
    return false;
  try {
    const provider = socialProvider();
    const { options, selectedId } = await provider.listDestinations(
      account.externalAccountId,
      kind,
    );
    const chosen =
      options.find((option) => option.id === selectedId) ??
      (options.length === 1 && kind !== "linkedin-organization"
        ? options[0]
        : undefined);
    if (!chosen) return requiresDestination(account.provider);
    if (chosen.id !== selectedId)
      await provider.selectDestination(account.externalAccountId, kind, chosen);
    await setAccountDestination(db, account.id, chosen);
    return false;
  } catch (error) {
    console.error(error);
    return requiresDestination(account.provider);
  }
}

/**
 * Vista de un post con URLs firmadas o públicas de sus assets.
 * @param entry Post con cuenta y media.
 */
export async function toPostView({
  post,
  account,
  media,
}: PostWithRelations): Promise<SocialPostView> {
  const files = storage();
  return {
    id: post.id,
    platform: post.platform as SocialPlatform,
    postType: post.postType,
    caption: post.caption,
    status: post.status,
    scheduledAt: post.scheduledAt?.toISOString() ?? null,
    publishedAt: post.publishedAt?.toISOString() ?? null,
    externalUrl: post.externalUrl,
    error: post.error,
    account: account ? toAccountView(account) : null,
    media: await Promise.all(
      media.map(async (entry) => ({
        assetId: entry.assetId,
        type: entry.assetType,
        url: entry.fileKey ? await files.url(entry.fileKey) : null,
        thumbUrl: entry.thumbKey ? await files.url(entry.thumbKey) : null,
      })),
    ),
  };
}

/**
 * Perfil de Zernio de la marca; lo crea la primera vez.
 * @param brand Marca.
 */
export async function ensureZernioProfile(brand: {
  id: string;
  name: string;
  zernioProfileId: string | null;
}): Promise<string> {
  if (brand.zernioProfileId) return brand.zernioProfileId;
  const profileId = await socialProvider().createProfile(brand.name, brand.id);
  await db
    .update(schema.brands)
    .set({ zernioProfileId: profileId })
    .where(eq(schema.brands.id, brand.id));
  return profileId;
}

interface ConnectState {
  brandId: string;
  userId: string;
  platform: ConnectablePlatform;
  exp: number;
}

const CONNECTABLE: readonly string[] = [...SOCIAL_PLATFORMS, META_ADS_PLATFORM];

const sign = (payload: string) =>
  createHmac("sha256", env().BETTER_AUTH_SECRET)
    .update(`social-connect:${payload}`)
    .digest("base64url");

/**
 * `state` firmado que viaja por el OAuth y vuelve en el callback.
 * @param state Marca, usuario y red.
 */
export function signConnectState(state: Omit<ConnectState, "exp">): string {
  const payload = Buffer.from(
    JSON.stringify({ ...state, exp: Date.now() + CONNECT_STATE_TTL_MS }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/**
 * Valida el `state` recibido en el callback.
 * @param value `state` de la query.
 * @throws AppError FORBIDDEN si la firma no coincide o venció.
 */
export function verifyConnectState(value: string | null): ConnectState {
  const [payload, signature] = (value ?? "").split(".");
  const expected = payload ? Buffer.from(sign(payload)) : null;
  const received = Buffer.from(signature ?? "");
  if (
    !payload ||
    !expected ||
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    throw new AppError("FORBIDDEN", "Conexión inválida.");
  }
  const state = JSON.parse(
    Buffer.from(payload, "base64url").toString("utf8"),
  ) as ConnectState;
  if (state.exp < Date.now() || !CONNECTABLE.includes(state.platform))
    throw new AppError("FORBIDDEN", "La conexión venció.");
  return state;
}
