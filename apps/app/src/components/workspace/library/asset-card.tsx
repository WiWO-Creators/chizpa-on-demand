"use client";
import {
  AlertCircle,
  Check,
  FileText,
  Heart,
  Mail,
  MoreHorizontal,
  Play,
} from "lucide-react";
import { PUBLISHABLE_ASSET_TYPES } from "@chizpa/shared";
import { useTranslations } from "next-intl";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import type { AssetView } from "@/lib/assets";
import { cn } from "@/lib/cn";

export type AssetAction =
  | "open"
  | "publish"
  | "edit"
  | "translate"
  | "download"
  | "favourite"
  | "unfavourite"
  | "delete"
  | "restore";

const TRANSLATABLE_TYPES = new Set(["image", "video", "email", "blog"]);

/** Tipos con media que se publican en redes o ads. */
export function isPublishable(type: string): boolean {
  return (PUBLISHABLE_ASSET_TYPES as readonly string[]).includes(type);
}

/** Tipos que el agente sabe traducir (los carruseles se traducen slide a slide). */
export function isTranslatable(type: string): boolean {
  return TRANSLATABLE_TYPES.has(type);
}

interface AssetCardProps {
  asset: AssetView;
  selected: boolean;
  /** Hay selección activa: el check queda siempre visible. */
  selecting: boolean;
  inTrash: boolean;
  onToggle: () => void;
  onAction: (action: AssetAction) => void;
}

/** Vista previa del asset según su tipo y estado. */
function AssetPreview({ asset }: { asset: AssetView }) {
  const t = useTranslations("library");
  if (asset.status === "pending" || asset.status === "processing") {
    return (
      <span
        className="absolute inset-0 animate-pulse bg-gradient-to-br from-lavender to-muted"
        aria-label={t("status.pending")}
      />
    );
  }
  if (asset.status === "failed") {
    return (
      <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-muted text-sm text-destructive">
        <AlertCircle size={22} aria-hidden />
        {t("status.failed")}
      </span>
    );
  }
  const src = asset.thumbUrl ?? asset.url;
  if ((asset.type === "image" || asset.type === "carousel") && src) {
    return (
      <img
        src={src}
        alt={asset.title ?? asset.prompt ?? ""}
        loading="lazy"
        className="absolute inset-0 size-full object-cover"
      />
    );
  }
  if (asset.type === "video" && asset.url) {
    return (
      <>
        <video
          src={asset.url}
          muted
          preload="metadata"
          className="absolute inset-0 size-full object-cover"
        />
        <span className="absolute inset-0 flex items-center justify-center">
          <Play
            size={28}
            className="rounded-full bg-ink/50 p-1.5 text-white"
            aria-hidden
          />
        </span>
      </>
    );
  }
  const Icon = asset.type === "email" ? Mail : FileText;
  return (
    <span className="absolute inset-0 flex flex-col justify-between bg-lavender p-4 text-left text-purple-deep">
      <Icon size={22} aria-hidden />
      <span className="line-clamp-4 font-display text-lg leading-tight font-semibold">
        {asset.title ?? t(`type.${asset.type}`)}
      </span>
    </span>
  );
}

/**
 * Tarjeta de la grilla: abre el visor, se selecciona y ofrece acciones.
 * @param props Asset, estado de selección y receptores.
 */
export function AssetCard({
  asset,
  selected,
  selecting,
  inTrash,
  onToggle,
  onAction,
}: AssetCardProps) {
  const t = useTranslations("library");
  const label = asset.title ?? t(`type.${asset.type}`);
  const ready = asset.status === "ready";

  return (
    <li className="group relative aspect-square overflow-hidden rounded-2xl bg-muted">
      <button
        type="button"
        onClick={() => (selecting ? onToggle() : onAction("open"))}
        aria-label={label}
        className="absolute inset-0 cursor-pointer"
      >
        <AssetPreview asset={asset} />
      </button>
      {selected ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-2xl ring-3 ring-primary ring-inset"
        />
      ) : null}

      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={t("select", { name: label })}
        onClick={onToggle}
        className={cn(
          "absolute top-2 left-2 flex size-6 cursor-pointer items-center justify-center rounded-full border-2 border-white bg-ink/30 text-white shadow transition-opacity",
          selected && "border-primary bg-primary",
          selecting || selected
            ? "opacity-100"
            : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
        )}
      >
        {selected ? <Check size={14} strokeWidth={3} aria-hidden /> : null}
      </button>

      {asset.isFavourite && !inTrash ? (
        <Heart
          size={16}
          aria-label={t("favourite")}
          className="absolute bottom-2 left-2 fill-white text-white drop-shadow"
        />
      ) : null}

      <Menu>
        <MenuTrigger
          aria-label={t("actions", { name: label })}
          className="absolute top-2 right-2 flex size-7 cursor-pointer items-center justify-center rounded-full bg-card/90 text-foreground opacity-0 shadow transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
        >
          <MoreHorizontal size={16} aria-hidden />
        </MenuTrigger>
        <MenuContent align="end" className="min-w-44">
          {inTrash ? (
            <MenuItem onSelect={() => onAction("restore")}>
              {t("action.restore")}
            </MenuItem>
          ) : (
            <>
              {ready && isPublishable(asset.type) ? (
                <MenuItem onSelect={() => onAction("publish")}>
                  {t("action.publish")}
                </MenuItem>
              ) : null}
              {ready ? (
                <MenuItem onSelect={() => onAction("edit")}>
                  {t("action.edit")}
                </MenuItem>
              ) : null}
              {ready && isTranslatable(asset.type) ? (
                <MenuItem onSelect={() => onAction("translate")}>
                  {t("action.translate")}
                </MenuItem>
              ) : null}
              {ready ? (
                <MenuItem onSelect={() => onAction("download")}>
                  {t("action.download")}
                </MenuItem>
              ) : null}
              <MenuItem
                onSelect={() =>
                  onAction(asset.isFavourite ? "unfavourite" : "favourite")
                }
              >
                {t(
                  asset.isFavourite ? "action.unfavourite" : "action.favourite",
                )}
              </MenuItem>
              <MenuItem
                className="text-destructive"
                onSelect={() => onAction("delete")}
              >
                {t("action.delete")}
              </MenuItem>
            </>
          )}
        </MenuContent>
      </Menu>
    </li>
  );
}
