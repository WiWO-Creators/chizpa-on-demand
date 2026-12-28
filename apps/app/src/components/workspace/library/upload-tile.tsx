"use client";
import { UPLOAD_MIMES, uploadRejection } from "@chizpa/shared";
import { ImagePlus, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { toast } from "sonner";

interface UploadTileProps {
  uploading: boolean;
  onFiles: (files: File[]) => void;
}

/**
 * Primera celda de la grilla: abre el selector de archivos y descarta en el
 * navegador los que no se pueden subir, avisando el motivo.
 * @param props Estado de subida y receptor de archivos válidos.
 */
export function UploadTile({ uploading, onFiles }: UploadTileProps) {
  const t = useTranslations("library.upload");
  const input = useRef<HTMLInputElement>(null);

  function pick(list: FileList | null) {
    const files = Array.from(list ?? []);
    const valid = files.filter((file) => {
      const reason = uploadRejection(file.type, file.size);
      if (reason) toast.error(t(`rejected.${reason}`, { name: file.name }));
      return !reason;
    });
    if (valid.length > 0) onFiles(valid);
    if (input.current) input.current.value = "";
  }

  return (
    <li className="aspect-square">
      <button
        type="button"
        disabled={uploading}
        onClick={() => input.current?.click()}
        className="flex size-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl bg-muted text-xs text-muted-foreground transition-colors hover:bg-border hover:text-foreground disabled:cursor-wait"
      >
        {uploading ? (
          <Loader2 size={20} className="animate-spin" aria-hidden />
        ) : (
          <ImagePlus size={20} aria-hidden />
        )}
        {uploading ? t("uploading") : t("label")}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={UPLOAD_MIMES.join(",")}
        aria-label={t("label")}
        data-testid="library-upload-input"
        onChange={(event) => pick(event.target.files)}
      />
    </li>
  );
}
