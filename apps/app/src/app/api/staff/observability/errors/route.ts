import { authed, parseWith } from "@/lib/api";
import { requireStaff } from "@/lib/staff";
import { errorListSchema, staffErrorList } from "@/lib/staff-observability";

/** Errores agrupados por huella, con filtros `app`, `status`, `search`, `limit` y `offset`. */
export const GET = authed(async ({ req, session }) => {
  requireStaff(session);
  const params = Object.fromEntries(req.nextUrl.searchParams);
  return staffErrorList(parseWith(errorListSchema, params));
});
