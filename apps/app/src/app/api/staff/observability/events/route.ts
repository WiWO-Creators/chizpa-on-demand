import { authed, parseWith } from "@/lib/api";
import { requireStaff } from "@/lib/staff";
import { eventsQuerySchema, staffEvents } from "@/lib/staff-observability";

/** Eventos de producto por día (`days`, `names` separados por coma) y nombres vistos. */
export const GET = authed(async ({ req, session }) => {
  requireStaff(session);
  return staffEvents(parseWith(eventsQuerySchema, Object.fromEntries(req.nextUrl.searchParams)));
});
