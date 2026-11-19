import { productSchema } from "@chizpa/shared";
import { NextResponse } from "next/server";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { createProduct, listProducts } from "@/lib/products";

type Params = { brandId: string };

/** Productos y servicios de la marca. */
export const GET = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  return { products: await listProducts(params.brandId) };
});

/** Crea un producto con al menos una imagen. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, productSchema);
  return NextResponse.json(await createProduct(params.brandId, input), { status: 201 });
});
