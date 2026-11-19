"use client";
import {
  AppError,
  EDITABLE_ARTICLE_STATUSES,
  type SeoArticleAction,
  type SeoArticleStatus,
} from "@chizpa/shared";
import {
  AlertTriangle,
  CalendarDays,
  ExternalLink,
  Loader2,
  MessageSquare,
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
import {
  DraftForm,
  IdeaDetails,
  InfoCard,
  MarkPublishedForm,
  WritingState,
} from "./article-forms";
import { ArticlePreview } from "./article-preview";
import {
  type PublicSeoConnection,
  type SeoArticleView,
  useArticleActions,
} from "./use-seo";

type Mode = "review" | "reschedule" | "draft" | "markPublished";

const isEditable = (article: SeoArticleView) =>
  EDITABLE_ARTICLE_STATUSES.includes(article.status as SeoArticleStatus);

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
  const needsConnection =
    !connection && article.blogAssetId && article.status !== "published";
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
      {needsConnection ? (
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

/** Acciones disponibles según el estado del artículo. */
interface ArticleHandlers {
  pending: boolean;
  act: (action: SeoArticleAction, message: string) => void;
  write: () => void;
  discard: () => void;
  askChat: () => void;
  setMode: (mode: Mode) => void;
}

/**
 * Botones del pie del panel en modo revisión.
 * @param props Artículo y acciones.
 */
function ArticleActions({
  article,
  handlers,
}: {
  article: SeoArticleView;
  handlers: ArticleHandlers;
}) {
  const t = useTranslations("seo.panel");
  const { pending, act, setMode } = handlers;
  if (article.status === "idea") {
    return (
      <>
        <Button variant="gradient" disabled={pending} onClick={handlers.write}>
          {t("createArticle")}
        </Button>
        <Button variant="ghost" disabled={pending} onClick={handlers.discard}>
          {t("discard")}
        </Button>
      </>
    );
  }
  const editable = isEditable(article) && article.blogAssetId !== null;
  const scheduled = article.status === "scheduled";
  if (!editable && !scheduled) return null;
  return (
    <>
      {editable ? (
        <Button
          variant="gradient"
          disabled={pending}
          onClick={() => act("approve", t("approved"))}
        >
          {t("approve")}
        </Button>
      ) : null}
      <Button
        variant={editable ? "outline" : "gradient"}
        disabled={pending}
        onClick={() => act("publish_now", t("publishing"))}
      >
        {t("publishNow")}
      </Button>
      {editable ? (
        <>
          <Button variant="secondary" onClick={() => setMode("draft")}>
            <Pencil size={14} aria-hidden />
            {t("editDraft")}
          </Button>
          <Button variant="ghost" onClick={handlers.askChat}>
            <MessageSquare size={14} aria-hidden />
            {t("edit")}
          </Button>
        </>
      ) : (
        <>
          <Button variant="secondary" onClick={() => setMode("reschedule")}>
            {t("reschedule")}
          </Button>
          <Button
            variant="ghost"
            className="text-destructive"
            disabled={pending}
            onClick={() => act("cancel", t("cancelled"))}
          >
            {t("cancelSchedule")}
          </Button>
        </>
      )}
      <Button variant="ghost" onClick={() => setMode("markPublished")}>
        {t("markPublished.action")}
      </Button>
    </>
  );
}

/**
 * Título del panel según el modo y el estado.
 * @param mode Modo del panel.
 * @param status Estado del artículo.
 */
function panelTitleKey(mode: Mode, status: string | undefined) {
  if (mode === "reschedule") return "rescheduleTitle";
  if (mode === "draft") return "draft.heading";
  if (mode === "markPublished") return "markPublished.heading";
  return `title.${status ?? "draft"}`;
}

/**
 * Panel de un artículo SEO: propuesta de idea, escritura, vista previa del
 * blog, edición del borrador, aprobar, publicar, reprogramar, cancelar,
 * marcar como publicado y borrar.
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
  const backToReview = (message: string) => () => {
    setMode("review");
    toast.success(message);
  };
  const hasBlog = article?.blogAssetId != null;
  const description =
    mode === "reschedule"
      ? t("rescheduleBody")
      : mode === "markPublished"
        ? t("markPublished.body")
        : connection && hasBlog && article?.status !== "published"
          ? t("destination", {
              provider: tProviders(`${connection.provider}.name`),
            })
          : undefined;

  const handlers: ArticleHandlers | null = article && {
    pending:
      actions.act.isPending ||
      actions.write.isPending ||
      actions.remove.isPending,
    act: (action, message) =>
      actions.act.mutate(
        { id: article.id, action },
        { onSuccess: () => toast.success(message), onError },
      ),
    write: () =>
      actions.write.mutate(article.id, {
        onError: (error) =>
          toast.error(
            error instanceof AppError && error.code === "CONFLICT"
              ? t("articleInProgress")
              : errorMessage(error),
          ),
      }),
    discard: () =>
      actions.remove.mutate(article.id, {
        onSuccess: () => {
          close();
          toast.success(t("discarded"));
        },
        onError,
      }),
    askChat: () => {
      chat.send(t("editRequest", { title: article.title }));
      close();
    },
    setMode,
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={(next) => !next && close()}
      title={t(panelTitleKey(mode, article?.status) as "rescheduleTitle")}
      description={description}
      backLabel={t("back")}
      aside={
        article && hasBlog && mode === "review" ? (
          <ArticlePreview
            article={article}
            connection={connection}
            brandName={brand.name}
            timeZone={timeZone}
          />
        ) : undefined
      }
    >
      {!article || !handlers ? (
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
          pending={actions.update.isPending}
          onConfirm={(scheduledAt) =>
            actions.update.mutate(
              { id: article.id, scheduledAt },
              { onSuccess: backToReview(t("rescheduled")), onError },
            )
          }
        />
      ) : mode === "draft" ? (
        <DraftForm
          article={article}
          pending={actions.update.isPending}
          onCancel={() => setMode("review")}
          onSave={(changes) =>
            actions.update.mutate(
              { id: article.id, ...changes },
              { onSuccess: backToReview(t("draft.saved")), onError },
            )
          }
        />
      ) : mode === "markPublished" ? (
        <MarkPublishedForm
          pending={actions.act.isPending}
          onCancel={() => setMode("review")}
          onConfirm={(liveUrl) =>
            actions.act.mutate(
              { id: article.id, action: "mark_published", liveUrl },
              { onSuccess: backToReview(t("markPublished.done")), onError },
            )
          }
        />
      ) : (
        <div className="flex flex-1 flex-col gap-3">
          {article.status === "publishing" ||
          article.status === "writing" ||
          article.status === "idea" ? null : (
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
              isEditable(article) || article.status === "scheduled"
                ? () => setMode("reschedule")
                : null
            }
          />
          {article.status === "writing" ? (
            <WritingState article={article} />
          ) : null}
          {article.status === "idea" || article.status === "writing" ? (
            <IdeaDetails article={article} />
          ) : (
            <>
              <InfoCard label={t("metaTitle")} value={article.metaTitle} />
              <InfoCard label={t("slug")} value={article.slug} />
              {article.keyword ? (
                <InfoCard label={t("keyword")} value={article.keyword} />
              ) : null}
            </>
          )}
          <ArticleNotices article={article} connection={connection} />
          <div className="mt-auto flex flex-col gap-2 pt-2">
            <ArticleActions article={article} handlers={handlers} />
          </div>
        </div>
      )}
    </SidePanel>
  );
}
