/** Notificaciones in-app para los miembros del equipo dueño de una marca. */
import { type Database, schema } from "@chizpa/db";
import { NOTIFICATION_LABEL_MAX, type NotificationKind, type NotificationPayload } from "@chizpa/shared";
import { eq } from "drizzle-orm";

const { brands, member, notifications } = schema;

/** Evento a notificar: marca, tipo y datos sin la marca. */
export interface BrandNotice {
  brandId: string;
  kind: NotificationKind;
  entityId?: string;
  label?: string | null;
  provider?: string;
}

/**
 * Crea una notificación por miembro del equipo de cada marca.
 *
 * Es de mejor esfuerzo: se llama después de cambios de estado ya guardados
 * (por ejemplo, un post ya publicado) y un error aquí no debe hacer fallar ni
 * reintentar el job que publicó. El error se registra y se descarta.
 * @param db Conexión.
 * @param notices Eventos a notificar (puede estar vacío).
 */
export async function notifyBrands(db: Database, notices: BrandNotice[]): Promise<void> {
  if (notices.length === 0) return;
  try {
    const rows = [];
    for (const notice of notices) {
      const members = await db
        .select({ userId: member.userId, teamId: brands.teamId })
        .from(brands)
        .innerJoin(member, eq(member.organizationId, brands.teamId))
        .where(eq(brands.id, notice.brandId));
      const payload = noticePayload(notice);
      rows.push(...members.map((row) => ({ userId: row.userId, teamId: row.teamId, kind: notice.kind, payload: { ...payload } })));
    }
    if (rows.length > 0) await db.insert(notifications).values(rows);
  } catch (error) {
    console.warn("No se pudo crear la notificación", error);
  }
}

/**
 * Payload compacto: solo campos presentes y la etiqueta recortada.
 * @param notice Evento.
 */
function noticePayload(notice: BrandNotice): NotificationPayload {
  const label = notice.label?.replace(/\s+/g, " ").trim();
  return {
    brandId: notice.brandId,
    ...(notice.entityId && { entityId: notice.entityId }),
    ...(label && { label: label.length > NOTIFICATION_LABEL_MAX ? `${label.slice(0, NOTIFICATION_LABEL_MAX - 1)}…` : label }),
    ...(notice.provider && { provider: notice.provider }),
  };
}
