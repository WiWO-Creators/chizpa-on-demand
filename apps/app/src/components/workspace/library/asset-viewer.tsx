"use client";
import { useQuery } from "@tanstack/react-query";
import {
  Download,
  Heart,
  Languages,
  Loader2,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { apiFetch } from "@/lib/api-client";
import type { AssetDetail } from "@/lib/library";
import { type AssetAction, isPublishable, isTranslatable } from "./asset-card";
import { EmailRevisionForm } from "./email-revision-form";
import { ShareControl } from "./share-control";

interface AssetViewerProps {
  assetId: string | null;
  onClose: () => void;
  onAction: (asset: AssetDetail, action: AssetAction) => void;
  /** Pide una versión revisada del email con las instrucciones dadas. */
  onReviseEmail: (asset: AssetDetail, instructions: string) => void;
}

/** Contenido principal del visor según el tipo de asset. */
function ViewerBody({ asset }: { asset: AssetDetail }) {
  const t = useTranslations("library");
  if (asset.status !== "ready") {
    return (
      <p className="py-16 text-center text-muted-foreground">
        {t(asset.status === "failed" ? "status.failed" : "status.pending")}
      </p>
    );
  }
  if (asset.email) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">
          <span className="text-muted-foreground">{t("viewer.subject")}</span>{" "}
          {asset.email.subject}
        </p>
        {/* El HTML del email se aísla sin scripts ni acceso al origen. */}
        <iframe
          title={asset.email.subject}
          sandbox=""
          srcDoc={asset.email.html}
          className="h-[60dvh] w-full rounded-xl border border-border bg-white"
        />
      </div>
    );
  }
  if (asset.blog) {
    return (
      <article className="prose-chat max-h-[60dvh] overflow-auto text-sm leading-relaxed">
        <Markdown remarkPlugins={[remarkGfm]}>{asset.blog.bodyMd}</Markdown>
      </article>
    );
  }
  if (asset.slides?.length) {
    return (
      <ol
        aria-label={t("viewer.slides", { count: asset.slides.length })}
        className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2"
      >
        {asset.slides.map((slide, index) => (
          <li
            key={slide.id}
            className="w-[min(80%,28rem)] shrink-0 snap-center"
          >
            <img
              src={slide.url}
              alt={t("viewer.slide", {
                index: index + 1,
                count: asset.slides!.length,
              })}
              className="max-h-[60dvh] w-full rounded-xl bg-muted object-contain"
            />
          </li>
        ))}
      </ol>
    );
  }
  if (asset.type === "video" && asset.url) {
    return (
      <video
        src={asset.url}
        controls
        className="max-h-[65dvh] w-full rounded-xl bg-ink"
      />
    );
  }
  return asset.url ? (
    <img
      src={asset.url}
      alt={asset.prompt ?? asset.title ?? ""}
      className="max-h-[65dvh] w-full rounded-xl object-contain"
    />
  ) : null;
}

/** Formatos de descarga de un blog (espejo de `BLOG_FORMATS` del servidor). */
const BLOG_DOWNLOADS = ["md", "html", "docx"] as const;

/** Descarga de un blog en Markdown, HTML o Word. */
function BlogDownloadMenu({ assetId }: { assetId: string }) {
  const t = useTranslations("library");
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="outline" size="sm">
          <Download size={14} aria-hidden />
          {t("action.download")}
        </Button>
      </MenuTrigger>
      <MenuContent align="start">
        {BLOG_DOWNLOADS.map((format) => (
          <MenuItem
            key={format}
            onSelect={() =>
              window.location.assign(
                `/api/assets/${assetId}/download?format=${format}`,
              )
            }
          >
            {t(`download.${format}`)}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

/**
 * Modal de detalle abierto por `?asset=`: muestra el contenido completo y las
 * acciones del asset.
 * @param props Asset abierto, cierre y receptor de acciones.
 */
export function AssetViewer({
  assetId,
  onClose,
  onAction,
  onReviseEmail,
}: AssetViewerProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const query = useQuery({
    queryKey: ["asset-detail", assetId],
    queryFn: () => apiFetch<AssetDetail>(`/api/assets/${assetId}`),
    enabled: Boolean(assetId),
  });
  const asset = query.data;
  const title =
    asset?.title ??
    asset?.blog?.title ??
    (asset ? t(`type.${asset.type}`) : t("viewer.loading"));
  const inTrash = Boolean(asset?.deletedAt);

  return (
    <Dialog
      open={Boolean(assetId)}
      onOpenChange={(open) => (open ? undefined : onClose())}
    >
      <DialogContent
        title={title}
        closeLabel={tCommon("close")}
        className="w-[min(94vw,56rem)]"
      >
        <div className="mt-4 flex flex-col gap-4">
          {query.isPending ? (
            <Loader2
              className="mx-auto my-16 animate-spin text-muted-foreground"
              aria-label={t("viewer.loading")}
            />
          ) : null}
          {query.isError ? (
            <p className="py-16 text-center text-destructive">
              {t("viewer.error")}
            </p>
          ) : null}
          {asset ? (
            <>
              <ViewerBody asset={asset} />
              {asset.prompt ? (
                <p className="line-clamp-3 text-sm text-muted-foreground">
                  {asset.prompt}
                </p>
              ) : null}
              {asset.email && asset.status === "ready" && !inTrash ? (
                <EmailRevisionForm
                  key={asset.id}
                  onRevise={(instructions) =>
                    onReviseEmail(asset, instructions)
                  }
                />
              ) : null}
              <div className="flex flex-wrap gap-2">
                {inTrash ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onAction(asset, "restore")}
                  >
                    <RotateCcw size={14} aria-hidden />
                    {t("action.restore")}
                  </Button>
                ) : (
                  <>
                    {asset.status === "ready" ? (
                      <>
                        {isPublishable(asset.type) ? (
                          <Button
                            variant="dark"
                            size="sm"
                            onClick={() => onAction(asset, "publish")}
                          >
                            <Send size={14} aria-hidden />
                            {t("action.publish")}
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          onClick={() => onAction(asset, "edit")}
                        >
                          <MessageSquarePlus size={14} aria-hidden />
                          {t("action.edit")}
                        </Button>
                        {isTranslatable(asset.type) ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onAction(asset, "translate")}
                          >
                            <Languages size={14} aria-hidden />
                            {t("action.translate")}
                          </Button>
                        ) : null}
                        {asset.type === "blog" ? (
                          <BlogDownloadMenu assetId={asset.id} />
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onAction(asset, "download")}
                          >
                            <Download size={14} aria-hidden />
                            {t("action.download")}
                          </Button>
                        )}
                        <ShareControl
                          assetId={asset.id}
                          shareUrl={asset.shareUrl}
                        />
                      </>
                    ) : null}
                    <Button
                      variant="outline"
                      size="sm"
                      aria-pressed={asset.isFavourite}
                      onClick={() =>
                        onAction(
                          asset,
                          asset.isFavourite ? "unfavourite" : "favourite",
                        )
                      }
                    >
                      <Heart
                        size={14}
                        className={
                          asset.isFavourite ? "fill-current" : undefined
                        }
                        aria-hidden
                      />
                      {t(
                        asset.isFavourite
                          ? "action.unfavourite"
                          : "action.favourite",
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive"
                      onClick={() => onAction(asset, "delete")}
                    >
                      <Trash2 size={14} aria-hidden />
                      {t("action.delete")}
                    </Button>
                  </>
                )}
              </div>
            </>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
