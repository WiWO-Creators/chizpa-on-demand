import { getSeoAutomations, saveSeoAutomations } from "@chizpa/publishing";
import { seoAutomationsSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string };

/** Automatizaciones del calendario SEO, o `null` sin calendario configurado. */
export const GET = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  return { automations: await getSeoAutomations(db, brand.id) };
});

/**
 * Guarda ritmo, ideas, redacción y aprobación automáticas. Los créditos de la
 * redacción se reservan a nombre de quien guarda.
 */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, seoAutomationsSchema);
  return saveSeoAutomations(db, brand.id, session.user.id, input);
});
