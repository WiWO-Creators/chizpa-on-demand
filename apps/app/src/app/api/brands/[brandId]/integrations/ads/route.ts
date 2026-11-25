import { META_ADS_PLATFORM } from "@chizpa/integrations";
import { MANAGER_ROLES, requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { env } from "@/lib/env";
import { ensureZernioProfile, signConnectState, socialProvider } from "@/lib/social";

type Params = { brandId: string };

/** Inicia el OAuth de Meta Ads: devuelve la URL a la que ir. */
export const POST = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId, MANAGER_ROLES);
  const profileId = await ensureZernioProfile(brand);
  const callback = new URL("/api/integrations/social/callback", env().APP_URL);
  callback.searchParams.set("state", signConnectState({ brandId: brand.id, userId: session.user.id, platform: META_ADS_PLATFORM }));
  return { url: await socialProvider().connectUrl({ profileId, platform: META_ADS_PLATFORM, redirectUrl: callback.toString() }) };
});
