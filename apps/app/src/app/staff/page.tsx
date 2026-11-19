import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { StaffPanel } from "@/components/staff/staff-panel";
import { requirePageSession } from "@/lib/session";
import { isStaffSession } from "@/lib/staff";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("staff"))("title") };
}

/** Panel interno de soporte. Para quien no es staff, la ruta no existe. */
export default async function StaffPage() {
  const session = await requirePageSession();
  if (!isStaffSession(session)) notFound();
  const t = await getTranslations("staff");
  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex max-w-5xl items-center px-6 pt-6">
        <Link href="/" className="inline-flex items-center gap-2 rounded-pill px-3 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted">
          <ArrowLeft size={16} aria-hidden />
          {t("back")}
        </Link>
      </header>
      <main className="mx-auto grid max-w-5xl gap-8 px-6 pt-6 pb-16">
        <header className="max-w-2xl">
          <h1 className="font-display text-4xl font-bold">{t("title")}</h1>
          <p className="mt-2 text-muted-foreground">{t("subtitle")}</p>
        </header>
        <StaffPanel />
      </main>
    </div>
  );
}
