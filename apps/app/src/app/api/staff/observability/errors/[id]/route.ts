import { authed, parseBody, parseWith } from "@/lib/api";
import { requireStaff } from "@/lib/staff";
import { errorIdSchema, errorStatusSchema, staffErrorDetail, staffErrorSetStatus } from "@/lib/staff-observability";

/** Detalle de un grupo de errores: stack y contexto redactado. */
export const GET = authed<{ id: string }>(async ({ params, session }) => {
  requireStaff(session);
  return staffErrorDetail(parseWith(errorIdSchema, params.id));
});

/** Marca el grupo como abierto, resuelto o ignorado. */
export const PATCH = authed<{ id: string }>(async ({ req, params, session }) => {
  requireStaff(session);
  const id = parseWith(errorIdSchema, params.id);
  const { status } = await parseBody(req, errorStatusSchema);
  return staffErrorSetStatus(id, status);
});
