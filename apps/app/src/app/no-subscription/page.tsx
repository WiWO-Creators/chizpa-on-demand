import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { StatusScreen } from "@/components/status-screen";
import { Button } from "@/components/ui/button";
import type { AccessState } from "@/lib/billing/access-state";
import { subscriptionOverview, teamAccessState } from "@/lib/billing/queries";
import { billingTeam } from "@/lib/billing/team";
import { requirePageSession } from "@/lib/session";
import { HELP_URL } from "@/lib/support";
import { ReactivateButton } from "./reactivate-button";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("noSubscription"))("meta") };
}

/** Estados con copy propio; cualquier otro (sin plan) usa `none`. */
const COPY_STATES = ["canceled", "paused", "past_due"] as const;
type CopyState = (typeof COPY_STATES)[number] | "none";

/** Clave de copy para el estado de acceso. */
const copyState = (status: AccessState["status"]): CopyState => COPY_STATES.find((item) => item === status) ?? "none";

/**
 * Pantalla de acceso de solo lectura: plan cancelado, en pausa, con pago
 * vencido o inexistente. Solo el dueño del equipo puede cobrar; el resto ve
 * a quién avisar. Con acceso completo no hay nada que mostrar: va al inicio.
 */
export default async function NoSubscriptionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePageSession();
  const params = await searchParams;
  const { teamId, canManage } = await billingTeam(session, params.team);
  const [access, overview, t, format] = await Promise.all([teamAccessState(teamId), subscriptionOverview(teamId), getTranslations("noSubscription"), getFormatter()]);
  if (access.level === "full") redirect("/");

  const state = copyState(access.status);
  const previous = overview.subscription;
  const date = access.endsAt ? format.dateTime(access.endsAt, { dateStyle: "long" }) : null;
  const dateNote = date ? (state === "past_due" ? t("graceEndedOn", { date }) : t("endedOn", { date })) : null;
  const plansHref = `/billing/upgrade?team=${teamId}`;

  return (
    <StatusScreen
      pose="lean"
      alt={t("alt")}
      kicker={t("kicker")}
      title={t(`states.${state}.title`)}
      body={
        <>
          <p>{t(`states.${state}.body`)}</p>
          {dateNote ? <p className="mt-2 font-semibold">{dateNote}</p> : null}
          {canManage ? null : <p className="mt-2 font-semibold">{t("ownerOnly")}</p>}
        </>
      }
    >
      {canManage ? <OwnerActions teamId={teamId} state={state} previous={previous} plansHref={plansHref} /> : null}
      <Button asChild size="lg" variant="outline">
        <a href={HELP_URL}>{t("cta.help")}</a>
      </Button>
    </StatusScreen>
  );
}

interface OwnerActionsProps {
  teamId: string;
  state: CopyState;
  previous: { plan: { code: string }; cadence: string } | null;
  plansHref: string;
}

/** Acciones de cobro según el estado: portal para pausa o impago; checkout o planes para un plan terminado. */
async function OwnerActions({ teamId, state, previous, plansHref }: OwnerActionsProps) {
  const t = await getTranslations("noSubscription.cta");
  if (state === "paused" || state === "past_due") {
    return <ReactivateButton teamId={teamId} action="portal" label={state === "paused" ? t("resume") : t("payment")} />;
  }
  if (!previous) {
    return (
      <Button asChild size="lg" className="shadow-solid">
        <Link href={plansHref}>{t("plans")}</Link>
      </Button>
    );
  }
  return (
    <>
      <ReactivateButton teamId={teamId} action="checkout" checkout={{ plan: previous.plan.code, cadence: previous.cadence }} label={t("reactivate")} />
      <Button asChild size="lg" variant="outline">
        <Link href={plansHref}>{t("changePlan")}</Link>
      </Button>
    </>
  );
}
