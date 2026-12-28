import { PartyPopper } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { requirePageSession } from "@/lib/session";

/**
 * Regreso desde Stripe Checkout. Los créditos los acredita el webhook, no
 * esta página: solo confirma y devuelve al workspace.
 */
export default async function BillingSuccessPage() {
  await requirePageSession();
  const t = await getTranslations("billing");
  return (
    <section className="mx-auto grid max-w-md justify-items-center gap-4 pt-16 text-center">
      <PartyPopper size={40} aria-hidden className="text-orange" />
      <h1 className="font-display text-3xl font-bold">{t("successTitle")}</h1>
      <p className="text-muted-foreground">{t("successBody")}</p>
      <Button asChild size="lg">
        <Link href="/">{t("successCta")}</Link>
      </Button>
    </section>
  );
}
