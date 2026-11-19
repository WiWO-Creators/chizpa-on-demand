import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

/** Marco de las páginas de cobro: volver al workspace y contenido centrado. */
export default async function BillingLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations("billing");
  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex max-w-5xl items-center px-6 pt-6">
        <Link href="/" className="inline-flex items-center gap-2 rounded-pill px-3 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted">
          <ArrowLeft size={16} aria-hidden />
          {t("back")}
        </Link>
      </header>
      <main className="mx-auto max-w-5xl px-6 pt-6 pb-16">{children}</main>
    </div>
  );
}
