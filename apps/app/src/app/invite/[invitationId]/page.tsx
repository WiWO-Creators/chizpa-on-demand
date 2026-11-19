import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { auth } from "@/lib/auth";
import { getSession } from "@/lib/session";

/**
 * Acepta una invitación a un equipo. Sin sesión, pasa por /login y vuelve.
 * Si falla (vencida, ya usada o para otro email) muestra el motivo.
 */
export default async function InvitePage({ params }: { params: Promise<{ invitationId: string }> }) {
  const { invitationId } = await params;
  const session = await getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(`/invite/${invitationId}`)}`);

  const requestHeaders = await headers();
  const accepted = await auth.api
    .acceptInvitation({ headers: requestHeaders, body: { invitationId } })
    .then((result) => result?.invitation.organizationId ?? null)
    .catch(() => null);

  if (accepted) {
    await auth.api.setActiveOrganization({ headers: requestHeaders, body: { organizationId: accepted } });
    redirect("/brands");
  }

  const t = await getTranslations("invite");
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="font-display text-3xl font-bold text-purple">{t("invalidTitle")}</h1>
      <p className="text-muted-foreground">{t("invalidBody", { email: session.user.email })}</p>
      <Button asChild>
        <Link href="/brands">{t("goToBrands")}</Link>
      </Button>
    </main>
  );
}
