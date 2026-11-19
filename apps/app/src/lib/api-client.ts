/** Error de la API con el código estándar de `AppError`. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/**
 * Llama a la API interna con JSON y normaliza los errores.
 * @param path Ruta relativa (`/api/...`).
 * @param init Opciones de fetch; `json` se serializa como cuerpo.
 * @returns Cuerpo JSON (o `undefined` en 204).
 * @throws ApiError con el código devuelto por el servidor.
 */
export async function apiFetch<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const response = await fetch(path, {
    ...rest,
    headers: json === undefined ? headers : { "Content-Type": "application/json", ...headers },
    body: json === undefined ? rest.body : JSON.stringify(json),
  });
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => ({}))) as { error?: { code?: string; message?: string; details?: unknown } };
  if (!response.ok) {
    throw new ApiError(body.error?.code ?? "INTERNAL", body.error?.message ?? response.statusText, response.status, body.error?.details);
  }
  return body as T;
}
