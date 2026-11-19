import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { type WorkspaceView, workspaceViews } from "@chizpa/shared";
import { AdsView } from "@/components/workspace/ads/ads-view";
import { BrandDnaPage } from "@/components/workspace/brand/brand-dna-view";
import { ProductsPage } from "@/components/workspace/brand/products-view";
import { CompetitorsPage } from "@/components/workspace/competitors/competitors-view";
import { IntegrationsView } from "@/components/workspace/integrations/integrations-view";
import { LibraryView } from "@/components/workspace/library/library-view";
import { ScheduledTasksView } from "@/components/workspace/scheduled-tasks/scheduled-tasks-view";
import { SeoView } from "@/components/workspace/seo/seo-view";
import { SocialsView } from "@/components/workspace/socials/socials-view";
import { brandDnaView } from "@/lib/brand-dna";

/**
 * Vista del workspace. El layout ya validó el acceso a la marca. Las
 * secciones aún no implementadas muestran un estado vacío con su nombre.
 */
export default async function WorkspaceViewPage({
  params,
}: {
  params: Promise<{ brandId: string; view: string }>;
}) {
  const { brandId, view } = await params;
  if (!(workspaceViews as readonly string[]).includes(view)) notFound();
  if (view === "library") {
    return (
      <Suspense>
        <LibraryView />
      </Suspense>
    );
  }
  const clientViews: Partial<Record<WorkspaceView, React.ReactNode>> = {
    socials: <SocialsView />,
    ads: <AdsView />,
    seo: <SeoView />,
    integrations: <IntegrationsView />,
    "scheduled-tasks": <ScheduledTasksView />,
  };
  const clientView = clientViews[view as WorkspaceView];
  if (clientView) return <Suspense>{clientView}</Suspense>;
  if (view === "brand-dna")
    return <BrandDnaPage initial={await brandDnaView(brandId)} />;
  if (view === "products-and-services")
    return <ProductsPage brandId={brandId} />;
  if (view === "competitors") return <CompetitorsPage brandId={brandId} />;
  const t = await getTranslations("shell");

  return (
    <div className="flex h-full min-h-80 flex-col items-center justify-center gap-2 p-10 text-center">
      <h1 className="font-display text-3xl font-bold">
        {t(`nav.${view as WorkspaceView}`)}
      </h1>
      <p className="text-muted-foreground">{t("workspaceSoon")}</p>
    </div>
  );
}
