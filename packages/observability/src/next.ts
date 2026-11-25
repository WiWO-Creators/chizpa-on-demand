/** Contexto de errores de Next.js (`onRequestError`), sin depender de `next`. */

interface RequestLike {
  path: string;
  method: string;
}

interface RequestErrorContextLike {
  routerKind?: string;
  routePath?: string;
  routeType?: string;
  renderSource?: string;
}

/**
 * Contexto seguro de un error de petición: ruta, método y tipo de render.
 * Quita la query string (puede traer tokens) y no incluye cabeceras ni cookies.
 * @param request Petición que falló, tal como la entrega `onRequestError`.
 * @param context Contexto de ruta de Next.
 * @returns Objeto listo para pasar a `captureError`.
 */
export function nextRequestContext(request: RequestLike, context: RequestErrorContextLike): Record<string, unknown> {
  return {
    path: request.path.split("?")[0],
    method: request.method,
    routePath: context.routePath,
    routeType: context.routeType,
    routerKind: context.routerKind,
    renderSource: context.renderSource,
  };
}
