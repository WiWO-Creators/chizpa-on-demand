import { authed, parseBody } from "@/lib/api";
import { listNotifications, markNotificationsSeen, markSeenSchema } from "@/lib/notifications";

/** Notificaciones recientes y el total sin ver. */
export const GET = authed(async ({ session }) => listNotifications(session.user.id));

/** Marca como vistas las indicadas, o todas. */
export const PATCH = authed(async ({ req, session }) => {
  await markNotificationsSeen(session.user.id, await parseBody(req, markSeenSchema));
  return { ok: true };
});
