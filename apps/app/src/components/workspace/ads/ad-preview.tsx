"use client";
import type { AdCopy } from "@chizpa/shared";
import { ImageOff, Link2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { AssetView } from "@/lib/assets";
import { cn } from "@/lib/cn";

export const PREVIEW_FORMATS = ["facebook", "instagram", "story"] as const;
type PreviewFormat = (typeof PREVIEW_FORMATS)[number];

/**
 * Imagen o video del creativo; marcador si aún no hay archivo.
 * @param props Asset y clases del contenedor.
 */
function CreativeMedia({ asset, className }: { asset: AssetView | undefined; className: string }) {
  const src = asset?.url ?? asset?.thumbUrl;
  if (!src)
    return (
      <div className={cn("flex items-center justify-center bg-muted text-muted-foreground", className)}>
        <ImageOff size={28} aria-hidden />
      </div>
    );
  if (asset?.type === "video") return <video src={src} poster={asset.thumbUrl} muted loop autoPlay playsInline className={cn("object-cover", className)} />;
  return <img src={src} alt={asset?.title ?? ""} className={cn("object-cover", className)} />;
}

/**
 * Vista previa aproximada del anuncio en el feed de Facebook/Instagram o en Stories.
 * @param props Marca, creativo y texto del anuncio.
 */
export function AdPreview({ brandName, asset, copy }: { brandName: string; asset: AssetView | undefined; copy: AdCopy | undefined }) {
  const t = useTranslations("ads.wizard.preview");
  const [format, setFormat] = useState<PreviewFormat>("facebook");
  const cta = copy ? t(`cta.${copy.callToAction}`) : t("cta.LEARN_MORE");
  const domain = copy?.url ? copy.url.replace(/^https?:\/\//, "").split("/")[0] : "";
  const avatar = (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
      {brandName.slice(0, 1).toUpperCase()}
    </span>
  );
  return (
    <div className="flex h-full min-h-[32rem] flex-col items-center justify-between gap-4">
      {format === "story" ? (
        <div className="relative aspect-[9/16] w-full max-w-xs overflow-hidden rounded-2xl bg-ink shadow-xl">
          <CreativeMedia asset={asset} className="absolute inset-0 size-full" />
          <div className="absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-ink/60 to-transparent p-3 text-sm font-semibold text-white">
            {avatar}
            {brandName}
          </div>
          <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 bg-gradient-to-t from-ink/70 to-transparent p-4 text-center text-white">
            <p className="line-clamp-3 text-sm">{copy?.primaryText || t("placeholderText")}</p>
            <span className="flex items-center gap-1.5 rounded-pill bg-white px-4 py-2 text-sm font-semibold text-ink">
              <Link2 size={14} aria-hidden />
              {cta}
            </span>
          </div>
        </div>
      ) : (
        <article className="w-full max-w-sm overflow-hidden rounded-2xl bg-card shadow-xl">
          <header className="flex items-center gap-2 p-3">
            {avatar}
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{brandName}</p>
              <p className="text-xs text-muted-foreground">{t("sponsored")}</p>
            </div>
          </header>
          {format === "facebook" ? <p className="line-clamp-4 px-3 pb-3 text-sm whitespace-pre-line">{copy?.primaryText || t("placeholderText")}</p> : null}
          <CreativeMedia asset={asset} className="aspect-square w-full" />
          <footer className="flex items-center justify-between gap-3 bg-muted/60 p-3">
            <div className="min-w-0">
              {domain ? <p className="truncate text-xs text-muted-foreground uppercase">{domain}</p> : null}
              <p className="truncate text-sm font-semibold">{copy?.headline || t("placeholderHeadline")}</p>
            </div>
            <span className="shrink-0 rounded-md bg-border px-3 py-1.5 text-xs font-semibold">{cta}</span>
          </footer>
          {format === "instagram" ? (
            <p className="line-clamp-3 p-3 text-sm">
              <strong className="font-semibold">{brandName}</strong> {copy?.primaryText || t("placeholderText")}
            </p>
          ) : null}
        </article>
      )}
      <div role="radiogroup" aria-label={t("formatLabel")} className="flex gap-1 rounded-pill bg-card p-1 shadow-sm">
        {PREVIEW_FORMATS.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={format === value}
            onClick={() => setFormat(value)}
            className={cn(
              "cursor-pointer rounded-pill px-3 py-1.5 text-sm transition-colors",
              format === value ? "bg-muted font-semibold" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`formats.${value}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
