import { z } from "zod";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { productImageReference } from "@/lib/products";

type Params = { brandId: string; productId: string };

const bodySchema = z.object({ ref: z.string().min(1).max(2048) });

/** Usa una imagen del producto como referencia del asistente «Crear contenido». */
export const POST = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const { ref } = await parseBody(req, bodySchema);
  return productImageReference(brand, session.user.id, params.productId, ref);
});
