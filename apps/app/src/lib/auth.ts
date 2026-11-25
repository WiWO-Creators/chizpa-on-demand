import "server-only";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { admin, magicLink, organization } from "better-auth/plugins";
import { createTranslator } from "next-intl";
import { schema } from "@chizpa/db";
import { resolveLocale } from "@/i18n/config";
import { loadMessages } from "@/i18n/messages";
import { db } from "./db";
import { actionEmailHtml, sendEmail } from "./email";
import { env } from "./env";
import { attachImpersonationSession, IMPERSONATION_SECONDS, pendingImpersonation } from "./impersonation";
import { trackEvent } from "./observability";
import { teamQuotas } from "./quotas";
import { REFERRAL_COOKIE } from "./referral-code";
import { ensureTeam } from "./teams";

const config = env();

/** Duraciones de sesión e invitaciones (segundos). */
const SESSION_TTL = 60 * 60 * 24 * 30;
const SESSION_REFRESH = 60 * 60 * 24;
const INVITATION_TTL = 60 * 60 * 24 * 7;
const MAGIC_LINK_TTL = 60 * 15;
const VERIFICATION_TTL = 60 * 60 * 24;

/**
 * Traductor de correos según el idioma del destinatario.
 * @param locale Idioma guardado del usuario, si existe.
 */
async function emailTranslator(locale?: string | null) {
  const resolved = resolveLocale(locale);
  return createTranslator({ locale: resolved, messages: await loadMessages(resolved), namespace: "emails" });
}

/**
 * Nombre del equipo personal ("Equipo de Ana").
 * @param userName Nombre completo del usuario.
 */
async function defaultTeamName(userName: string): Promise<string> {
  const t = await emailTranslator();
  return t("defaultTeamName", { name: userName.split(" ")[0] || userName });
}

const socialProviders =
  config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
    ? { google: { clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET, prompt: "select_account" as const } }
    : {};

export const auth = betterAuth({
  baseURL: config.APP_URL,
  secret: config.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: "pg", schema }),
  advanced: { database: { generateId: () => crypto.randomUUID() } },
  session: {
    expiresIn: SESSION_TTL,
    updateAge: SESSION_REFRESH,
    cookieCache: { enabled: true, maxAge: 300 },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    autoSignIn: true,
    requireEmailVerification: config.REQUIRE_EMAIL_VERIFICATION === "true",
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: VERIFICATION_TTL,
    async sendVerificationEmail({ user, url }) {
      const t = await emailTranslator((user as { locale?: string | null }).locale);
      await sendEmail({
        to: user.email,
        subject: t("verification.subject"),
        text: `${t("verification.body")}\n${url}`,
        html: actionEmailHtml(t("verification.subject"), t("verification.body"), t("verification.cta"), url),
      });
    },
  },
  socialProviders,
  account: { accountLinking: { enabled: true, trustedProviders: ["google"] } },
  user: {
    additionalFields: {
      locale: { type: "string", required: false, defaultValue: "es" },
      timezone: { type: "string", required: false, defaultValue: "America/Santiago" },
    },
  },
  // Solo en producción: en local las pruebas e2e registran usuarios en ráfaga.
  rateLimit: { enabled: process.env.NODE_ENV === "production", window: 60, max: 30 },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          trackEvent("signup", { userId: user.id });
        },
      },
    },
    // El equipo personal se crea al abrir la primera sesión: los hooks `after`
    // de usuario corren después de crear la sesión del registro.
    session: {
      create: {
        before: async (session, context) => {
          // Toda impersonación debe tener su motivo registrado antes (ver lib/impersonation).
          const impersonatedBy = (session as { impersonatedBy?: string | null }).impersonatedBy;
          if (impersonatedBy && !(await pendingImpersonation(impersonatedBy, session.userId))) return false;
          return {
            data: {
              ...session,
              activeOrganizationId: await ensureTeam(session.userId, defaultTeamName, context?.getCookie(REFERRAL_COOKIE)),
            },
          };
        },
        after: async (session) => {
          const impersonatedBy = (session as { impersonatedBy?: string | null }).impersonatedBy;
          if (impersonatedBy) await attachImpersonationSession(impersonatedBy, session.userId, session.id);
        },
      },
    },
  },
  plugins: [
    organization({
      allowUserToCreateOrganization: true,
      creatorRole: "owner",
      invitationExpiresIn: INVITATION_TTL,
      cancelPendingInvitationsOnReInvite: true,
      schema: {
        organization: {
          additionalFields: {
            billingCurrency: { type: "string", required: false, input: false },
            stripeCustomerId: { type: "string", required: false, input: false },
            referralCode: { type: "string", required: false, input: false },
          },
        },
      },
      organizationHooks: {
        /** Las invitaciones pendientes ocupan asiento: respeta el límite del plan. */
        async beforeCreateInvitation({ organization: team }) {
          const { members } = await teamQuotas(team.id);
          if (!members.allowed) {
            throw new APIError("FORBIDDEN", { code: "QUOTA_EXCEEDED", message: "Alcanzaste el límite de asientos de tu plan." });
          }
        },
      },
      async sendInvitationEmail(data) {
        const t = await emailTranslator();
        const url = `${config.APP_URL}/invite/${data.id}`;
        const values = { inviter: data.inviter.user.name, team: data.organization.name };
        await sendEmail({
          to: data.email,
          subject: t("invitation.subject", values),
          text: `${t("invitation.body", values)}\n${url}`,
          html: actionEmailHtml(t("invitation.subject", values), t("invitation.body", values), t("invitation.cta"), url),
        });
      },
    }),
    magicLink({
      expiresIn: MAGIC_LINK_TTL,
      async sendMagicLink({ email, url }) {
        const t = await emailTranslator();
        await sendEmail({
          to: email,
          subject: t("magicLink.subject"),
          text: `${t("magicLink.body")}\n${url}`,
          html: actionEmailHtml(t("magicLink.subject"), t("magicLink.body"), t("magicLink.cta"), url),
        });
      },
    }),
    // Staff = rol `admin`. Impersonar a otro staff está prohibido por defecto.
    admin({ adminRoles: ["admin"], defaultRole: "user", impersonationSessionDuration: IMPERSONATION_SECONDS }),
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
