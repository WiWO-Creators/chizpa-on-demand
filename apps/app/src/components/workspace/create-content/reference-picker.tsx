"use client";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { apiFetch } from "@/lib/api-client";
import type { AssetView } from "@/lib/assets";
import { cn } from "@/lib/cn";
import { MAX_REFERENCES } from "@/lib/create-content";

const PICKER_LIMIT = 60;

interface ReferencePickerProps {
  brandId: string;
  selected: string[];
  onChange: (ids: string[]) => void;
}

/**
 * Cuadrícula de imágenes listas de la Library para usarlas como referencia.
 * @param props Marca, selección actual y receptor de cambios.
 */
export function ReferencePicker({
  brandId,
  selected,
  onChange,
}: ReferencePickerProps) {
  const t = useTranslations("createContent.references");
  const query = useQuery({
    queryKey: ["reference-assets", brandId],
    queryFn: () =>
      apiFetch<{ assets: AssetView[] }>(
        `/api/brands/${brandId}/assets?type=image&status=ready&limit=${PICKER_LIMIT}`,
      ),
  });

  /** Alterna una imagen respetando el máximo de referencias. */
  function toggle(id: string) {
    if (selected.includes(id))
      return onChange(selected.filter((value) => value !== id));
    if (selected.length < MAX_REFERENCES) onChange([...selected, id]);
  }

  if (query.isPending)
    return (
      <Loader2
        className="mx-auto my-10 animate-spin text-muted-foreground"
        aria-label={t("loading")}
      />
    );
  if (query.isError)
    return (
      <p className="my-8 text-center text-sm text-destructive">{t("error")}</p>
    );
  const assets = query.data.assets.filter(
    (asset) => asset.thumbUrl ?? asset.url,
  );
  if (assets.length === 0)
    return (
      <p className="my-8 text-center text-sm text-muted-foreground">
        {t("empty")}
      </p>
    );

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {t("hint", { max: MAX_REFERENCES, count: selected.length })}
      </p>
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {assets.map((asset) => {
          const active = selected.includes(asset.id);
          return (
            <li key={asset.id}>
              <button
                type="button"
                aria-pressed={active}
                aria-label={asset.title ?? asset.prompt ?? t("image")}
                onClick={() => toggle(asset.id)}
                className={cn(
                  "relative block aspect-square w-full cursor-pointer overflow-hidden rounded-xl border-2 border-transparent transition-colors",
                  active && "border-primary",
                )}
              >
                <img
                  src={asset.thumbUrl ?? asset.url}
                  alt=""
                  className="size-full object-cover"
                  loading="lazy"
                />
                {active && (
                  <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                    <Check size={12} aria-hidden />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
