"use client";
import { Check } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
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
}

/** Tarjetas de planes con selector de cadencia que abren Stripe Checkout. */
export function PlanPicker({ teamId, plans, cadenceMonths, canManage, currentPlan, currentCadence }: PlanPickerProps) {
  const t = useTranslations("billing");
  const errorMessage = useErrorMessage();
  const [cadence, setCadence] = useState<Cadence>(CADENCES.find((item) => item === currentCadence) ?? "month");
  const [busy, setBusy] = useState<string | null>(null);
  const offered = CADENCES.filter((item) => plans.some((plan) => plan.prices.some((price) => price.cadence === item)));

  async function subscribe(plan: string) {
    setBusy(plan);
    try {
      await redirectToStripe(`/api/teams/${teamId}/billing/checkout`, { plan, cadence });
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-6">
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
            disabled={!canManage || busy !== null}
            onSubscribe={() => subscribe(plan.code)}
          />
        ))}
      </ul>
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
  onSubscribe: () => void;
}

/** Tarjeta de un plan para la cadencia elegida. */
function PlanCard({ plan, cadence, months, current, disabled, onSubscribe }: PlanCardProps) {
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
        {current ? t("currentPlan") : price?.available ? t("subscribe") : t("unavailable")}
      </Button>
    </li>
  );
}
