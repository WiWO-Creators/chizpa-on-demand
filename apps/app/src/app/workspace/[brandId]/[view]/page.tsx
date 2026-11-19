import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { type WorkspaceView, workspaceViews } from "@chizpa/shared";

/**
 * Vista del workspace. Cada sección se implementa en su fase; mientras tanto
 * muestra un estado vacío con su nombre.
 */
export default async function WorkspaceViewPage({ params }: { params: Promise<{ brandId: string; view: string }> }) {
  const { view } = await params;
  if (!(workspaceViews as readonly string[]).includes(view)) notFound();
  const t = await getTranslations("shell");

  return (
    <div className="flex h-full min-h-80 flex-col items-center justify-center gap-2 p-10 text-center">
      <h1 className="font-display text-3xl font-bold">{t(`nav.${view as WorkspaceView}`)}</h1>
      <p className="text-muted-foreground">{t("workspaceSoon")}</p>
    </div>
  );
}
