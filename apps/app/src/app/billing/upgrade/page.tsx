import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { billingCatalog, subscriptionOverview } from "@/lib/billing/queries";
import { billingTeam } from "@/lib/billing/team";
import { requirePageSession } from "@/lib/session";
import { PlanPicker } from "./plan-picker";

const REASONS = ["brands", "members", "credits"] as const;
type Reason = (typeof REASONS)[number];

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("billing"))("metaUpgrade") };
}

/** Planes con selector de cadencia; `?reason=` explica por qué se llegó aquí. */
export default async function UpgradePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePageSession();
  const params = await searchParams;
  const { teamId, canManage } = await billingTeam(session, params.team);
  const [catalog, overview, t] = await Promise.all([billingCatalog(), subscriptionOverview(teamId), getTranslations("billing")]);
  const reason = REASONS.find((item): item is Reason => item === params.reason);

  return (
    <div className="grid gap-8">
      <header className="max-w-2xl">
        <h1 className="font-display text-4xl font-bold">{t("upgradeTitle")}</h1>
        <p className="mt-2 text-muted-foreground">{t("upgradeSubtitle")}</p>
      </header>
      {reason && (
        <p role="status" className="rounded-card border border-orange/40 bg-orange/10 px-5 py-3 font-semibold">
          {t(`reasons.${reason}`)}
        </p>
      )}
      {!canManage && <p className="text-muted-foreground">{t("managersOnly")}</p>}
      <PlanPicker
        teamId={teamId}
        plans={catalog.plans}
        cadenceMonths={catalog.cadenceMonths}
        canManage={canManage}
        currentPlan={overview.subscription?.plan.code ?? null}
        currentCadence={overview.subscription?.cadence ?? null}
        subscribed={overview.subscription !== null && overview.subscription.status !== "canceled"}
        stripeConfigured={overview.stripeConfigured}
      />
    </div>
  );
}
