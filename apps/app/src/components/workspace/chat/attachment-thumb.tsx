"use client";
import type { AssetSnapshot } from "@chizpa/shared";
import { FileText, Image as ImageIcon, Mail, Video, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { thumbnailUrl } from "./attachments";

const TYPE_ICONS = {
  image: ImageIcon,
  carousel: ImageIcon,
  video: Video,
  email: Mail,
  blog: FileText,
} as const;

interface AttachmentThumbProps {
  attachment: { id: string; assetType?: AssetSnapshot["type"]; title?: string };
  /** `sm` en el composer, `md` en el hilo. */
  size?: "sm" | "md";
  /** Muestra el botón para quitarlo del composer. */
  onRemove?: () => void;
}

/**
 * Miniatura de un adjunto con ícono de respaldo si el asset no tiene imagen.
 * @param props Adjunto, tamaño y acción de quitar opcional.
 */
export function AttachmentThumb({
  attachment,
  size = "sm",
  onRemove,
}: AttachmentThumbProps) {
  const t = useTranslations("chat.attach");
  const [broken, setBroken] = useState(false);
  const Icon = TYPE_ICONS[attachment.assetType ?? "image"];
  const label =
    attachment.title ??
    t(`types.${attachment.assetType === "video" ? "video" : "image"}`);
  return (
    <span
      className={cn(
        "relative grid place-items-center overflow-hidden rounded-xl bg-muted text-muted-foreground",
        size === "sm" ? "size-14" : "size-20",
      )}
      title={label}
    >
      {broken ? (
        <Icon size={18} aria-label={label} />
      ) : (
        <img
          src={thumbnailUrl(attachment.id)}
          alt={label}
          className="size-full object-cover"
          loading="lazy"
          onError={() => setBroken(true)}
        />
      )}
      {attachment.assetType === "video" && !broken && (
        <Video
          size={14}
          aria-hidden
          className="absolute bottom-1 left-1 text-white drop-shadow"
        />
      )}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={t("remove", { name: label })}
          className="absolute top-0.5 right-0.5 grid size-5 cursor-pointer place-items-center rounded-full bg-ink/70 text-white hover:bg-ink"
        >
          <X size={12} aria-hidden />
        </button>
      )}
    </span>
  );
}
