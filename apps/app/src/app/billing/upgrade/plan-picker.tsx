"use client";
import { Check } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import type { PlanChangePreview } from "@/components/workspace/settings/billing-types";
import { useBillingAction, useBillingError } from "@/components/workspace/settings/use-billing-action";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { redirectToStripe } from "@/lib/stripe-redirect";

const CADENCES = ["month", "quarter", "semester", "year"] as const;
type Cadence = (typeof CADENCES)[number];

interface PlanPrice {
  cadence: string;
  amountMinor: number;
  currency: string;
  available: boolean;
}

interface Plan {
  code: string;
  name: string;
  monthlyCredits: number;
  dailyBonusCredits: number;
  maxBrands: number | null;
  maxMembers: number | null;
  maxParallelJobs: number;
  prices: PlanPrice[];
}

interface PlanPickerProps {
  teamId: string;
  plans: Plan[];
  cadenceMonths: Record<Cadence, number>;
  canManage: boolean;
  currentPlan: string | null;
  currentCadence: string | null;
  /** Con suscripción vigente el cambio se hace sobre ella (prorrateo) en vez de un Checkout nuevo. */
  subscribed: boolean;
  stripeConfigured: boolean;
}

interface PendingChange {
  plan: Plan;
  preview: PlanChangePreview;
}

/** Tarjetas de planes con selector de cadencia: Checkout sin suscripción, cambio con vista previa si ya existe. */
export function PlanPicker({ teamId, plans, cadenceMonths, canManage, currentPlan, currentCadence, subscribed, stripeConfigured }: PlanPickerProps) {
  const t = useTranslations("billing");
  const format = useFormatter();
  const router = useRouter();
  const billingError = useBillingError();
  const { run, busy: changing } = useBillingAction(teamId);
  const [cadence, setCadence] = useState<Cadence>(CADENCES.find((item) => item === currentCadence) ?? "month");
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const offered = CADENCES.filter((item) => plans.some((plan) => plan.prices.some((price) => price.cadence === item)));

  async function choose(plan: Plan) {
    setBusy(plan.code);
    try {
      if (!subscribed) {
        await redirectToStripe(`/api/teams/${teamId}/billing/checkout`, { plan: plan.code, cadence });
        return;
      }
      const preview = await apiFetch<PlanChangePreview>(`/api/teams/${teamId}/billing/preview-plan-change`, {
        method: "POST",
        json: { plan: plan.code, cadence },
      });
      setPending({ plan, preview });
      setBusy(null);
    } catch (error) {
      toast.error(billingError(error));
      setBusy(null);
    }
  }

  async function confirmChange() {
    if (!pending) return;
    const result = await run<{ kind: "upgrade" | "downgrade" }>("change-plan", { plan: pending.plan.code, cadence });
    if (!result) return;
    toast.success(t(result.kind === "upgrade" ? "upgradeDone" : "downgradeScheduled"));
    setPending(null);
    router.push(`/billing/credits?team=${teamId}`);
  }

  return (
    <div className="grid gap-6">
      {!stripeConfigured && <p role="status" className="text-muted-foreground">{t("stripeUnavailable")}</p>}
      <div role="radiogroup" aria-label={t("upgradeTitle")} className="inline-flex w-fit gap-1 rounded-pill bg-muted p-1">
        {offered.map((item) => (
          <button
            key={item}
            type="button"
            role="radio"
            aria-checked={cadence === item}
            onClick={() => setCadence(item)}
            className={cn(
              "rounded-pill px-4 py-1.5 text-sm font-semibold transition-colors",
              cadence === item ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`cadences.${item}`)}
          </button>
        ))}
      </div>
      <ul className="grid gap-4 md:grid-cols-3">
        {plans.map((plan) => (
          <PlanCard
            key={plan.code}
            plan={plan}
            cadence={cadence}
            months={cadenceMonths[cadence]}
            current={plan.code === currentPlan && cadence === currentCadence}
            subscribed={subscribed}
            disabled={!canManage || !stripeConfigured || busy !== null}
            onSubscribe={() => choose(plan)}
          />
        ))}
      </ul>
      <Dialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        {pending && (
          <DialogContent title={t("changeTitle", { plan: pending.plan.name })} closeLabel={t("close")} className="w-[min(92vw,28rem)]">
            <p className="mt-3 text-sm text-muted-foreground">
              {pending.preview.kind === "upgrade"
                ? t("changeUpgradeBody", {
                    amount: format.number(pending.preview.dueNowMinor / 100, { style: "currency", currency: pending.preview.currency.toUpperCase() }),
                  })
                : t("changeDowngradeBody", {
                    date: pending.preview.effectiveAt ? format.dateTime(new Date(pending.preview.effectiveAt), { dateStyle: "medium" }) : "",
                  })}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="ghost" size="sm">{t("keepPlan")}</Button>
              </DialogClose>
              <Button size="sm" disabled={changing} onClick={confirmChange}>
                {t("confirmChange")}
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

interface PlanCardProps {
  plan: Plan;
  cadence: Cadence;
  /** Meses que cubre la cadencia, para mostrar el precio mensual. */
  months: number;
  current: boolean;
  disabled: boolean;
  /** Con suscripción vigente el botón cambia de plan en vez de suscribir. */
  subscribed: boolean;
  onSubscribe: () => void;
}

/** Tarjeta de un plan para la cadencia elegida. */
function PlanCard({ plan, cadence, months, current, disabled, subscribed, onSubscribe }: PlanCardProps) {
  const t = useTranslations("billing");
  const format = useFormatter();
  const price = plan.prices.find((item) => item.cadence === cadence);
  const money = (minor: number) =>
    format.number(minor / 100, { style: "currency", currency: (price?.currency ?? "usd").toUpperCase(), maximumFractionDigits: 0 });
  const features = [
    t("monthlyCredits", { count: plan.monthlyCredits }),
    plan.dailyBonusCredits > 0 ? t("dailyBonus", { count: plan.dailyBonusCredits }) : null,
    plan.maxBrands === null ? t("brandsUnlimited") : t("brandsLimit", { count: plan.maxBrands }),
    plan.maxMembers === null ? t("membersUnlimited") : t("membersLimit", { count: plan.maxMembers }),
    t("parallel", { count: plan.maxParallelJobs }),
  ].filter((item): item is string => item !== null);

  return (
    <li className={cn("flex flex-col gap-5 rounded-card border bg-card p-6", current ? "border-primary" : "border-border")}>
      <div>
        <h2 className="font-display text-2xl font-bold">{plan.name}</h2>
        {price && (
          <>
            <p className="mt-2">
              <span className="font-display text-3xl font-bold">{money(price.amountMinor / months)}</span>
              <span className="text-muted-foreground">{t("perMonth")}</span>
            </p>
            {cadence !== "month" && <p className="text-sm text-muted-foreground">{t("billedTotal", { price: money(price.amountMinor) })}</p>}
          </>
        )}
      </div>
      <ul className="grid gap-2 text-sm">
        {features.map((feature) => (
          <li key={feature} className="flex items-start gap-2">
            <Check size={16} aria-hidden className="mt-0.5 shrink-0 text-primary" />
            {feature}
          </li>
        ))}
      </ul>
      <Button className="mt-auto" variant={current ? "outline" : "primary"} disabled={current || disabled || !price?.available} onClick={onSubscribe}>
        {current ? t("currentPlan") : price?.available ? t(subscribed ? "switchTo" : "subscribe") : t("unavailable")}
      </Button>
    </li>
  );
}
