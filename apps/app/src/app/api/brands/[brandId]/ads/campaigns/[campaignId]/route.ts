import { getAdCampaign, requireAdAccount, setLocalCampaignStatus } from "@chizpa/publishing";
import { adCampaignStatusSchema } from "@chizpa/shared";
import { MANAGER_ROLES, requireBrandAccess } from "@/lib/access";
import { adsProvider, requireId } from "@/lib/ads";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string; campaignId: string };

/** Pausa o reanuda una campaña en Meta y lo refleja localmente. */
export const PATCH = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId, MANAGER_ROLES);
  const { status } = await parseBody(req, adCampaignStatusSchema);
  await requireAdAccount(db, brand.id);
  const campaign = await getAdCampaign(db, brand.id, requireId(params.campaignId, "Campaña"));
  await adsProvider().setCampaignStatus(campaign.externalId, status);
  const row = await setLocalCampaignStatus(db, campaign.id, status);
  return { campaign: { id: row.id, status: row.status } };
});
