import { Lock, Plus } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { Quota } from "@/lib/quotas";

/** Tarjeta "Nueva marca": abre el onboarding o, sin cupo, el upgrade. */
export async function NewBrandCard({ quota }: { quota: Quota }) {
  const t = await getTranslations("brands");
  const allowed = quota.allowed;
  return (
    <Link
      href={allowed ? "/onboarding/new/website-url" : "/billing/upgrade?reason=brands"}
      className="flex h-full items-center gap-3 rounded-card border border-dashed border-border p-4 text-muted-foreground transition-colors hover:border-primary hover:text-primary"
    >
      <span className="flex size-10 items-center justify-center rounded-full border border-border bg-card">
        {allowed ? <Plus size={18} aria-hidden /> : <Lock size={16} aria-hidden />}
      </span>
      <span className="min-w-0">
        <span className="block font-semibold">{t("newBrand")}</span>
        {allowed ? null : (
          <span className="block text-xs">{t("quotaReached", { limit: quota.limit, plan: quota.planName })}</span>
        )}
      </span>
    </Link>
  );
}
