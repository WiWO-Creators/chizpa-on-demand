import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const PASSWORD = "Chizpa-e2e-2026";

/**
 * Email único por prueba para no depender del estado previo de la base.
 * @param prefix Prefijo legible.
 */
export function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.chizpa.dev`;
}

/**
 * Registra un usuario por la API de Better Auth (la sesión queda en el contexto).
 * @param request Contexto de peticiones de la página.
 * @param name Nombre visible.
 * @param email Email.
 */
export async function signUp(request: APIRequestContext, name: string, email: string) {
  const response = await request.post("/api/auth/sign-up/email", { data: { name, email, password: PASSWORD } });
  expect(response.ok()).toBeTruthy();
}

/**
 * Crea una marca y devuelve su id.
 * @param request Contexto autenticado.
 * @param name Nombre de la marca.
 */
export async function createBrand(request: APIRequestContext, name: string): Promise<string> {
  const response = await request.post("/api/brands", { data: { name } });
  expect(response.status()).toBe(201);
  const body = (await response.json()) as { brand?: { id: string }; id?: string };
  return body.brand?.id ?? body.id ?? "";
}

/** PNG de 1×1 píxel válido. */
export const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * Sube una imagen a la Library por la API y devuelve su id.
 * @param request Contexto autenticado.
 * @param brandId Marca.
 */
export async function uploadAsset(request: APIRequestContext, brandId: string): Promise<string> {
  const started = await request.post(`/api/brands/${brandId}/uploads`, {
    data: { fileName: "latte.png", mime: "image/png", size: PIXEL_PNG.length },
  });
  expect(started.ok()).toBeTruthy();
  const { uploadId, uploadUrl } = (await started.json()) as { uploadId: string; uploadUrl: string };
  const sent = await request.put(uploadUrl, { data: PIXEL_PNG, headers: { "Content-Type": "image/png" } });
  expect(sent.ok()).toBeTruthy();
  const completed = await request.post(`/api/uploads/${uploadId}/complete`);
  expect(completed.ok()).toBeTruthy();
  return ((await completed.json()) as { asset: { id: string } }).asset.id;
}

/**
 * Usuario nuevo con una marca, ya autenticado en la página.
 * @param page Página de Playwright.
 */
export async function userWithBrand(page: Page) {
  const email = uniqueEmail("ws");
  await signUp(page.request, "Ana Prueba", email);
  const brandId = await createBrand(page.request, "Café Ana");
  return { email, brandId };
}
