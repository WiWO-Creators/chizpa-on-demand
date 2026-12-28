import { brandImageUploadSchema } from "@chizpa/shared";
import { NextResponse } from "next/server";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { createBrandImageUpload } from "@/lib/brand-dna";

type Params = { brandId: string };

/** Registra la subida de un logo o imagen de producto y firma el PUT. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const request = await parseBody(req, brandImageUploadSchema);
  return NextResponse.json(await createBrandImageUpload(brand, session.user.id, request), { status: 201 });
});
