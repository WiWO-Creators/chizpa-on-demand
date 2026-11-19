"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, FileText, Loader2, Mail, Video } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { apiFetch } from "@/lib/api-client";
import type { AssetView } from "@/lib/assets";
import { cn } from "@/lib/cn";
import type { SourceType } from "@/lib/create-content";

const PICKER_LIMIT = 60;

type PickerTab = "products" | "library";

interface ProductImage {
  ref: string;
  url: string;
}

interface ProductView {
  id: string;
  title: string;
  images: ProductImage[];
}

type ProductReference = { assetId: string } | { url: string };

interface AssetPickerProps {
  brandId: string;
  type: SourceType;
  max: number;
  selected: string[];
  onChange: (values: string[]) => void;
  /** Ofrece la pestaña de imágenes de productos (solo para imágenes). */
  products?: boolean;
}

/**
 * Agrega o quita un valor respetando el máximo; con máximo 1 reemplaza.
 * @param selected Selección actual.
 * @param value Valor tocado.
 * @param max Máximo permitido.
 */
function toggleValue(selected: string[], value: string, max: number): string[] {
  if (selected.includes(value))
    return selected.filter((item) => item !== value);
  if (max === 1) return [value];
  return selected.length < max ? [...selected, value] : selected;
}

/**
 * Selector de referencias u origen: imágenes de productos y assets listos de
 * la Library. Las imágenes de producto se convierten en referencia al
 * elegirlas.
 * @param props Marca, tipo de asset, máximo, selección y receptor.
 */
export function AssetPicker({
  brandId,
  type,
  max,
  selected,
  onChange,
  products = false,
}: AssetPickerProps) {
  const t = useTranslations("createContent.references");
  const withProducts = products && type === "image";
  const [tab, setTab] = useState<PickerTab>(
    withProducts ? "products" : "library",
  );
  const pick = (value: string) => onChange(toggleValue(selected, value, max));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {t("hint", { max, count: selected.length })}
        </p>
        {withProducts && (
          <div
            role="tablist"
            aria-label={t("sourceLabel")}
            className="flex w-fit gap-1 rounded-pill bg-muted p-1"
          >
            {(["products", "library"] as const).map((id) => (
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
        )}
      </div>
      {tab === "products" ? (
        <ProductGrid brandId={brandId} selected={selected} onPick={pick} />
      ) : (
        <LibraryGrid
          brandId={brandId}
          type={type}
          selected={selected}
          onPick={pick}
        />
      )}
    </div>
  );
}

/** Estado de carga, error o vacío común a las cuadrículas. */
function PickerStatus({
  state,
}: {
  state: "loading" | "error" | "empty" | "emptyProducts";
}) {
  const t = useTranslations("createContent.references");
  if (state === "loading")
    return (
      <Loader2
        className="mx-auto my-10 animate-spin text-muted-foreground"
        aria-label={t("loading")}
      />
    );
  return (
    <p
      className={cn(
        "my-8 text-center text-sm",
        state === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {t(state)}
    </p>
  );
}

/** Marca de elegido sobre una miniatura. */
function SelectedMark() {
  return (
    <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
      <Check size={12} aria-hidden />
    </span>
  );
}

const tileClass = (active: boolean) =>
  cn(
    "relative block aspect-square w-full cursor-pointer overflow-hidden rounded-xl border-2 border-transparent bg-muted transition-colors disabled:cursor-wait",
    active && "border-primary",
  );

/**
 * Imágenes de los productos de la marca.
 * @param props Marca, selección y receptor del valor convertido.
 */
function ProductGrid({
  brandId,
  selected,
  onPick,
}: {
  brandId: string;
  selected: string[];
  onPick: (value: string) => void;
}) {
  const t = useTranslations("createContent.references");
  const [converted, setConverted] = useState<Record<string, string>>({});
  const query = useQuery({
    queryKey: ["picker-products", brandId],
    queryFn: () =>
      apiFetch<{ products: ProductView[] }>(`/api/brands/${brandId}/products`),
  });
  const convert = useMutation({
    mutationFn: ({ productId, ref }: { productId: string; ref: string }) =>
      apiFetch<ProductReference>(
        `/api/brands/${brandId}/products/${productId}/reference`,
        { method: "POST", body: JSON.stringify({ ref }) },
      ),
    onSuccess: (result, { ref }) => {
      const value = "assetId" in result ? result.assetId : result.url;
      setConverted((current) => ({ ...current, [ref]: value }));
      onPick(value);
    },
  });

  /** Usa el valor ya convertido o pide la conversión. */
  function choose(productId: string, ref: string) {
    const value = converted[ref];
    if (value) return onPick(value);
    convert.mutate({ productId, ref });
  }

  if (query.isPending) return <PickerStatus state="loading" />;
  if (query.isError) return <PickerStatus state="error" />;
  const images = query.data.products.flatMap((product) =>
    product.images.map((image) => ({ product, image })),
  );
  if (images.length === 0) return <PickerStatus state="emptyProducts" />;

  return (
    <>
      {convert.isError && (
        <p className="text-sm text-destructive">{t("productError")}</p>
      )}
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {images.map(({ product, image }) => {
          const value = converted[image.ref];
          const active = value !== undefined && selected.includes(value);
          return (
            <li key={image.ref} className="flex flex-col gap-1">
              <button
                type="button"
                aria-pressed={active}
                aria-label={product.title}
                disabled={convert.isPending}
                onClick={() => choose(product.id, image.ref)}
                className={tileClass(active)}
              >
                <img
                  src={image.url}
                  alt=""
                  className="size-full object-cover"
                  loading="lazy"
                />
                {active && <SelectedMark />}
              </button>
              <span className="truncate text-xs text-muted-foreground">
                {product.title}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

const TYPE_ICONS = { video: Video, email: Mail, blog: FileText } as const;

/**
 * Assets listos de la Library del tipo pedido.
 * @param props Marca, tipo, selección y receptor.
 */
function LibraryGrid({
  brandId,
  type,
  selected,
  onPick,
}: {
  brandId: string;
  type: SourceType;
  selected: string[];
  onPick: (value: string) => void;
}) {
  const t = useTranslations("createContent.references");
  const query = useQuery({
    queryKey: ["picker-assets", brandId, type],
    queryFn: () =>
      apiFetch<{ assets: AssetView[] }>(
        `/api/brands/${brandId}/assets?type=${type}&status=ready&limit=${PICKER_LIMIT}`,
      ),
  });

  if (query.isPending) return <PickerStatus state="loading" />;
  if (query.isError) return <PickerStatus state="error" />;
  const assets = query.data.assets;
  if (assets.length === 0) return <PickerStatus state="empty" />;

  return (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      {assets.map((asset) => {
        const active = selected.includes(asset.id);
        const preview =
          asset.thumbUrl ?? (type === "image" ? asset.url : undefined);
        const Icon = type === "image" ? null : TYPE_ICONS[type];
        const label = asset.title ?? asset.prompt ?? t(`item.${type}`);
        return (
          <li key={asset.id}>
            <button
              type="button"
              aria-pressed={active}
              aria-label={label}
              onClick={() => onPick(asset.id)}
              className={tileClass(active)}
            >
              {preview ? (
                <img
                  src={preview}
                  alt=""
                  className="size-full object-cover"
                  loading="lazy"
                />
              ) : (
                <span className="flex size-full flex-col items-start justify-end gap-2 bg-lavender p-3 text-left text-purple-deep">
                  {Icon && <Icon size={18} aria-hidden />}
                  <span className="line-clamp-3 text-xs font-medium">
                    {label}
                  </span>
                </span>
              )}
              {active && <SelectedMark />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
