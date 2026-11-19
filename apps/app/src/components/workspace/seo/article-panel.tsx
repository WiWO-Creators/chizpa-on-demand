"use client";
import {
  EDITABLE_ARTICLE_STATUSES,
  type SeoArticleAction,
  type SeoArticleStatus,
} from "@chizpa/shared";
import {
  AlertTriangle,
  CalendarDays,
  ExternalLink,
  Loader2,
  Pencil,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/ui/side-panel";
import { ConfirmDelete } from "../calendar/confirm-delete";
import { useChat } from "../chat/chat-context";
import { useWorkspace } from "../context";
import { useErrorMessage } from "../settings/use-error-message";
import { RescheduleForm } from "../socials/reschedule-form";
import { ArticlePreview } from "./article-preview";
import {
  type PublicSeoConnection,
  type SeoArticleView,
  useArticleActions,
} from "./use-seo";

type Mode = "review" | "reschedule";

const isEditable = (article: SeoArticleView) =>
  EDITABLE_ARTICLE_STATUSES.includes(article.status as SeoArticleStatus);

/**
 * Tarjeta de un dato del artículo.
 * @param props Título y valor.
 */
function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="rounded-card bg-muted p-4 text-sm">
      <p className="font-semibold">{label}</p>
      <p className="mt-1.5 break-words text-muted-foreground">
        {value || "—"}
      </p>
    </div>
  );
}

/**
 * Estado y fecha, con acceso a reprogramar.
 * @param props Artículo, zona y acción de reprogramar (si se permite).
 */
function ScheduleCard({
  article,
  timeZone,
  onReschedule,
}: {
  article: SeoArticleView;
  timeZone: string;
  onReschedule: (() => void) | null;
}) {
  const t = useTranslations("seo");
  const locale = useLocale();
  const at = article.publishedAt ?? article.scheduledAt;
  const when = at
    ? new Intl.DateTimeFormat(locale, {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone,
      }).format(new Date(at))
    : "—";
  return (
    <div className="flex items-center gap-3 rounded-card bg-muted p-4 text-sm">
      <CalendarDays
        size={18}
        aria-hidden
        className="shrink-0 text-muted-foreground"
      />
      <div className="flex-1">
        <p className="font-semibold">{t(`status.${article.status}`)}</p>
        <p className="text-xs text-muted-foreground">{when}</p>
      </div>
      {onReschedule ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("panel.editSchedule")}
          onClick={onReschedule}
        >
          <Pencil size={14} aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Avisos: error de publicación, blog sin conectar y enlace al publicado.
 * @param props Artículo y conexión.
 */
function ArticleNotices({
  article,
  connection,
}: {
  article: SeoArticleView;
  connection: PublicSeoConnection | null;
}) {
  const t = useTranslations("seo.panel");
  const { brand } = useWorkspace();
  return (
    <>
      {article.error ? (
        <p
          role="alert"
          className="flex gap-2 rounded-card bg-destructive/10 p-3 text-sm text-destructive"
        >
          <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" />
          {article.error}
        </p>
      ) : null}
      {!connection && article.status !== "published" ? (
        <p className="flex flex-wrap items-center gap-2 rounded-card bg-blush/60 p-3 text-sm">
          {t("connectionMissing")}
          <Link
            href={`/workspace/${brand.id}/integrations`}
            className="font-semibold text-primary underline-offset-2 hover:underline"
          >
            {t("connect")}
          </Link>
        </p>
      ) : null}
      {article.liveUrl ? (
        <a
          href={article.liveUrl}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 text-sm font-semibold text-primary underline-offset-2 hover:underline"
        >
          <ExternalLink size={14} aria-hidden />
          {t("viewArticle")}
        </a>
      ) : null}
    </>
  );
}

/**
 * Panel de un artículo SEO: vista previa del blog, datos, aprobar, publicar
 * ahora, reprogramar, cancelar y borrar.
 * @param props Apertura, artículo, conexión, error de carga, zona, hoy y cierre.
 */
export function ArticlePanel({
  open,
  article,
  connection,
  failed,
  timeZone,
  today,
  onClose,
}: {
  open: boolean;
  article: SeoArticleView | null;
  connection: PublicSeoConnection | null;
  failed: boolean;
  timeZone: string;
  today: string;
  onClose: () => void;
}) {
  const t = useTranslations("seo.panel");
  const tProviders = useTranslations("integrations.website");
  const { brand } = useWorkspace();
  const chat = useChat();
  const errorMessage = useErrorMessage();
  const actions = useArticleActions(brand.id);
  const [mode, setMode] = useState<Mode>("review");
  const close = () => {
    setMode("review");
    onClose();
  };
  const onError = (error: unknown) => toast.error(errorMessage(error));
  const editable = article ? isEditable(article) : false;
  const scheduled = article?.status === "scheduled";
  const description =
    mode === "reschedule"
      ? t("rescheduleBody")
      : connection && article?.status !== "published"
        ? t("destination", {
            provider: tProviders(`${connection.provider}.name`),
          })
        : undefined;

  function act(action: SeoArticleAction, message: string) {
    if (!article) return;
    actions.act.mutate(
      { id: article.id, action },
      { onSuccess: () => toast.success(message), onError },
    );
  }

  function reschedule(scheduledAt: string) {
    if (!article) return;
    actions.reschedule.mutate(
      { id: article.id, scheduledAt },
      {
        onSuccess: () => {
          setMode("review");
          toast.success(t("rescheduled"));
        },
        onError,
      },
    );
  }

  return (
    <SidePanel
      open={open}
      onOpenChange={(next) => !next && close()}
      title={
        mode === "reschedule"
          ? t("rescheduleTitle")
          : t(`title.${article?.status ?? "draft"}`)
      }
      description={description}
      backLabel={t("back")}
      aside={
        article && mode === "review" ? (
          <ArticlePreview
            article={article}
            connection={connection}
            brandName={brand.name}
            timeZone={timeZone}
          />
        ) : undefined
      }
    >
      {!article ? (
        failed ? (
          <p className="text-sm text-destructive">{t("loadError")}</p>
        ) : (
          <Loader2
            size={20}
            aria-label={t("loading")}
            className="mx-auto animate-spin text-muted-foreground"
          />
        )
      ) : mode === "reschedule" ? (
        <RescheduleForm
          scheduledAt={article.scheduledAt}
          timeZone={timeZone}
          today={today}
          pending={actions.reschedule.isPending}
          onConfirm={reschedule}
        />
      ) : (
        <div className="flex flex-1 flex-col gap-3">
          {article.status === "publishing" ? null : (
            <div className="-mt-12 flex justify-end">
              <ConfirmDelete
                labels={{
                  delete: t("delete"),
                  confirm: t("deleteConfirm"),
                  yes: t("deleteYes"),
                  cancel: t("cancel"),
                }}
                pending={actions.remove.isPending}
                onConfirm={() =>
                  actions.remove.mutate(article.id, {
                    onSuccess: () => {
                      close();
                      toast.success(t("deleted"));
                    },
                    onError,
                  })
                }
              />
            </div>
          )}
          <ScheduleCard
            article={article}
            timeZone={timeZone}
            onReschedule={
              editable || scheduled ? () => setMode("reschedule") : null
            }
          />
          <Field label={t("metaTitle")} value={article.metaTitle} />
          <Field label={t("slug")} value={article.slug} />
          {article.keyword ? (
            <Field label={t("keyword")} value={article.keyword} />
          ) : null}
          <ArticleNotices article={article} connection={connection} />
          <div className="mt-auto flex flex-col gap-2 pt-2">
            {editable ? (
              <>
                <Button
                  variant="gradient"
                  disabled={actions.act.isPending}
                  onClick={() => act("approve", t("approved"))}
                >
                  {t("approve")}
                </Button>
                <Button
                  variant="outline"
                  disabled={actions.act.isPending}
                  onClick={() => act("publish_now", t("publishing"))}
                >
                  {t("publishNow")}
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    chat.send(t("editRequest", { title: article.title }));
                    close();
                  }}
                >
                  <Pencil size={14} aria-hidden />
                  {t("edit")}
                </Button>
              </>
            ) : null}
            {scheduled ? (
              <>
                <Button
                  variant="gradient"
                  disabled={actions.act.isPending}
                  onClick={() => act("publish_now", t("publishing"))}
                >
                  {t("publishNow")}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setMode("reschedule")}
                >
                  {t("reschedule")}
                </Button>
                <Button
                  variant="ghost"
                  className="text-destructive"
                  disabled={actions.act.isPending}
                  onClick={() => act("cancel", t("cancelled"))}
                >
                  {t("cancelSchedule")}
                </Button>
              </>
            ) : null}
          </div>
        </div>
      )}
    </SidePanel>
  );
}
