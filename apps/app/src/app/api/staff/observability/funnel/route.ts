import { authed, parseWith } from "@/lib/api";
import { requireStaff } from "@/lib/staff";
import { funnelQuerySchema, staffFunnel } from "@/lib/staff-observability";

/** Funnel de conversión (`steps` separados por coma, `days`); sin pasos usa el recorrido de alta. */
export const GET = authed(async ({ req, session }) => {
  requireStaff(session);
  return staffFunnel(parseWith(funnelQuerySchema, Object.fromEntries(req.nextUrl.searchParams)));
});
