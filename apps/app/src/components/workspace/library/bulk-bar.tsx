"use client";
import {
  Download,
  Heart,
  Loader2,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";

interface BulkBarProps {
  count: number;
  inTrash: boolean;
  downloading: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onDownload: () => void;
  onFavourite: () => void;
  onDelete: () => void;
  onRestore: () => void;
  onPublish: () => void;
  onEdit: () => void;
}

/**
 * Barra de acciones sobre la selección; borrar pide confirmación en línea.
 * @param props Cantidad seleccionada, contexto y receptores.
 */
export function BulkBar({
  count,
  inTrash,
  downloading,
  onSelectAll,
  onClear,
  onDownload,
  onFavourite,
  onDelete,
  onRestore,
  onPublish,
  onEdit,
}: BulkBarProps) {
  const t = useTranslations("library.bulk");
  const [confirming, setConfirming] = useState(false);

  return (
    <div
      role="toolbar"
      aria-label={t("label")}
      className="flex flex-wrap items-center gap-2 rounded-pill bg-ink py-1.5 pr-1.5 pl-4 text-sm text-white"
    >
      <span className="font-semibold">{t("selected", { count })}</span>
      <button
        type="button"
        onClick={onSelectAll}
        className="cursor-pointer text-white/70 underline-offset-2 hover:text-white hover:underline"
      >
        {t("selectAll")}
      </button>
      <span className="ml-auto flex items-center gap-1">
        {inTrash ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-white hover:bg-white/10"
            onClick={onRestore}
          >
            <RotateCcw size={14} aria-hidden />
            {t("restore")}
          </Button>
        ) : confirming ? (
          <>
            <span className="px-2">{t("confirmDelete", { count })}</span>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                setConfirming(false);
                onDelete();
              }}
            >
              {t("delete")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-white hover:bg-white/10"
              onClick={() => setConfirming(false)}
            >
              {t("cancel")}
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="text-white hover:bg-white/10"
              onClick={onPublish}
            >
              <Send size={14} aria-hidden />
              {t("publish")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-white hover:bg-white/10"
              onClick={onEdit}
            >
              <MessageSquarePlus size={14} aria-hidden />
              {t("edit")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-white hover:bg-white/10"
              disabled={downloading}
              onClick={onDownload}
            >
              {downloading ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <Download size={14} aria-hidden />
              )}
              {downloading ? t("preparing") : t("download")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-white hover:bg-white/10"
              onClick={onFavourite}
            >
              <Heart size={14} aria-hidden />
              {t("favourite")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-white hover:bg-white/10"
              onClick={() => setConfirming(true)}
            >
              <Trash2 size={14} aria-hidden />
              {t("delete")}
            </Button>
          </>
        )}
        <button
          type="button"
          aria-label={t("clear")}
          onClick={onClear}
          className="flex size-8 cursor-pointer items-center justify-center rounded-full hover:bg-white/10"
        >
          <X size={16} aria-hidden />
        </button>
      </span>
    </div>
  );
}
