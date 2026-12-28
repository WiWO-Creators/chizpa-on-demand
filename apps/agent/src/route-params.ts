/** Parámetros de rutas por marca del scope `/v1`. */
import { AppError } from "@chizpa/shared";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

export const brandParams = z.object({ brandId: z.uuid() });

/**
 * Parámetros de la ruta, comprobando que la marca coincida con la del token.
 * @param request Petición con `claims`.
 * @param schema Esquema de los parámetros.
 * @throws AppError FORBIDDEN si el token es de otra marca.
 */
export function routeParams<T extends z.infer<typeof brandParams>>(request: FastifyRequest, schema: z.ZodType<T>): T {
  const params = schema.parse(request.params);
  if (params.brandId !== request.claims.brandId) throw new AppError("FORBIDDEN", "El token es de otra marca.");
  return params;
}
