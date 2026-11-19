import {
  AD_MAX_CREATIVES,
  CAROUSEL_SLIDE_TYPES,
  MAX_POST_ASSETS,
  mediaKindOf,
  type PublishMediaKind,
  postTypesFor,
  SOCIAL_PLATFORM_LIMITS,
  SOCIAL_PLATFORMS,
  type SocialPlatform,
} from "@chizpa/shared";

/** Lo mínimo de un asset para decidir cómo se publica. */
export interface PublishAsset {
  id: string;
  type: string;
  status: string;
}

/** Cómo se puede publicar una selección de la Library. */
export interface PublishPlan {
  /** Assets que irán al post social, en orden. */
  socialIds: string[];
  /** Media del post social; `null` si no se puede publicar en redes. */
  kind: PublishMediaKind | null;
  /** Assets elegidos que quedan fuera del carrusel. */
  skipped: number;
  /** Assets para variantes de anuncio. */
  adIds: string[];
  /** Por qué no se pueden lanzar ads, si aplica. */
  adsBlocker: "limit" | "unsupported" | null;
}

const isSlide = (asset: PublishAsset) =>
  asset.status === "ready" &&
  (CAROUSEL_SLIDE_TYPES as readonly string[]).includes(asset.type);

/**
 * Plan de publicación de una selección: un post (pieza suelta o carrusel) y
 * una variante de anuncio por imagen o video.
 * @param assets Selección, en orden.
 */
export function publishPlan(assets: readonly PublishAsset[]): PublishPlan {
  const slides = assets.filter(isSlide);
  const adsBlocker =
    slides.length !== assets.length || slides.length === 0
      ? "unsupported"
      : slides.length > AD_MAX_CREATIVES
        ? "limit"
        : null;
  const adIds = slides.map((asset) => asset.id);
  if (assets.length === 1) {
    const [only] = assets;
    const kind = only!.status === "ready" ? mediaKindOf([only!.type]) : null;
    return {
      socialIds: kind ? [only!.id] : [],
      kind,
      skipped: 0,
      adIds,
      adsBlocker,
    };
  }
  const socialIds = slides.slice(0, MAX_POST_ASSETS).map((asset) => asset.id);
  const kind =
    socialIds.length > 1
      ? "carousel"
      : socialIds.length === 1
        ? mediaKindOf([slides[0]!.type])
        : null;
  return {
    socialIds,
    kind,
    skipped: assets.length - socialIds.length,
    adIds,
    adsBlocker,
  };
}

/**
 * Indica si la red acepta la media y la cantidad de piezas.
 * @param platform Red.
 * @param kind Media del post.
 * @param mediaCount Piezas del post.
 */
export const platformAccepts = (
  platform: SocialPlatform,
  kind: PublishMediaKind,
  mediaCount: number,
) =>
  postTypesFor(platform, kind).length > 0 &&
  mediaCount <= SOCIAL_PLATFORM_LIMITS[platform].maxMedia;

/**
 * Redes preseleccionadas: las conectadas que aceptan la media o, si no hay,
 * Instagram cuando la admite.
 * @param kind Media del post.
 * @param connected Redes con cuenta conectada.
 * @param mediaCount Piezas del post.
 */
export function defaultPlatforms(
  kind: PublishMediaKind,
  connected: readonly SocialPlatform[],
  mediaCount = 1,
): SocialPlatform[] {
  const usable = SOCIAL_PLATFORMS.filter(
    (platform) =>
      connected.includes(platform) &&
      platformAccepts(platform, kind, mediaCount),
  );
  if (usable.length) return usable;
  return platformAccepts("instagram", kind, mediaCount) ? ["instagram"] : [];
}
