"use client";
import { brandImageRejection, LOGO_MIN_EDGE_PX } from "@chizpa/shared";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { useBrandDnaMutations } from "./use-brand-dna";

const LOGO_ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml";

/**
 * Lado mayor de una imagen raster, leído en el navegador.
 * @param file Archivo elegido.
 * @returns Píxeles del lado mayor, o `null` si es SVG o no se pudo leer.
 */
async function longestEdge(file: File): Promise<number | null> {
  if (file.type === "image/svg+xml") return null;
  try {
    const bitmap = await createImageBitmap(file);
    const edge = Math.max(bitmap.width, bitmap.height);
    bitmap.close();
    return edge;
  } catch {
    return null;
  }
}

/**
 * Logo de la marca: vista previa, reemplazo y quitar. Valida tipo, peso y
 * tamaño mínimo antes de subir.
 * @param props Marca y URL del logo actual.
 */
export function LogoField({
  brandId,
  logoUrl,
}: {
  brandId: string;
  logoUrl: string | null;
}) {
  const t = useTranslations("brandDna.visual");
  const errorMessage = useErrorMessage();
  const input = useRef<HTMLInputElement>(null);
  const { setLogo, removeLogo } = useBrandDnaMutations(brandId);
  const busy = setLogo.isPending || removeLogo.isPending;

  async function pick(file: File | undefined) {
    if (input.current) input.current.value = "";
    if (!file) return;
    const reason = brandImageRejection("logo", file.type, file.size);
    if (reason) return void toast.error(t(`logoRejected.${reason}`));
    const edge = await longestEdge(file);
    if (edge !== null && edge < LOGO_MIN_EDGE_PX)
      return void toast.error(
        t("logoRejected.small", { min: LOGO_MIN_EDGE_PX }),
      );
    setLogo.mutate(file, {
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-semibold">{t("logo")}</p>
      <input
        ref={input}
        type="file"
        accept={LOGO_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => pick(event.target.files?.[0])}
      />
      {logoUrl ? (
        <div className="flex items-center gap-4 rounded-2xl border border-border p-3">
          <img
            src={logoUrl}
            alt={t("logoAlt")}
            className="size-16 rounded-xl bg-muted object-contain p-1"
          />
          <div className="flex flex-1 flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {t("replaceLogo")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() =>
                removeLogo.mutate(undefined, {
                  onError: (error) => toast.error(errorMessage(error)),
                })
              }
            >
              <Trash2 size={14} aria-hidden />
              {t("removeLogo")}
            </Button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="flex cursor-pointer flex-col items-center gap-1 rounded-2xl border border-border bg-muted/50 px-4 py-6 text-center transition-colors hover:bg-muted disabled:cursor-wait"
        >
          {busy ? (
            <Loader2
              size={22}
              aria-hidden
              className="animate-spin text-primary"
            />
          ) : (
            <ImagePlus size={22} aria-hidden className="text-primary" />
          )}
          <span className="font-semibold">{t("uploadLogo")}</span>
          <span className="text-xs text-muted-foreground">
            {t("logoHint", { min: LOGO_MIN_EDGE_PX })}
          </span>
        </button>
      )}
    </div>
  );
}
