"use client";
import {
  captionLength,
  SOCIAL_PLATFORM_LIMITS,
  type SocialPlatform,
} from "@chizpa/shared";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";

/**
 * Indica si el caption cabe en todas las redes.
 * @param caption Caption.
 * @param platforms Redes destino.
 */
export const captionFits = (
  caption: string,
  platforms: readonly SocialPlatform[],
) =>
  platforms.every(
    (platform) =>
      captionLength(caption, platform) <=
      SOCIAL_PLATFORM_LIMITS[platform].captionLimit,
  );

/**
 * Contador del caption contra el límite más estricto de las redes elegidas,
 * contando como lo hace cada red (X pondera enlaces y emoji).
 * @param props Caption, redes y clase extra.
 */
export function CaptionCounter({
  caption,
  platforms,
  className,
}: {
  caption: string;
  platforms: readonly SocialPlatform[];
  className?: string;
}) {
  const t = useTranslations("socials");
  const tight = platforms
    .map((platform) => ({
      platform,
      count: captionLength(caption, platform),
      max: SOCIAL_PLATFORM_LIMITS[platform].captionLimit,
    }))
    .sort((a, b) => b.count / b.max - a.count / a.max)[0];
  if (!tight) return null;
  const over = tight.count > tight.max;
  return (
    <span
      aria-live="polite"
      className={cn(
        "text-xs tabular-nums",
        over ? "font-semibold text-destructive" : "text-muted-foreground",
        className,
      )}
    >
      {over
        ? t("captionTooLong", {
            count: tight.count,
            max: tight.max,
            name: t(`platforms.${tight.platform}`),
          })
        : t("charactersCount", { count: tight.count, max: tight.max })}
    </span>
  );
}
