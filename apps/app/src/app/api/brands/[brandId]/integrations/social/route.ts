import { socialPlatformSchema } from "@chizpa/shared";
import { z } from "zod";
import { MANAGER_ROLES, requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { env } from "@/lib/env";
import {
  ensureZernioProfile,
  signConnectState,
  socialProvider,
} from "@/lib/social";

type Params = { brandId: string };

const connectSchema = z.object({ platform: socialPlatformSchema });

/** Inicia el OAuth de una red: devuelve la URL a la que ir. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId, MANAGER_ROLES);
  const { platform } = await parseBody(req, connectSchema);
  const profileId = await ensureZernioProfile(brand);
  const callback = new URL("/api/integrations/social/callback", env().APP_URL);
  callback.searchParams.set(
    "state",
    signConnectState({ brandId: brand.id, userId: session.user.id, platform }),
  );
  return {
    url: await socialProvider().connectUrl({
      profileId,
      platform,
      redirectUrl: callback.toString(),
    }),
  };
});
