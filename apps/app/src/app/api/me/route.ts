import { cookies } from "next/headers";
import { getUiState, listTeams, updateMe, updateMeSchema } from "@/lib/account";
import { authed, parseBody } from "@/lib/api";
import { localeCookie } from "@/i18n/config";

const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Usuario, equipos, equipo activo y estado de UI. */
export const GET = authed(async ({ session }) => {
  const [teams, uiState] = await Promise.all([listTeams(session.user.id), getUiState(session.user.id)]);
  return { user: session.user, activeTeamId: session.session.activeOrganizationId, teams, uiState };
});

/** Cambia nombre, idioma o zona horaria; el idioma también va a la cookie. */
export const PATCH = authed(async ({ req, session }) => {
  const input = await parseBody(req, updateMeSchema);
  const updated = await updateMe(session.user.id, input);
  if (input.locale) {
    (await cookies()).set(localeCookie, input.locale, { path: "/", maxAge: LOCALE_COOKIE_MAX_AGE, sameSite: "lax" });
  }
  return updated;
});
