import { createAdDraft, toAdDraftView } from "@chizpa/publishing";
import { adDraftStateSchema, TIMEZONE_COUNTRIES } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseWith } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string };

const createDraftSchema = adDraftStateSchema.partial();

/** Abre un borrador del asistente; el país parte de la zona horaria de la marca. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const body: unknown = await req.json().catch(() => ({}));
  const input = parseWith(createDraftSchema, body ?? {});
  const country = TIMEZONE_COUNTRIES[brand.timezone];
  const draft = await createAdDraft(db, brand.id, session.user.id, {
    ...input,
    countries: input.countries ?? (country ? [country] : []),
  });
  return { draft: toAdDraftView(draft) };
});
