import { headers } from "next/headers";
import { AppError } from "@chizpa/shared";
import { authed, parseBody } from "@/lib/api";
import { auth } from "@/lib/auth";
import { cancelImpersonationLog, logImpersonationEnd, logImpersonationStart } from "@/lib/impersonation";
import { assertImpersonable, impersonateSchema, requireStaff } from "@/lib/staff";

/**
 * Inicia una sesión como el usuario indicado. El motivo queda registrado antes
 * de crear la sesión; el hook de Better Auth rechaza cualquier otra vía.
 */
export const POST = authed(async ({ req, session }) => {
  requireStaff(session);
  const { userId, reason } = await parseBody(req, impersonateSchema);
  if (userId === session.user.id) throw new AppError("VALIDATION", "No puedes impersonarte a ti mismo.");
  await assertImpersonable(userId);
  const logId = await logImpersonationStart(session.user.id, userId, reason);
  try {
    await auth.api.impersonateUser({ body: { userId }, headers: await headers() });
  } catch (error) {
    await cancelImpersonationLog(logId);
    throw error;
  }
  return { ok: true };
});

/** Termina la impersonación y vuelve a la sesión del staff. */
export const DELETE = authed(async ({ session }) => {
  if (!session.session.impersonatedBy) throw new AppError("CONFLICT", "No estás impersonando a nadie.");
  await auth.api.stopImpersonating({ headers: await headers() });
  await logImpersonationEnd(session.session.id);
  return { ok: true };
});
