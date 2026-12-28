"use client";
import { Loader2, Package, Plus, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { ProductEditor } from "@/components/brand-dna/product-editor";
import { ProductQualityBadge } from "@/components/brand-dna/product-quality";
import {
  type ProductView,
  useProducts,
} from "@/components/brand-dna/use-products";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SidePanel } from "@/components/ui/side-panel";

/** Editor abierto: producto existente o alta (`new`). */
type Editing = ProductView | "new" | null;

/**
 * Tarjeta de un producto en la grilla.
 * @param props Producto y acción de abrir.
 */
function ProductCard({
  product,
  onOpen,
}: {
  product: ProductView;
  onOpen: () => void;
}) {
  const thumb = product.images[0]?.url;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group flex w-full cursor-pointer flex-col overflow-hidden rounded-card border border-border bg-card text-left transition-colors hover:border-primary"
      >
        <span className="flex aspect-square items-center justify-center bg-muted">
          {thumb ? (
            <img src={thumb} alt="" className="size-full object-cover" />
          ) : (
            <Package size={28} aria-hidden className="text-muted-foreground" />
          )}
        </span>
        <span className="flex flex-col gap-0.5 p-3">
          <span className="truncate font-semibold">{product.title}</span>
          {product.description ? (
            <span className="line-clamp-2 text-xs text-muted-foreground">
              {product.description}
            </span>
          ) : null}
          <ProductQualityBadge
            title={product.title}
            imageCount={product.images.length}
            className="mt-1.5 self-start"
          />
        </span>
      </button>
    </li>
  );
}

/**
 * Vista Productos y servicios: búsqueda, grilla y panel de alta/edición.
 * @param props Marca.
 */
export function ProductsPage({ brandId }: { brandId: string }) {
  const t = useTranslations("products");
  const products = useProducts(brandId);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Editing>(null);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (products.data ?? []).filter(
      (product) =>
        !needle ||
        `${product.title} ${product.description ?? ""}`
          .toLowerCase()
          .includes(needle),
    );
  }, [products.data, query]);
  const empty = products.isSuccess && products.data.length === 0;

  return (
    <div className="flex w-full flex-col gap-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Button variant="dark" onClick={() => setEditing("new")}>
          <Plus size={16} aria-hidden />
          {t("addNew")}
        </Button>
      </header>
      {empty ? null : (
        <div className="relative max-w-sm">
          <Search
            size={16}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t("search")}
            placeholder={t("search")}
            className="pl-10"
          />
        </div>
      )}
      {products.isPending ? (
        <Loader2
          size={20}
          aria-label={t("loading")}
          className="mx-auto animate-spin text-muted-foreground"
        />
      ) : null}
      {products.isError ? (
        <p className="text-sm text-destructive">{t("loadError")}</p>
      ) : null}
      {empty ? (
        <div className="flex flex-col items-center gap-3 rounded-card border border-dashed border-border p-10 text-center">
          <Package size={28} aria-hidden className="text-muted-foreground" />
          <p className="font-semibold">{t("emptyTitle")}</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            {t("emptyBody")}
          </p>
          <Button variant="gradient" onClick={() => setEditing("new")}>
            {t("addNew")}
          </Button>
        </div>
      ) : null}
      {products.isSuccess && !empty && filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("noResults", { query })}
        </p>
      ) : null}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {filtered.map((product) => (
          <ProductCard
            key={product.id}
            product={product}
            onOpen={() => setEditing(product)}
          />
        ))}
      </ul>
      <SidePanel
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing === "new" ? t("newTitle") : t("editTitle")}
        backLabel={t("back")}
      >
        {editing ? (
          <ProductEditor
            key={editing === "new" ? "new" : editing.id}
            brandId={brandId}
            product={editing === "new" ? undefined : editing}
            onSaved={() => setEditing(null)}
            onRemoved={() => setEditing(null)}
          />
        ) : null}
      </SidePanel>
    </div>
  );
}
