import { NextResponse } from "next/server";
import { requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { cloneCompetitorAd } from "@/lib/competitors";

type Params = { brandId: string; adId: string };

/** Copia la vista previa del anuncio a la Library para pedir una versión propia en el chat. */
export const POST = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  return NextResponse.json(
    await cloneCompetitorAd(brand, session.user.id, params.adId),
    { status: 201 },
  );
});
