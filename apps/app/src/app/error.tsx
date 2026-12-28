"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { StatusScreen } from "@/components/status-screen";
import { Button } from "@/components/ui/button";
import { reportClientError, type ReportableError } from "@/lib/report-client-error";

/** Límite de error de las rutas: ofrece reintentar y deja el error en observabilidad. */
export default function ErrorPage({ error, reset }: { error: ReportableError; reset: () => void }) {
  const t = useTranslations("statusPages");
  useEffect(() => reportClientError(error), [error]);

  return (
    <StatusScreen
      pose="meditate"
      alt={t("error.alt")}
      kicker={t("error.kicker")}
      title={t("error.title")}
      body={t("error.body")}
      note={
        error.digest ? (
          <p>
            {t("error.reference")}: <code className="rounded-md bg-lavender px-2 py-0.5 font-mono text-purple-deep">{error.digest}</code>
          </p>
        ) : null
      }
    >
      <Button size="lg" className="shadow-solid" onClick={reset}>
        {t("error.retry")}
      </Button>
      <Button asChild size="lg" variant="outline">
        <Link href="/">{t("home")}</Link>
      </Button>
    </StatusScreen>
  );
}
