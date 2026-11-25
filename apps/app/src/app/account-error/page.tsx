import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { StatusScreen } from "@/components/status-screen";
import { Button } from "@/components/ui/button";
import { accountErrorReason, canResendVerification } from "@/lib/account-error";
import { getSession } from "@/lib/session";
import { HELP_URL, SUPPORT_EMAIL } from "@/lib/support";
import { ResendVerification } from "./resend-verification";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("accountError"))("meta") };
}

/**
 * Cuenta con problema: email sin verificar o enlace vencido (se puede reenviar),
 * suspendida, sin acceso al equipo o error genérico. Pública: quien no pudo
 * entrar no tiene sesión. `?reason=` (o el `?error=` de Better Auth) elige el caso.
 */
export default async function AccountErrorPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const reason = accountErrorReason(params.reason ?? params.error);
  const [t, session] = await Promise.all([getTranslations("accountError"), getSession()]);

  return (
    <StatusScreen pose="laptop" alt={t("alt")} kicker={t("kicker")} title={t(`states.${reason}.title`)} body={t(`states.${reason}.body`)}>
      {canResendVerification(reason) ? <ResendVerification initialEmail={session?.user.email ?? ""} /> : null}
      <div className="flex w-full flex-wrap items-center gap-3">
        <Button asChild size="lg" variant={canResendVerification(reason) ? "outline" : "primary"} className={canResendVerification(reason) ? undefined : "shadow-solid"}>
          <Link href="/login">{t("cta.login")}</Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          {reason === "suspended" || reason === "generic" ? <a href={`mailto:${SUPPORT_EMAIL}`}>{t("cta.support")}</a> : <a href={HELP_URL}>{t("cta.help")}</a>}
        </Button>
      </div>
    </StatusScreen>
  );
}
