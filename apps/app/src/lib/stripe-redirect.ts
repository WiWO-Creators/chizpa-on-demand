"use client";
import { apiFetch } from "@/lib/api-client";

/**
 * Pide al servidor una URL de Stripe y redirige el navegador.
 * @param path Endpoint de cobro del equipo.
 * @param body Cuerpo JSON.
 * @throws ApiError si el servidor rechaza la acción.
 */
export async function redirectToStripe(path: string, body: unknown = {}): Promise<void> {
  const { url } = await apiFetch<{ url: string }>(path, { method: "POST", json: body });
  window.location.assign(url);
}
