import type { AssetRequestType, AssetSnapshot } from "@chizpa/shared";

/** Evento de ventana que abre el selector de adjuntos del composer. */
export const ATTACH_EVENT = "chizpa:attach";

/** Qué pide abrir el selector: tipo de asset y máximo a elegir. */
export interface AttachRequest {
  assetType: AssetRequestType;
  max: number;
}

/** Adjunto elegido en el composer, antes de enviarse. */
export interface ChatAttachment {
  id: string;
  assetType: AssetSnapshot["type"];
}

/** URL estable de la miniatura de un asset. */
export const thumbnailUrl = (assetId: string) =>
  `/api/assets/${assetId}/thumbnail`;

/**
 * Pide al composer que abra el selector de adjuntos.
 * @param request Tipo y máximo pedidos.
 */
export function requestAttachments(request: AttachRequest): void {
  window.dispatchEvent(
    new CustomEvent<AttachRequest>(ATTACH_EVENT, { detail: request }),
  );
}
