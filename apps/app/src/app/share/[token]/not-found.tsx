import Link from "next/link";
import { getTranslations } from "next-intl/server";

/** Enlace revocado, inexistente o asset en la papelera. */
export default async function ShareNotFound() {
  const t = await getTranslations("share");
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-card px-6 text-center">
      <p className="font-wordmark text-2xl font-bold text-purple-deep">chizpa</p>
      <h1 className="font-display text-2xl font-bold">{t("notFoundTitle")}</h1>
      <p className="max-w-sm text-muted-foreground">{t("notFoundBody")}</p>
      <Link href="/signup" className="mt-2 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white hover:opacity-90">
        {t("cta")}
      </Link>
    </main>
  );
}
