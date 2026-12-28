"use client";
import {
  brandImageRejection,
  MAX_PRODUCT_IMAGES,
  normalizeWebsiteUrl,
  productSchema,
} from "@chizpa/shared";
import { ImagePlus, Loader2, Search, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { ProductQualityHint } from "./product-quality";
import { uploadBrandImage } from "./use-brand-dna";
import {
  type ImportedProduct,
  type ProductView,
  useProductMutations,
} from "./use-products";

const PRODUCT_ACCEPT = "image/png,image/jpeg,image/webp";

interface Draft {
  title: string;
  description: string;
  price: number | null;
  currency: string | null;
  url: string | null;
  images: { ref: string; url: string }[];
}

const toDraft = (product?: ImportedProduct): Draft => ({
  title: product?.title ?? "",
  description: product?.description ?? "",
  price: product?.price ?? null,
  currency: product?.currency ?? null,
  url: product?.url ?? null,
  images: product?.images ?? [],
});

/**
 * Qué le falta al producto para poder guardarse.
 * @param draft Borrador.
 * @returns Clave del aviso o `null` si está completo.
 */
export function productGap(
  draft: Pick<Draft, "title" | "images">,
): "titleAndImage" | "title" | "image" | null {
  const title = Boolean(draft.title.trim());
  const image = draft.images.length > 0;
  if (!title && !image) return "titleAndImage";
  if (!title) return "title";
  return image ? null : "image";
}

/**
 * Importación rápida desde la página del producto.
 * @param props Marca y receptor del borrador importado.
 */
function ImportFromUrl({
  brandId,
  onImported,
}: {
  brandId: string;
  onImported: (product: ImportedProduct) => void;
}) {
  const t = useTranslations("products.editor");
  const errorMessage = useErrorMessage();
  const { importFromUrl } = useProductMutations(brandId);
  const [url, setUrl] = useState("");

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const target = normalizeWebsiteUrl(url);
    if (!target) return;
    importFromUrl.mutate(target, {
      onSuccess: (product) => {
        onImported(product);
        setUrl("");
        toast.success(t("imported"));
      },
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-1.5">
      <label htmlFor={`import-${brandId}`} className="text-sm font-semibold">
        {t("importLabel")}
      </label>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search
            size={16}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={`import-${brandId}`}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            inputMode="url"
            placeholder={t("importPlaceholder")}
            className="pl-10"
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          disabled={!url.trim() || importFromUrl.isPending}
          aria-busy={importFromUrl.isPending}
        >
          {importFromUrl.isPending ? (
            <Loader2 size={16} aria-hidden className="animate-spin" />
          ) : null}
          {t("import")}
        </Button>
      </div>
    </form>
  );
}

/**
 * Grilla de imágenes del producto con subida y quitar.
 * @param props Marca, imágenes actuales y receptor de cambios.
 */
function ProductImages({
  brandId,
  images,
  onChange,
}: {
  brandId: string;
  images: Draft["images"];
  onChange: (images: Draft["images"]) => void;
}) {
  const t = useTranslations("products.editor");
  const errorMessage = useErrorMessage();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function pick(list: FileList | null) {
    const files = Array.from(list ?? []).slice(
      0,
      MAX_PRODUCT_IMAGES - images.length,
    );
    if (input.current) input.current.value = "";
    const valid = files.filter((file) => {
      const reason = brandImageRejection("product", file.type, file.size);
      if (reason)
        toast.error(t(`imageRejected.${reason}`, { name: file.name }));
      return !reason;
    });
    if (valid.length === 0) return;
    setUploading(true);
    try {
      const added = await Promise.all(
        valid.map(async (file) => ({
          ref: await uploadBrandImage(brandId, file, "product"),
          url: URL.createObjectURL(file),
        })),
      );
      onChange([...images, ...added]);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-semibold">{t("images")}</p>
      <input
        ref={input}
        type="file"
        multiple
        accept={PRODUCT_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        data-testid="product-image-input"
        onChange={(event) => pick(event.target.files)}
      />
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {images.map((image) => (
          <li key={image.ref} className="group relative aspect-square">
            <img
              src={image.url}
              alt=""
              className="size-full rounded-xl bg-muted object-cover"
            />
            <button
              type="button"
              onClick={() =>
                onChange(images.filter((entry) => entry.ref !== image.ref))
              }
              aria-label={t("removeImage")}
              className="absolute top-1.5 right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-full bg-ink/80 text-white opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
            >
              <X size={14} aria-hidden />
            </button>
          </li>
        ))}
        {images.length < MAX_PRODUCT_IMAGES ? (
          <li className="aspect-square">
            <button
              type="button"
              disabled={uploading}
              onClick={() => input.current?.click()}
              className="flex size-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border bg-muted/50 p-2 text-center text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-wait"
            >
              {uploading ? (
                <Loader2 size={18} aria-hidden className="animate-spin" />
              ) : (
                <ImagePlus size={18} aria-hidden />
              )}
              <span className="font-semibold">
                {images.length ? t("uploadMore") : t("upload")}
              </span>
              <span>{t("imageHint")}</span>
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

interface ProductEditorProps {
  brandId: string;
  /** Producto existente; sin él se crea uno nuevo. */
  product?: ProductView;
  onSaved?: (product: ProductView) => void;
  /** Quitar el producto (o descartar el borrador si no existe). */
  onRemoved?: () => void;
}

/**
 * Formulario de un producto: importar por URL o cargar nombre, descripción e
 * imágenes. Exige título e imagen para guardar.
 * @param props Marca, producto y receptores.
 */
export function ProductEditor({
  brandId,
  product,
  onSaved,
  onRemoved,
}: ProductEditorProps) {
  const t = useTranslations("products.editor");
  const errorMessage = useErrorMessage();
  const { save, remove } = useProductMutations(brandId);
  const [draft, setDraft] = useState(() => toDraft(product));
  const [confirmRemove, setConfirmRemove] = useState(false);
  const gap = productGap(draft);

  async function submit() {
    const parsed = productSchema.safeParse({
      ...draft,
      description: draft.description.trim() || null,
      images: draft.images.map((image) => image.ref),
    });
    if (!parsed.success) return void toast.error(t("invalid"));
    try {
      const saved = await save.mutateAsync({
        id: product?.id,
        input: parsed.data,
      });
      toast.success(t("saved"));
      onSaved?.(saved);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  async function removeProduct() {
    if (!product) return onRemoved?.();
    try {
      await remove.mutateAsync(product.id);
      onRemoved?.();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {gap ? (
        <p
          role="status"
          className="rounded-xl bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
        >
          {t(`gap.${gap}`)}
        </p>
      ) : (
        <ProductQualityHint
          title={draft.title}
          imageCount={draft.images.length}
        />
      )}
      <ImportFromUrl
        brandId={brandId}
        onImported={(imported) =>
          setDraft((current) => ({
            ...toDraft(imported),
            images: [...current.images, ...imported.images].slice(
              0,
              MAX_PRODUCT_IMAGES,
            ),
          }))
        }
      />
      <div
        className="flex items-center gap-3 text-xs text-muted-foreground"
        aria-hidden
      >
        <span className="h-px flex-1 bg-border" />
        {t("or")}
        <span className="h-px flex-1 bg-border" />
      </div>
      <Field id={`product-title-${product?.id ?? "new"}`} label={t("name")}>
        <Input
          id={`product-title-${product?.id ?? "new"}`}
          value={draft.title}
          onChange={(event) =>
            setDraft({ ...draft, title: event.target.value })
          }
          maxLength={200}
          placeholder={t("namePlaceholder")}
        />
      </Field>
      <Field
        id={`product-description-${product?.id ?? "new"}`}
        label={t("description")}
      >
        <Textarea
          id={`product-description-${product?.id ?? "new"}`}
          value={draft.description}
          onChange={(event) =>
            setDraft({ ...draft, description: event.target.value })
          }
          rows={4}
          maxLength={4000}
          placeholder={t("descriptionPlaceholder")}
        />
      </Field>
      <ProductImages
        brandId={brandId}
        images={draft.images}
        onChange={(images) => setDraft({ ...draft, images })}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {confirmRemove ? (
          <div className="flex items-center gap-2">
            <Button
              variant="destructive"
              size="sm"
              onClick={removeProduct}
              disabled={remove.isPending}
            >
              {t("confirmRemove")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirmRemove(false)}
            >
              {t("cancel")}
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setConfirmRemove(true)}
            aria-label={t("remove")}
            className="text-destructive"
          >
            <Trash2 size={16} aria-hidden />
          </Button>
        )}
        <Button
          variant="dark"
          onClick={submit}
          disabled={Boolean(gap) || save.isPending}
          aria-busy={save.isPending}
        >
          {save.isPending ? (
            <Loader2 size={16} aria-hidden className="animate-spin" />
          ) : null}
          {t("save")}
        </Button>
      </div>
    </div>
  );
}
