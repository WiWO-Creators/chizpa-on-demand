"use client";
import {
  missingProductImages,
  type ProductQuality,
  productQuality,
} from "@chizpa/shared";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";

const QUALITY_STYLES: Record<ProductQuality, string> = {
  bad: "bg-destructive/10 text-destructive",
  good: "bg-amber-500/10 text-amber-700",
  perfect: "bg-success/10 text-success",
};

interface QualityProps {
  title: string;
  imageCount: number;
  className?: string;
}

/**
 * Píldora corta con la calidad del producto, para listas y grillas.
 * @param props Nombre, cantidad de imágenes y clases extra.
 */
export function ProductQualityBadge({
  title,
  imageCount,
  className,
}: QualityProps) {
  const t = useTranslations("products.quality");
  const quality = productQuality({ title, imageCount });
  return (
    <span
      className={cn(
        "rounded-pill px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap",
        QUALITY_STYLES[quality],
        className,
      )}
    >
      {t(`label.${quality}`)}
    </span>
  );
}

/**
 * Aviso del editor: qué le falta al producto para terminarse o para llegar a
 * calidad perfecta, o que ya está listo.
 * @param props Nombre y cantidad de imágenes del borrador.
 */
export function ProductQualityHint({ title, imageCount }: QualityProps) {
  const t = useTranslations("products.quality");
  const quality = productQuality({ title, imageCount });
  if (quality === "bad") return null;
  return (
    <p
      role="status"
      className={cn(
        "rounded-xl px-3 py-2 text-sm font-medium",
        QUALITY_STYLES[quality],
      )}
    >
      {quality === "perfect"
        ? t("perfect")
        : t("addImages", { count: missingProductImages(imageCount) })}
    </p>
  );
}
