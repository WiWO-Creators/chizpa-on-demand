import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { billingTeam } from "@/lib/billing/team";
import { billingCatalog, creditsOverview } from "@/lib/billing/queries";
import { requirePageSession } from "@/lib/session";
import { TopupPicker } from "./topup-picker";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("billing"))("metaCredits") };
}

/** Compra de créditos: paquetes fijos y monto libre. */
export default async function CreditsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePageSession();
  const { teamId, canManage } = await billingTeam(session, (await searchParams).team);
  const [catalog, overview, t, format] = await Promise.all([
    billingCatalog(),
    creditsOverview(teamId),
    getTranslations("billing"),
    getFormatter(),
  ]);

  return (
    <div className="grid gap-8">
      <header className="max-w-2xl">
        <h1 className="w-fit bg-clip-text font-display text-4xl font-bold text-transparent [background-image:var(--credits-gradient)]">
          {t("creditsTitle")}
        </h1>
        <p className="mt-2 text-muted-foreground">{t("creditsSubtitle")}</p>
        <p className="mt-4 inline-flex rounded-pill bg-lavender px-4 py-1.5 text-sm font-semibold text-purple-deep">
          {t("balance", { count: format.number(overview.available, { maximumFractionDigits: 2 }) })}
        </p>
      </header>
      {canManage ? (
        <TopupPicker teamId={teamId} topups={catalog.topups} custom={catalog.customTopup} />
      ) : (
        <p className="text-muted-foreground">{t("managersOnly")}</p>
      )}
    </div>
  );
}
