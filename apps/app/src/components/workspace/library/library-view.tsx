"use client";
import { CAROUSEL_SLIDE_TYPES, MAX_ATTACHMENTS } from "@chizpa/shared";
import { Eye, Loader2, Sparkles, Trash2 } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { AssetView } from "@/lib/assets";
import { cn } from "@/lib/cn";
import { CREATE_CONTENT_EVENT } from "@/lib/create-content";
import {
  LIBRARY_TABS,
  type LibraryTab,
  parseLibraryTab,
  tabAllowsUpload,
} from "@/lib/library-tabs";
import { useChat } from "../chat/chat-context";
import { useWorkspace } from "../context";
import { type AssetAction, AssetCard } from "./asset-card";
import { AssetViewer } from "./asset-viewer";
import { BulkBar } from "./bulk-bar";
import { PublishDialog } from "./publish-dialog";
import type { PublishAsset } from "./publish-plan";
import { UploadTile } from "./upload-tile";
import { useLibraryActions, useLibraryAssets } from "./use-library";

/** Imágenes y videos listos, que el chat acepta como adjuntos. */
const isAttachable = (asset: AssetView) =>
  asset.status === "ready" &&
  (CAROUSEL_SLIDE_TYPES as readonly string[]).includes(asset.type);

/** Estado vacío de la pestaña, con acceso a crear contenido fuera de la papelera. */
function EmptyState({ tab }: { tab: LibraryTab }) {
  const t = useTranslations("library.empty");
  const variant = tab === "trash" || tab === "favorites" ? tab : "all";
  return (
    <div className="flex flex-col items-center gap-3 py-20 text-center">
      <span
        aria-hidden
        className="flex size-14 items-center justify-center rounded-full bg-blush text-rose"
      >
        <Eye size={26} />
      </span>
      <h3 className="font-display text-2xl font-bold">
        {t(`${variant}.title`)}
      </h3>
      <p className="max-w-sm text-sm text-muted-foreground">
        {t(`${variant}.body`)}
      </p>
      {tab === "trash" ? null : (
        <Button
          variant="gradient"
          size="sm"
          onClick={() =>
            window.dispatchEvent(new CustomEvent(CREATE_CONTENT_EVENT))
          }
        >
          <Sparkles size={14} aria-hidden />
          {t("cta")}
        </Button>
      )}
    </div>
  );
}

/** Botón de vaciar la papelera con confirmación en línea. */
function EmptyTrashButton({
  pending,
  onConfirm,
}: {
  pending: boolean;
  onConfirm: () => void;
}) {
  const t = useTranslations("library.trash");
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="text-destructive"
        disabled={pending}
        onClick={() => setConfirming(true)}
      >
        <Trash2 size={14} aria-hidden />
        {t("empty")}
      </Button>
    );
  }
  return (
    <span className="flex items-center gap-2 text-sm">
      {t("confirm")}
      <Button
        variant="destructive"
        size="sm"
        onClick={() => {
          setConfirming(false);
          onConfirm();
        }}
      >
        {t("emptyNow")}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
        {t("cancel")}
      </Button>
    </span>
  );
}

/**
 * Library de la marca: pestañas por tipo, grilla con scroll infinito,
 * selección múltiple, papelera, subida de archivos y visor (`?asset=`).
 */
export function LibraryView() {
  const t = useTranslations("library");
  const { brand } = useWorkspace();
  const chat = useChat();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab = parseLibraryTab(searchParams.get("tab"));
  const openAssetId = searchParams.get("asset");
  const inTrash = tab === "trash";

  const query = useLibraryAssets(brand.id, tab);
  const actions = useLibraryActions(brand.id);
  const [selection, setSelection] = useState<{
    tab: LibraryTab;
    ids: string[];
  }>({ tab, ids: [] });
  const selected = selection.tab === tab ? selection.ids : [];
  const assets = query.data?.pages.flatMap((page) => page.assets) ?? [];
  const [publishing, setPublishing] = useState<PublishAsset[] | null>(null);

  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasNextPage) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting && !isFetchingNextPage)
        void fetchNextPage();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  /**
   * Cambia parámetros de la URL conservando el resto. Usa la History API (Next
   * la sincroniza con `useSearchParams`) para que la pestaña cambie al instante
   * sin pedir de nuevo la página al servidor.
   */
  function setParams(patch: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) params.delete(key);
      else params.set(key, value);
    }
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  }

  function setSelected(ids: string[]) {
    setSelection({ tab, ids });
  }

  function toggle(id: string) {
    setSelected(
      selected.includes(id)
        ? selected.filter((value) => value !== id)
        : [...selected, id],
    );
  }

  /** Ejecuta una acción sobre varios assets y avisa el resultado. */
  function runBulk(
    ids: string[],
    action: "delete" | "restore" | "favourite" | "unfavourite",
  ) {
    actions.bulk.mutate(
      { ids, action },
      {
        onSuccess: () => {
          setSelected([]);
          if (action === "delete") {
            toast.success(t("toast.deleted", { count: ids.length }), {
              action: {
                label: t("toast.undo"),
                onClick: () => actions.bulk.mutate({ ids, action: "restore" }),
              },
            });
          } else if (action === "restore")
            toast.success(t("toast.restored", { count: ids.length }));
        },
        onError: () => toast.error(t("toast.error")),
      },
    );
  }

  function download(ids: string[]) {
    actions.download.mutate(ids, {
      onError: () => toast.error(t("toast.downloadError")),
    });
  }

  /**
   * Lleva varios contenidos al chat para editarlos; las imágenes y videos
   * listos viajan además como adjuntos.
   * @param ids Selección.
   */
  function editMany(ids: string[]) {
    const attachments = assets
      .filter((asset) => ids.includes(asset.id) && isAttachable(asset))
      .slice(0, MAX_ATTACHMENTS)
      .map((asset) => ({ kind: "asset" as const, id: asset.id }));
    chat.send(t("editManyRequest", { ids: ids.join(", ") }), { attachments });
    setSelected([]);
  }

  /** Acción sobre un asset desde su tarjeta o el visor. */
  function act(asset: PublishAsset, action: AssetAction) {
    if (action === "open") return setParams({ asset: asset.id });
    if (action === "publish") return setPublishing([asset]);
    if (action === "download")
      return window.location.assign(`/api/assets/${asset.id}/download`);
    if (action === "edit" || action === "translate") {
      chat.send(
        t(action === "edit" ? "editRequest" : "translateRequest", {
          id: asset.id,
        }),
      );
      return setParams({ asset: null });
    }
    if (action === "delete" || action === "restore") setParams({ asset: null });
    runBulk([asset.id], action);
  }

  function upload(files: File[]) {
    actions.upload.mutate(files, {
      onSuccess: (uploaded) =>
        toast.success(t("upload.done", { count: uploaded.length })),
      onError: () => toast.error(t("upload.error")),
    });
  }

  const showUpload = tabAllowsUpload(tab);
  const empty = query.isSuccess && assets.length === 0;

  return (
    <div className="flex min-h-full flex-col gap-4 bg-[linear-gradient(120deg,var(--color-lavender)_0%,var(--color-background)_40%,var(--color-blush)_100%)] p-4">
      <h1 className="px-1 pt-2 font-display text-2xl font-bold">
        {t("title")}
      </h1>
      <nav
        aria-label={t("tabsLabel")}
        className="flex w-fit flex-wrap gap-1 rounded-pill bg-card/70 p-1 backdrop-blur"
      >
        {LIBRARY_TABS.map((id) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? "page" : undefined}
            onClick={() => setParams({ tab: id === "all" ? null : id })}
            className={cn(
              "cursor-pointer rounded-pill px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground",
              tab === id && "bg-card text-foreground shadow-sm",
            )}
          >
            {t(`tabs.${id}`)}
          </button>
        ))}
      </nav>

      <section
        aria-labelledby="library-heading"
        className="flex flex-1 flex-col gap-4 rounded-card bg-card p-4"
      >
        <header className="flex min-h-9 flex-wrap items-center justify-between gap-2">
          <h2 id="library-heading" className="font-display text-xl font-bold">
            {t(`heading.${tab}`)}
          </h2>
          {inTrash && assets.length > 0 ? (
            <EmptyTrashButton
              pending={actions.emptyTrash.isPending}
              onConfirm={() =>
                actions.emptyTrash.mutate(undefined, {
                  onSuccess: ({ deleted }) =>
                    toast.success(t("toast.emptied", { count: deleted })),
                  onError: () => toast.error(t("toast.error")),
                })
              }
            />
          ) : null}
        </header>
        {inTrash ? (
          <p className="-mt-2 text-sm text-muted-foreground">
            {t("trash.retention")}
          </p>
        ) : null}

        {selected.length > 0 ? (
          <BulkBar
            count={selected.length}
            inTrash={inTrash}
            downloading={actions.download.isPending}
            onSelectAll={() => setSelected(assets.map((asset) => asset.id))}
            onClear={() => setSelected([])}
            onDownload={() => download(selected)}
            onFavourite={() => runBulk(selected, "favourite")}
            onDelete={() => runBulk(selected, "delete")}
            onRestore={() => runBulk(selected, "restore")}
            onPublish={() =>
              setPublishing(
                assets.filter((asset) => selected.includes(asset.id)),
              )
            }
            onEdit={() => editMany(selected)}
          />
        ) : null}

        {query.isError ? (
          <div className="flex flex-col items-center gap-2 py-16 text-sm text-destructive">
            {t("loadError")}
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
            >
              {t("retry")}
            </Button>
          </div>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3">
            {showUpload ? (
              <UploadTile
                uploading={actions.upload.isPending}
                onFiles={upload}
              />
            ) : null}
            {assets.map((asset) => (
              <AssetCard
                key={asset.id}
                asset={asset}
                inTrash={inTrash}
                selected={selected.includes(asset.id)}
                selecting={selected.length > 0}
                onToggle={() => toggle(asset.id)}
                onAction={(action) => act(asset, action)}
              />
            ))}
          </ul>
        )}

        {query.isPending || isFetchingNextPage ? (
          <Loader2
            className="mx-auto my-6 animate-spin text-muted-foreground"
            aria-label={t("loading")}
          />
        ) : null}
        {empty ? <EmptyState tab={tab} /> : null}
        <div ref={sentinel} aria-hidden className="h-px" />
      </section>

      <AssetViewer
        assetId={openAssetId}
        onClose={() => setParams({ asset: null })}
        onAction={act}
        onReviseEmail={(asset, instructions) => {
          chat.send(t("reviseRequest", { id: asset.id, instructions }));
          setParams({ asset: null });
        }}
      />
      <PublishDialog assets={publishing} onClose={() => setPublishing(null)} />
    </div>
  );
}
