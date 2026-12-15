"use client";
import { Coins } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { redirectToStripe } from "@/lib/stripe-redirect";

interface Topup {
  id: string;
  credits: number;
  amountMinor: number;
  currency: string;
}

interface TopupPickerProps {
  teamId: string;
  topups: Topup[];
  custom: { minUsd: number; maxUsd: number; stepUsd: number; creditsPerUsd: number };
}

/** Paquetes de créditos y slider de monto libre que abren Stripe Checkout. */
export function TopupPicker({ teamId, topups, custom }: TopupPickerProps) {
  const t = useTranslations("billing");
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState<string | null>(null);
  const [amountUsd, setAmountUsd] = useState(Math.min(custom.minUsd * 2, custom.maxUsd));
  const money = (amount: number, currency = "usd") =>
    format.number(amount, { style: "currency", currency: currency.toUpperCase(), maximumFractionDigits: 0 });

  async function buy(key: string, body: unknown) {
    setBusy(key);
    try {
      await redirectToStripe(`/api/teams/${teamId}/billing/topup`, body);
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-6">
      <ul className="grid gap-4 sm:grid-cols-3">
        {topups.map((topup) => (
          <li key={topup.id} className="flex flex-col gap-4 rounded-card border border-border bg-card p-6">
            <Coins size={22} aria-hidden className="text-orange" />
            <div>
              <p className="font-display text-2xl font-bold">{t("packCredits", { count: topup.credits })}</p>
              <p className="text-muted-foreground">{money(topup.amountMinor / 100, topup.currency)}</p>
            </div>
            <Button className="mt-auto" disabled={busy !== null} onClick={() => buy(topup.id, { productId: topup.id })}>
              {t("buy")}
            </Button>
          </li>
        ))}
      </ul>
      <section className="grid gap-4 rounded-card border border-border bg-card p-6 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="grid gap-3">
          <h2 className="font-display text-xl font-bold">{t("customTitle")}</h2>
          <label htmlFor="custom-topup" className="text-sm text-muted-foreground">
            {t("customLabel")}
          </label>
          <input
            id="custom-topup"
            type="range"
            min={custom.minUsd}
            max={custom.maxUsd}
            step={custom.stepUsd}
            value={amountUsd}
            onChange={(event) => setAmountUsd(Number(event.target.value))}
            className="w-full accent-primary"
          />
          <p className="font-semibold" aria-live="polite">
            {t("customSummary", { credits: amountUsd * custom.creditsPerUsd, price: money(amountUsd) })}
          </p>
        </div>
        <Button variant="gradient" disabled={busy !== null} onClick={() => buy("custom", { amountUsd })}>
          {t("buy")}
        </Button>
      </section>
    </div>
  );
}
