"use client";
import {
  Clapperboard,
  Copy,
  Drama,
  FileText,
  Film,
  Globe2,
  Image as ImageIcon,
  Languages,
  Layers,
  Lightbulb,
  Link2,
  Mail,
  PackageOpen,
  Pencil,
  Rotate3d,
  Sparkles,
  Subtitles,
  UserRound,
  Video,
  WandSparkles,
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

const ICONS: Record<string, LucideIcon> = {
  createImage: ImageIcon,
  createVideo: Video,
  aiUgc: UserRound,
  createBlog: FileText,
  createEmail: Mail,
  urlToImage: Link2,
  carousel: Layers,
  imageVariations: Copy,
  productShowcase: PackageOpen,
  angles: Rotate3d,
  cloneImage: Copy,
  conceptImage: Lightbulb,
  editImage: Pencil,
  translateImage: Languages,
  imageToVideo: Film,
  urlToVideo: Link2,
  translateVideo: Languages,
  urlToEmail: Link2,
  emailVariations: Copy,
  translateEmail: Languages,
  urlToBlog: Globe2,
  blogVariations: Copy,
  translateBlog: Languages,
  videoStudio: Clapperboard,
  addCaptions: Subtitles,
  talkingCharacters: Drama,
  createCharacter: WandSparkles,
};

const TILE_TONES: Record<ContentOption["tab"], string> = {
  image: "from-lavender to-pink-100 text-purple-deep",
  video: "from-ink to-purple-deep text-white",
  blog: "from-sky-50 to-lavender text-purple-deep",
  email: "from-emerald-50 to-sky-50 text-ink",
};

/** Disponibles primero; los «Pronto» al final, en el orden del catálogo. */
function sortedOptions(tab: ContentTab): ContentOption[] {
  const visible = CONTENT_OPTIONS.filter(
    (option) => tab === "all" || option.tab === tab,
  );
  return [
    ...visible.filter((option) => !option.soon),
    ...visible.filter((option) => option.soon),
  ];
}

/**
 * Catálogo de métodos de creación con pestañas por tipo de contenido.
 * @param onPick Recibe el método elegido.
 */
export function OptionMenu({
  onPick,
}: {
  onPick: (option: ContentOption) => void;
}) {
  const t = useTranslations("createContent");
  const [tab, setTab] = useState<ContentTab>("all");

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

      <div className="flex items-center gap-4 rounded-card p-5 text-white [background:var(--credits-gradient)]">
        <Sparkles size={28} strokeWidth={1.5} aria-hidden />
        <div>
          <p className="font-display text-xl font-bold">{t("bannerTitle")}</p>
          <p className="text-sm text-white/85">{t("bannerBody")}</p>
        </div>
      </div>

      <ul className="grid max-h-[55vh] grid-cols-1 gap-4 overflow-y-auto pr-1 sm:grid-cols-3">
        {sortedOptions(tab).map((option) => (
          <li key={option.id}>
            <OptionCard option={option} onPick={onPick} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Tarjeta de un método: miniatura con su tipo, título y descripción.
 * @param props Método y receptor.
 */
function OptionCard({
  option,
  onPick,
}: {
  option: ContentOption;
  onPick: (option: ContentOption) => void;
}) {
  const t = useTranslations("createContent");
  const Icon = ICONS[option.id] ?? Sparkles;
  return (
    <button
      type="button"
      disabled={option.soon}
      onClick={() => onPick(option)}
      className="group flex w-full cursor-pointer flex-col gap-2 rounded-card text-left disabled:cursor-not-allowed disabled:opacity-60"
    >
      <span
        className={cn(
          "relative grid aspect-[4/3] w-full place-items-center rounded-card bg-gradient-to-br transition-transform group-enabled:group-hover:scale-[1.02]",
          TILE_TONES[option.tab],
        )}
      >
        <Icon size={36} strokeWidth={1.5} aria-hidden />
        <span className="absolute bottom-2 left-2 rounded-pill bg-card/90 px-2 py-0.5 text-xs text-foreground">
          {t(`tabs.${option.tab}`)}
        </span>
        {option.soon && (
          <span className="absolute top-2 right-2 rounded-pill bg-ink/80 px-2 py-0.5 text-xs text-white">
            {t("soon")}
          </span>
        )}
      </span>
      <span className="font-medium">{t(`options.${option.id}.title`)}</span>
      <span className="text-sm text-muted-foreground">
        {t(`options.${option.id}.body`)}
      </span>
    </button>
  );
}
