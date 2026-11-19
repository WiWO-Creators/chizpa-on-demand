import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { BrandAvatar } from "@/components/brand-avatar";
import { listBrands } from "@/lib/brands";
import { teamQuotas } from "@/lib/quotas";
import { activeTeamId, requirePageSession } from "@/lib/session";
import { NewBrandCard } from "./new-brand-card";
import { SignOutButton } from "./sign-out-button";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("brands"))("metaTitle") };
}

/** Selector de marcas del equipo activo. */
export default async function BrandsPage() {
  const session = await requirePageSession();
  const teamId = await activeTeamId(session);
  const [brands, quotas, t] = await Promise.all([listBrands(teamId), teamQuotas(teamId), getTranslations("brands")]);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-10">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="bg-clip-text font-display text-4xl font-bold text-transparent [background-image:var(--credits-gradient)]">
            {t("title")}
          </h1>
          <p className="mt-2 text-muted-foreground">{t("subtitle")}</p>
        </div>
        <SignOutButton />
      </header>

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {brands.map((brand) => (
          <li key={brand.id}>
            <Link
              href={brand.onboardingStep === "done" ? `/workspace/${brand.id}/socials` : `/onboarding/${brand.id}/${brand.onboardingStep}`}
              className="flex items-center gap-3 rounded-card border border-border bg-card p-4 transition-colors hover:border-primary"
            >
              <BrandAvatar name={brand.name} color={brand.iconColor} />
              <span className="min-w-0">
                <span className="block truncate font-semibold">{brand.name}</span>
                {brand.websiteUrl ? (
                  <span className="block truncate text-xs text-muted-foreground">{brand.websiteUrl.replace(/^https?:\/\//, "")}</span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
        <li>
          <NewBrandCard quota={quotas.brands} />
        </li>
      </ul>
    </main>
  );
}
