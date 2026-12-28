import { uploadRequestSchema } from "@chizpa/shared";
import { NextResponse } from "next/server";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { createUpload } from "@/lib/library";

type Params = { brandId: string };

/** Registra una subida y devuelve la URL firmada para enviar el archivo. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const request = await parseBody(req, uploadRequestSchema);
  return NextResponse.json(await createUpload(brand, session.user.id, request), { status: 201 });
});
