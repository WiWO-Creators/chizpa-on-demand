import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { StatusScreen } from "@/components/status-screen";
import { Button } from "@/components/ui/button";

/** 404 global: ruta inexistente o recurso al que no se tiene acceso. */
export default async function NotFound() {
  const t = await getTranslations("statusPages");
  return (
    <StatusScreen pose="point" alt={t("notFound.alt")} kicker={t("notFound.kicker")} title={t("notFound.title")} body={t("notFound.body")}>
      <Button asChild size="lg" className="shadow-solid">
        <Link href="/">{t("home")}</Link>
      </Button>
    </StatusScreen>
  );
}
