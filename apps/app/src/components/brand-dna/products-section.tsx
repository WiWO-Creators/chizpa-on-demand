"use client";
import { ChevronDown, Info, Loader2, Package, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { ProductEditor } from "./product-editor";
import { ProductQualityBadge } from "./product-quality";
import { SectionAction, type SectionActionProps } from "./section-action";
import { type ProductView, useProducts } from "./use-products";

/**
 * Fila plegable de un producto (o de un borrador nuevo).
 * @param props Marca, producto, apertura y receptores.
 */
function ProductRow({
  brandId,
  product,
  open,
  onToggle,
  onDone,
}: {
  brandId: string;
  product?: ProductView;
  open: boolean;
  onToggle: () => void;
  /** Tras guardar o quitar (cierra la fila o descarta el borrador). */
  onDone: () => void;
}) {
  const t = useTranslations("products");
  const thumb = product?.images[0]?.url;
  return (
    <li className={cn("rounded-2xl", open && "bg-muted/60")}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-3 rounded-2xl p-2 text-left hover:bg-muted/60"
      >
        {thumb ? (
          <img
            src={thumb}
            alt=""
            className="size-11 shrink-0 rounded-xl bg-muted object-cover"
          />
        ) : (
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Package size={18} aria-hidden />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">
            {product?.title ?? t("untitled")}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {product?.description || t("noDescription")}
          </span>
        </span>
        {product ? (
          <ProductQualityBadge
            title={product.title}
            imageCount={product.images.length}
          />
        ) : (
          <span className="rounded-pill bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive">
            {t("incomplete")}
          </span>
        )}
        <ChevronDown
          size={16}
          aria-hidden
          className={cn("shrink-0 transition-transform", open && "rotate-180")}
        />
      </button>
      {open ? (
        <div className="p-3 pt-1">
          <ProductEditor
            brandId={brandId}
            product={product}
            onSaved={onDone}
            onRemoved={onDone}
          />
        </div>
      ) : null}
    </li>
  );
}

/**
 * Productos de la marca en la revisión del onboarding: lista plegable, alta
 * de borradores y confirmación.
 * @param props Marca y acción de confirmar.
 */
export function ProductsSection({
  brandId,
  action,
}: {
  brandId: string;
  action: SectionActionProps;
}) {
  const t = useTranslations("products");
  const products = useProducts(brandId);
  const [openId, setOpenId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<string[]>([]);
  const toggle = (id: string) =>
    setOpenId((current) => (current === id ? null : id));
  const dropDraft = (id: string) =>
    setDrafts((current) => current.filter((draft) => draft !== id));

  function addDraft() {
    const id = crypto.randomUUID();
    setDrafts((current) => [...current, id]);
    setOpenId(id);
  }

  return (
    <>
      <p className="flex items-center gap-2 rounded-xl border border-primary/20 bg-lavender/60 px-3 py-2.5 text-sm font-medium">
        <Info size={16} aria-hidden className="shrink-0 text-primary" />
        {t("reassurance")}
      </p>
      {products.isPending ? (
        <Loader2
          size={20}
          aria-label={t("loading")}
          className="mx-auto animate-spin text-muted-foreground"
        />
      ) : null}
      <ul className="flex flex-col gap-1">
        {products.data?.map((product) => (
          <ProductRow
            key={product.id}
            brandId={brandId}
            product={product}
            open={openId === product.id}
            onToggle={() => toggle(product.id)}
            onDone={() => setOpenId(null)}
          />
        ))}
        {drafts.map((id) => (
          <ProductRow
            key={id}
            brandId={brandId}
            open={openId === id}
            onToggle={() => toggle(id)}
            onDone={() => dropDraft(id)}
          />
        ))}
      </ul>
      <button
        type="button"
        onClick={addDraft}
        className="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-pill border border-border text-sm font-semibold transition-colors hover:border-primary hover:text-primary"
      >
        {t("add")}
        <Plus size={16} aria-hidden className="text-accent" />
      </button>
      <SectionAction
        {...action}
        pending={false}
        onClick={() => void action.onDone()}
      />
    </>
  );
}
