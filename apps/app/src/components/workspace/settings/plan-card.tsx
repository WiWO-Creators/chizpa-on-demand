"use client";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { redirectToStripe } from "@/lib/stripe-redirect";
import type { SubscriptionResponse } from "./billing-types";
import { useBillingAction, useBillingError } from "./use-billing-action";

type Confirmable = "cancel" | "pause";

interface PlanCardProps {
  data: SubscriptionResponse | undefined;
  teamId: string;
  /** Solo el dueño gestiona el plan. */
  canManage: boolean;
}

/** Tarjeta del plan: estado, avisos y acciones de cambio, pausa, cancelación y portal. */
export function PlanCard({ data, teamId, canManage }: PlanCardProps) {
  const t = useTranslations("billing");
  const format = useFormatter();
  const billingError = useBillingError();
  const { run, busy } = useBillingAction(teamId);
  const [confirming, setConfirming] = useState<Confirmable | null>(null);
  const [opening, setOpening] = useState(false);
  const sub = data?.subscription;
  const enabled = canManage && data?.stripeConfigured !== false && !busy;
  const date = (value: string) => format.dateTime(new Date(value), { dateStyle: "medium" });

  async function openPortal() {
    setOpening(true);
    try {
      await redirectToStripe(`/api/teams/${teamId}/billing/portal`);
    } catch (error) {
      toast.error(billingError(error));
      setOpening(false);
    }
  }

  async function confirm() {
    if (!confirming) return;
    const done = await run(confirming);
    if (done !== undefined) {
      toast.success(t(confirming === "cancel" ? "cancelDone" : "pauseDone"));
      setConfirming(null);
    }
  }

  async function simple(action: "reactivate" | "resume" | "cancel-pending-change", message: string) {
    if ((await run(action)) !== undefined) toast.success(message);
  }

  return (
    <section className="grid gap-4 rounded-card border border-border p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">{t("planTitle")}</p>
          {sub ? (
            <>
              <p className="font-display text-xl font-bold">
                {sub.plan.name} <span className="text-sm font-semibold text-muted-foreground">· {t(`status.${sub.status}`)}</span>
              </p>
              {sub.cancelAt ? (
                <p className="text-sm text-muted-foreground">{t("cancelsOn", { date: date(sub.cancelAt) })}</p>
              ) : sub.currentPeriodEnd ? (
                <p className="text-sm text-muted-foreground">{t("renewsOn", { date: date(sub.currentPeriodEnd) })}</p>
              ) : null}
            </>
          ) : (
            <p className="font-semibold">{t("noPlan")}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`/billing/credits?team=${teamId}`}>{t("getCredits")}</Link>
          </Button>
          {sub && canManage ? (
            <>
              <Button asChild variant="outline" size="sm">
                <Link href={`/billing/upgrade?team=${teamId}`}>{t("changePlan")}</Link>
              </Button>
              <Button size="sm" disabled={opening || data?.stripeConfigured === false} onClick={openPortal}>
                {t("manage")}
              </Button>
            </>
          ) : (
            !sub && (
              <Button asChild size="sm">
                <Link href={`/billing/upgrade?team=${teamId}`}>{t("choosePlan")}</Link>
              </Button>
            )
          )}
        </div>
      </div>

      {data?.stripeConfigured === false && <p role="status" className="text-sm text-muted-foreground">{t("stripeUnavailable")}</p>}
      {sub?.status === "past_due" && <p role="alert" className="rounded-card bg-destructive/10 px-4 py-3 text-sm font-semibold">{t("pastDueNotice")}</p>}
      {sub?.pausedAt && <p role="status" className="rounded-card bg-muted px-4 py-3 text-sm font-semibold">{t("pausedNotice", { date: date(sub.pausedAt) })}</p>}
      {sub?.pending && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-muted px-4 py-3 text-sm">
          <span className="font-semibold">
            {t("pendingChange", {
              plan: sub.pending.plan.name,
              cadence: t(`cadences.${toCadence(sub.pending.cadence)}`),
              date: sub.currentPeriodEnd ? date(sub.currentPeriodEnd) : "",
            })}
          </span>
          {canManage && (
            <Button size="sm" variant="ghost" disabled={!enabled} onClick={() => simple("cancel-pending-change", t("pendingDiscarded"))}>
              {t("discardPending")}
            </Button>
          )}
        </div>
      )}

      {sub && canManage && sub.status !== "canceled" && (
        <div className="flex flex-wrap gap-2">
          {sub.cancelAt ? (
            <Button size="sm" variant="secondary" disabled={!enabled} onClick={() => simple("reactivate", t("reactivateDone"))}>
              {t("reactivate")}
            </Button>
          ) : (
            <Button size="sm" variant="ghost" disabled={!enabled} onClick={() => setConfirming("cancel")}>
              {t("cancelPlan")}
            </Button>
          )}
          {sub.pausedAt ? (
            <Button size="sm" variant="secondary" disabled={!enabled} onClick={() => simple("resume", t("resumeDone"))}>
              {t("resume")}
            </Button>
          ) : (
            !sub.cancelAt && (
              <Button size="sm" variant="ghost" disabled={!enabled} onClick={() => setConfirming("pause")}>
                {t("pausePlan")}
              </Button>
            )
          )}
        </div>
      )}

      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        {confirming && (
          <DialogContent title={t(`confirm.${confirming}.title`)} closeLabel={t("close")} className="w-[min(92vw,28rem)]">
            <p className="mt-3 text-sm text-muted-foreground">
              {t(`confirm.${confirming}.body`, { date: sub?.currentPeriodEnd ? date(sub.currentPeriodEnd) : "" })}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="ghost" size="sm">{t("keepPlan")}</Button>
              </DialogClose>
              <Button variant="destructive" size="sm" disabled={busy} onClick={confirm}>
                {t(`confirm.${confirming}.action`)}
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}

const CADENCES = ["month", "quarter", "semester", "year"] as const;

/** Cadencia reconocida; cualquier valor desconocido se muestra como mensual. */
function toCadence(value: string): (typeof CADENCES)[number] {
  return CADENCES.find((item) => item === value) ?? "month";
}
