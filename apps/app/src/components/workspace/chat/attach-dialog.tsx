"use client";
import { uploadRejection, UPLOAD_MIMES } from "@chizpa/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import { AssetPicker } from "../create-content/asset-picker";
import { uploadFile } from "../library/use-library";
import type { AttachRequest, ChatAttachment } from "./attachments";

type PickType = "image" | "video";

interface AttachDialogProps {
  brandId: string;
  /** Pedido vigente; `null` cierra el diálogo. */
  request: AttachRequest | null;
  onClose: () => void;
  onConfirm: (attachments: ChatAttachment[]) => void;
}

/** Tipos que se pueden elegir según lo pedido. */
const typesFor = (request: AttachRequest): PickType[] =>
  request.assetType === "any" ? ["image", "video"] : [request.assetType];

/**
 * Selector de adjuntos del chat: assets listos de la Library o archivos
 * nuevos, que se suben a la Library y quedan elegidos.
 * @param props Marca, pedido, cierre y receptor de la selección.
 */
export function AttachDialog({
  brandId,
  request,
  onClose,
  onConfirm,
}: AttachDialogProps) {
  const t = useTranslations("chat.attach");
  const tCommon = useTranslations("common");
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={t("title")}
        closeLabel={tCommon("close")}
        className="w-[min(94vw,48rem)]"
      >
        {request && (
          <AttachBody
            key={`${request.assetType}-${request.max}`}
            brandId={brandId}
            request={request}
            onConfirm={onConfirm}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Contenido del selector; se monta de nuevo en cada pedido para empezar vacío.
 * @param props Marca, pedido y receptor.
 */
function AttachBody({
  brandId,
  request,
  onConfirm,
}: {
  brandId: string;
  request: AttachRequest;
  onConfirm: (attachments: ChatAttachment[]) => void;
}) {
  const t = useTranslations("chat.attach");
  const types = typesFor(request);
  const [type, setType] = useState<PickType>(types[0]!);
  const [picked, setPicked] = useState<ChatAttachment[]>([]);
  const upload = useAttachUpload(brandId, (assets) =>
    setPicked((current) => [...current, ...assets].slice(0, request.max)),
  );

  /** Mantiene el tipo de cada id elegido en la pestaña activa. */
  function change(ids: string[]) {
    const known = new Map(picked.map((item) => [item.id, item]));
    setPicked(ids.map((id) => known.get(id) ?? { id, assetType: type }));
  }

  const full = picked.length >= request.max;
  return (
    <div className="mt-3 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {types.length > 1 ? (
          <TypeTabs types={types} active={type} onChange={setType} />
        ) : (
          <span />
        )}
        <UploadButton
          disabled={full || upload.isPending}
          uploading={upload.isPending}
          onFiles={(files) =>
            upload.mutate(files.slice(0, request.max - picked.length))
          }
        />
      </div>
      <AssetPicker
        key={type}
        brandId={brandId}
        type={type}
        max={request.max}
        selected={picked.map((item) => item.id)}
        onChange={change}
      />
      <div className="flex justify-end border-t border-border pt-4">
        <Button
          variant="primary"
          disabled={picked.length === 0}
          onClick={() => onConfirm(picked)}
        >
          {t("confirm", { count: picked.length })}
        </Button>
      </div>
    </div>
  );
}

/**
 * Sube archivos a la Library y entrega los assets creados.
 * @param brandId Marca.
 * @param onUploaded Receptor de los assets subidos.
 */
function useAttachUpload(
  brandId: string,
  onUploaded: (assets: ChatAttachment[]) => void,
) {
  const t = useTranslations("chat.attach");
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (files: File[]) =>
      Promise.all(files.map((file) => uploadFile(brandId, file))),
    onSuccess: (assets) => {
      onUploaded(
        assets.map((asset) => ({ id: asset.id, assetType: asset.type })),
      );
      void queryClient.invalidateQueries({
        queryKey: ["picker-assets", brandId],
      });
      void queryClient.invalidateQueries({ queryKey: ["library", brandId] });
    },
    onError: () => toast.error(t("uploadError")),
  });
}

/** Pestañas Imágenes / Videos cuando el pedido admite ambos. */
function TypeTabs({
  types,
  active,
  onChange,
}: {
  types: PickType[];
  active: PickType;
  onChange: (type: PickType) => void;
}) {
  const t = useTranslations("chat.attach.types");
  return (
    <div role="tablist" className="flex w-fit gap-1 rounded-pill bg-muted p-1">
      {types.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={active === id}
          onClick={() => onChange(id)}
          className={cn(
            "cursor-pointer rounded-pill px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground",
            active === id && "bg-card text-foreground shadow-sm",
          )}
        >
          {t(id)}
        </button>
      ))}
    </div>
  );
}

/**
 * Botón para subir archivos; descarta en el navegador los no admitidos.
 * @param props Estado y receptor de archivos válidos.
 */
function UploadButton({
  disabled,
  uploading,
  onFiles,
}: {
  disabled: boolean;
  uploading: boolean;
  onFiles: (files: File[]) => void;
}) {
  const t = useTranslations("chat.attach");
  const tUpload = useTranslations("library.upload");
  const input = useRef<HTMLInputElement>(null);

  function pick(list: FileList | null) {
    const valid = Array.from(list ?? []).filter((file) => {
      const reason = uploadRejection(file.type, file.size);
      if (reason)
        toast.error(tUpload(`rejected.${reason}`, { name: file.name }));
      return !reason;
    });
    if (valid.length > 0) onFiles(valid);
    if (input.current) input.current.value = "";
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {uploading ? (
          <Loader2 size={14} className="animate-spin" aria-hidden />
        ) : (
          <Upload size={14} aria-hidden />
        )}
        {uploading ? t("uploading") : t("upload")}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={UPLOAD_MIMES.join(",")}
        aria-label={t("upload")}
        data-testid="chat-attach-input"
        onChange={(event) => pick(event.target.files)}
      />
    </>
  );
}
