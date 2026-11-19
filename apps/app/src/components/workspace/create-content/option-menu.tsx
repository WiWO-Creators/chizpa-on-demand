"use client";
import {
  Copy,
  FileText,
  Image as ImageIcon,
  Mail,
  Video,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { cn } from "@/lib/cn";
import {
  CONTENT_OPTIONS,
  CONTENT_TABS,
  type ContentOption,
  type ContentTab,
} from "@/lib/create-content";

const ICONS: Record<ContentOption["id"], LucideIcon> = {
  image: ImageIcon,
  video: Video,
  variations: Copy,
  blog: FileText,
  email: Mail,
};

const TILE_TONES: Record<ContentOption["id"], string> = {
  image: "from-lavender to-pink-100 text-purple-deep",
  video: "from-ink to-purple-deep text-white",
  variations: "from-amber-50 to-lavender text-purple-deep",
  blog: "from-sky-50 to-lavender text-purple-deep",
  email: "from-emerald-50 to-sky-50 text-ink",
};

/**
 * Menú de tipos de contenido con pestañas de filtro.
 * @param onPick Recibe la opción elegida.
 */
export function OptionMenu({
  onPick,
}: {
  onPick: (option: ContentOption) => void;
}) {
  const t = useTranslations("createContent");
  const [tab, setTab] = useState<ContentTab>("all");
  const visible = CONTENT_OPTIONS.filter(
    (option) => tab === "all" || option.tab === tab,
  );

  return (
    <div className="mt-4 flex flex-col gap-5">
      <div
        role="tablist"
        aria-label={t("tabsLabel")}
        className="flex w-fit gap-1 self-end rounded-pill bg-muted p-1"
      >
        {CONTENT_TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "cursor-pointer rounded-pill px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground",
              tab === id && "bg-card text-foreground shadow-sm",
            )}
          >
            {t(`tabs.${id}`)}
          </button>
        ))}
      </div>

      <div className="rounded-card p-5 text-white [background:var(--credits-gradient)]">
        <p className="font-display text-xl font-bold">{t("bannerTitle")}</p>
        <p className="text-sm text-white/85">{t("bannerBody")}</p>
      </div>

      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {visible.map((option) => {
          const Icon = ICONS[option.id];
          return (
            <li key={option.id}>
              <button
                type="button"
                disabled={option.soon}
                onClick={() => onPick(option)}
                className="group flex w-full cursor-pointer flex-col gap-2 rounded-card text-left disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span
                  className={cn(
                    "relative grid aspect-[4/3] w-full place-items-center rounded-card bg-gradient-to-br transition-transform group-enabled:group-hover:scale-[1.02]",
                    TILE_TONES[option.id],
                  )}
                >
                  <Icon size={36} strokeWidth={1.5} aria-hidden />
                  <span className="absolute bottom-2 left-2 rounded-pill bg-card/90 px-2 py-0.5 text-xs text-foreground">
                    {option.soon ? t("soon") : t(`tabs.${option.tab}`)}
                  </span>
                </span>
                <span className="font-medium">
                  {t(`options.${option.id}.title`)}
                </span>
                <span className="text-sm text-muted-foreground">
                  {t(`options.${option.id}.body`)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
