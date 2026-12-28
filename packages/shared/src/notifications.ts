/** Tipos de notificación in-app. El texto se arma en la UI según el tipo. */
export const NOTIFICATION_KINDS = [
  "post_published",
  "post_failed",
  "article_published",
  "article_failed",
  "campaign_launched",
  "campaign_failed",
  "integration_expired",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Datos de una notificación: marca, entidad afectada y una etiqueta corta. */
export interface NotificationPayload {
  brandId: string;
  entityId?: string;
  /** Caption, palabra clave, nombre de campaña o de cuenta (recortado). */
  label?: string;
  provider?: string;
}

/** Notificación tal como la entrega la API. */
export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  payload: NotificationPayload;
  seen: boolean;
  createdAt: string;
}

/** Largo máximo de la etiqueta guardada. */
export const NOTIFICATION_LABEL_MAX = 80;
