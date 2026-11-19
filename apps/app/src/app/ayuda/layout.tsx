import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

/** Marco público del centro de ayuda: logo, acceso a la app y contacto. */
export default async function HelpLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [t, locale] = await Promise.all([getTranslations("help"), getLocale()]);
  return (
    <div className="flex min-h-dvh flex-col bg-card">
      <header className="flex h-16 items-center justify-between px-6">
        <Link
          href="/ayuda"
          className="font-display text-2xl font-bold text-purple-deep"
        >
          chizpa
        </Link>
        <Link
          href="/"
          className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
        >
          {t("cta")}
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 pb-12">
        {locale === "es" ? null : (
          <p className="text-sm text-muted-foreground">{t("languageNote")}</p>
        )}
        {children}
      </main>
      <footer className="px-6 py-4 text-center text-xs text-muted-foreground">
        {t("contact")}
      </footer>
    </div>
  );
}
