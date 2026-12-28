"use client";
import { Loader2, RotateCw, ShoppingBag } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/ui/side-panel";
import { useChooseShopifyBlog, useShopifyBlogs } from "../seo/use-seo";
import { useErrorMessage } from "../settings/use-error-message";
import { DestinationOption } from "./destination-panel";

/**
 * Panel para elegir el blog de Shopify donde se publican los artículos.
 * @param props Marca, si está abierto, dominio de la tienda y cierre.
 */
export function ShopifyBlogPanel({
  brandId,
  open,
  shopDomain,
  onClose,
}: {
  brandId: string;
  open: boolean;
  shopDomain: string;
  onClose: () => void;
}) {
  const t = useTranslations("integrations.website.blog");
  const errorMessage = useErrorMessage();
  const blogs = useShopifyBlogs(brandId, open);
  const choose = useChooseShopifyBlog(brandId);
  const [picked, setPicked] = useState<string | null>(null);
  const current = blogs.data?.selectedId ?? null;
  const value = picked ?? current;

  const close = () => {
    setPicked(null);
    onClose();
  };
  const save = () => {
    const blog = blogs.data?.blogs.find((option) => option.id === value);
    if (!blog) return;
    choose.mutate(blog.id, {
      onSuccess: () => {
        toast.success(t("saved", { name: blog.title }));
        close();
      },
      onError: (error) => toast.error(errorMessage(error)),
    });
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={(next) => (next ? undefined : close())}
      title={t("title")}
      description={t("subtitle", { shop: shopDomain })}
      backLabel={t("back")}
    >
      {blogs.isPending ? (
        <Loader2
          size={20}
          aria-label={t("loading")}
          className="mx-auto my-10 animate-spin text-muted-foreground"
        />
      ) : blogs.isError ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 text-sm text-destructive"
        >
          {t("loadError")}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void blogs.refetch()}
          >
            <RotateCw size={14} aria-hidden />
            {t("retry")}
          </Button>
        </div>
      ) : blogs.data.blogs.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <>
          <ul
            role="radiogroup"
            aria-label={t("title")}
            className="flex flex-col gap-2"
          >
            {blogs.data.blogs.map((blog) => (
              <DestinationOption
                key={blog.id}
                name={blog.title}
                detail={null}
                icon={<ShoppingBag size={18} aria-hidden />}
                checked={value === blog.id}
                onSelect={() => setPicked(blog.id)}
              />
            ))}
          </ul>
          <Button
            variant="gradient"
            disabled={value === null || value === current || choose.isPending}
            onClick={save}
          >
            {choose.isPending ? (
              <Loader2 size={16} aria-hidden className="animate-spin" />
            ) : null}
            {t("save")}
          </Button>
        </>
      )}
    </SidePanel>
  );
}
