"use client";
import { Copy, ImageOff, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/ui/side-panel";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import type { CompetitorAdView } from "@/lib/competitors";
import { useChat } from "../chat/chat-context";
import { CompetitorAvatar } from "./competitors-panel";
import { useCloneAd } from "./use-competitors";

/**
 * «Activo hace N días» (o «Activo ahora» si empezó hoy o no se sabe).
 * @param props Días activos.
 */
function RunningFor({ days }: { days: number | null }) {
  const t = useTranslations("competitors.ads");
  return <>{days ? t("runningDays", { days }) : t("runningNow")}</>;
}

/**
 * Vista previa del creativo o el aviso de que no hay.
 * @param props Anuncio y clases del contenedor.
 */
function Creative({
  ad,
  className,
}: {
  ad: CompetitorAdView;
  className: string;
}) {
  const t = useTranslations("competitors.ads");
  if (!ad.previewUrl) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1 bg-muted text-xs text-muted-foreground ${className}`}
      >
        <ImageOff size={18} aria-hidden />
        {t("noPreview")}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- URL firmada del bucket.
    <img
      src={ad.previewUrl}
      alt={t("creativeAlt", { name: ad.competitorName })}
      className={`object-cover ${className}`}
    />
  );
}

/**
 * Tarjeta de un anuncio en la galería.
 * @param props Anuncio y apertura del panel de clonado.
 */
export function CompetitorAdCard({
  ad,
  onOpen,
}: {
  ad: CompetitorAdView;
  onOpen: () => void;
}) {
  const t = useTranslations("competitors.ads");
  return (
    <article className="flex w-44 shrink-0 snap-start flex-col gap-2 border-r border-border pr-4 last:border-r-0">
      <header className="flex items-center gap-2">
        <CompetitorAvatar
          name={ad.competitorName}
          imageUrl={ad.competitorImageUrl}
          size={28}
        />
        <span className="min-w-0 text-xs leading-tight">
          <span className="block truncate font-semibold">
            {ad.pageName ?? ad.competitorName}
          </span>
          <span className="text-muted-foreground">
            <RunningFor days={ad.runningDays} />
          </span>
        </span>
      </header>
      <button
        type="button"
        onClick={onOpen}
        aria-label={t("cloneAria", { name: ad.competitorName })}
        className="group relative cursor-pointer overflow-hidden rounded-xl"
      >
        <Creative
          ad={ad}
          className="aspect-square w-full transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none"
        />
        <span className="absolute inset-x-2 bottom-2 flex items-center justify-center gap-1 rounded-pill bg-card/95 py-1.5 text-xs font-semibold opacity-0 shadow transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          <Copy size={12} aria-hidden />
          {t("clone")}
        </span>
      </button>
      <div className="flex items-start gap-2 text-xs">
        <p className="min-w-0 flex-1">
          <span className="line-clamp-1 font-semibold">
            {ad.headline ?? t("noHeadline")}
          </span>
          <span className="line-clamp-2 text-muted-foreground">
            {ad.body ?? t("noPrimaryText")}
          </span>
        </p>
        {ad.ctaText ? (
          <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-[0.7rem] font-semibold">
            {ad.ctaText}
          </span>
        ) : null}
      </div>
    </article>
  );
}

/**
 * Panel para clonar un anuncio: muestra sus textos y copia el visual al
 * chat para pedir una versión propia.
 * @param props Marca, anuncio abierto y cierre.
 */
export function ClonePanel({
  brandId,
  ad,
  onClose,
}: {
  brandId: string;
  ad: CompetitorAdView | null;
  onClose: () => void;
}) {
  const t = useTranslations("competitors.ads");
  const errorMessage = useErrorMessage();
  const chat = useChat();
  const clone = useCloneAd(brandId);

  async function cloneVisual() {
    if (!ad) return;
    try {
      const { assetId } = await clone.mutateAsync(ad.id);
      chat.send(t("cloneInChat", { name: ad.competitorName }), {
        attachments: [{ kind: "asset", id: assetId }],
      });
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  const fields = ad
    ? ([
        ["primaryText", ad.body],
        ["headline", ad.headline],
        ["cta", ad.ctaText],
      ] as const)
    : [];

  return (
    <SidePanel
      open={ad !== null}
      onOpenChange={(open) => !open && onClose()}
      title={ad?.competitorName ?? ""}
      backLabel={t("back")}
      aside={
        ad ? (
          <Creative
            ad={ad}
            className="mx-auto max-h-[70vh] w-full max-w-xl rounded-card"
          />
        ) : null
      }
    >
      {ad ? (
        <>
          <p className="text-sm text-muted-foreground">
            <RunningFor days={ad.runningDays} />
          </p>
          <dl className="flex flex-col gap-4">
            {fields.map(([key, value]) => (
              <div key={key}>
                <dt className="text-xs font-semibold text-muted-foreground uppercase">
                  {t(`fields.${key}`)}
                </dt>
                <dd className="mt-1 text-sm whitespace-pre-line">
                  {value ?? t("notAvailable")}
                </dd>
              </div>
            ))}
          </dl>
          <Button
            variant="gradient"
            disabled={!ad.previewUrl || clone.isPending}
            aria-busy={clone.isPending}
            onClick={cloneVisual}
          >
            {clone.isPending ? (
              <Loader2 size={16} aria-hidden className="animate-spin" />
            ) : (
              <Copy size={16} aria-hidden />
            )}
            {t("cloneVisual")}
          </Button>
          {!ad.previewUrl ? (
            <p className="text-xs text-muted-foreground">
              {t("noPreviewAvailable")}
            </p>
          ) : null}
        </>
      ) : null}
    </SidePanel>
  );
}
